/* eslint-disable max-lines */
import { exec } from 'child_process';
import process from 'process';
import tmp from 'tmp-promise';
import { promisify } from 'util';
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import { getCommit, GitTimeout, openRepository } from '../../git';
import * as runner from '../../git/runner';
import generateGitRepository from './generateGitRepository';
import { getParentCommits } from './getParentCommits';
import doubleLoopDescription from './mocks/doubleLoop';
import longLineDescription from './mocks/longLine';
import longLoopDescription from './mocks/longLoop';
import createMockIndex from './mocks/mockIndex';
import simpleLoopDescription from './mocks/simpleLoop';
import threeParentsDescription from './mocks/threeParents';
import twoRootsDescription from './mocks/twoRoots';

const descriptions = {
  simpleLoop: simpleLoopDescription,
  longLine: longLineDescription,
  longLoop: longLoopDescription,
  doubleLoop: doubleLoopDescription,
  threeParents: threeParentsDescription,
  twoRoots: twoRootsDescription,
};

const execPromise = promisify(exec);
function makeRunGit(directory) {
  return async function runGit(command) {
    return execPromise(command, { cwd: directory });
  };
}

function createClient({
  repository,
  builds,
  prs,
}: {
  repository: Pick<Repository, 'commitMap'>;
  builds: [string, string][];
  prs?: [string, string][];
}) {
  const mockIndex = createMockIndex(repository, builds, prs);
  return {
    runQuery(query, variables) {
      const queryName = query.match(/query ([A-Za-z]+)/)[1];
      return mockIndex(queryName, variables);
    },
  };
}

function expectCommitsToEqualNames(hashes, names, { commitMap }) {
  return expect(hashes).toEqual(names.map((name) => commitMap[name]?.hash || name));
}

function withGit(git: unknown, extra: Record<string, unknown> = {}) {
  return { git: git as any, ...extra };
}

async function checkoutCommit(name, branch, { dirname, runGit, commitMap }) {
  process.chdir(dirname);
  await runGit(`git checkout ${branch === 'HEAD' ? '' : `-B ${branch}`} ${commitMap[name].hash}`);

  return commitMap[name].hash;
}

const log = { debug: vi.fn() };
const options = {};
// Each test changes into its repository's directory, so git runs there.
const checkout = openRepository({ log: log as any, timeout: GitTimeout.default() });

// TypeScript has had a built-in `Awaited` since 4.5; this local copy shadows it.
type Awaited<T> = T extends Promise<infer U> ? U : T;

export interface Repository {
  dirname: string;
  runGit: ReturnType<typeof makeRunGit>;
  commitMap: Awaited<ReturnType<typeof generateGitRepository>>;
}

const repositories: Record<string, Repository> = {};
beforeAll(async () => {
  await Promise.all(
    Object.keys(descriptions).map(async (key) => {
      const { path: dirname } = await tmp.dir({ unsafeCleanup: true, prefix: `chromatictest-` });
      const runGit = makeRunGit(dirname);
      const commitMap = await generateGitRepository(runGit, descriptions[key]);
      repositories[key] = { dirname, runGit, commitMap };
    })
  );
});

describe('getParentCommits', () => {
  it('returns no baseline when there are no builds for the app', async () => {
    //  A - B - C - D - (F)  [main]
    //            \   /
    //              E
    const repository = repositories.simpleLoop;
    await checkoutCommit('F', 'main', repository);
    const client = createClient({ repository, builds: [] });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, [], repository);
  });

  it('returns the current commit when that already has a build', async () => {
    //  A - B - C - D - [(F)]  [main]
    //            \   /
    //              E
    const repository = repositories.simpleLoop;
    await checkoutCommit('F', 'main', repository);
    const client = createClient({ repository, builds: [['F', 'main']] });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, ['F'], repository);
  });

  it(`returns the current commit's parent when that already has a build`, async () => {
    //  A -[B]-(C)- D - F  [main]
    //            \   /
    //              E
    const repository = repositories.simpleLoop;
    await checkoutCommit('C', 'main', repository);
    const client = createClient({ repository, builds: [['B', 'main']] });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, ['B'], repository);
  });

  it(`returns both of the current commit's parents (in correct order) when they already have a build`, async () => {
    //  A - B - C -[D]-(F)  [main]
    //            \   /
    //             [E]
    const repository = repositories.simpleLoop;
    await checkoutCommit('F', 'main', repository);
    const client = createClient({
      repository,
      builds: [
        ['D', 'main'],
        ['E', 'branch'],
      ],
    });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, ['E', 'D'], repository);
  });

  it(`returns all of the commit's parents (in correct order) when they all have a build`, async () => {
    //     [B]
    //    /   \
    //  A -[C]-(E)
    //    \   /
    //     [D]
    const repository = repositories.threeParents;
    await checkoutCommit('E', 'main', repository);
    const client = createClient({
      repository,
      builds: [
        ['B', 'main'],
        ['C', 'main'],
        ['D', 'main'],
      ],
    });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, ['D', 'C', 'B'], repository);
  });

  it(`returns all of the commit's ancestors (in correct order) when the parents don't have a build`, async () => {
    //  A -[B]- D - F -(H)
    //    \           /
    //     [C]- E - G
    const repository = repositories.longLoop;
    await checkoutCommit('H', 'main', repository);
    const client = createClient({
      repository,
      builds: [
        ['B', 'main'],
        ['C', 'main'],
      ],
    });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, ['C', 'B'], repository);
  });

  it(`occludes commits that have a more recent build, simple line`, async () => {
    // The first rule of baseline selection we choose the most "recent" (in terms
    // of git) build, so a build should never be selected if an ancestor is also selected.
    //
    // [A]-[B]-(C)- D - F   [main]
    //            \   /
    //              E
    const repository = repositories.simpleLoop;
    await checkoutCommit('C', 'main', repository);
    const client = createClient({
      repository,
      builds: [
        ['A', 'main'],
        ['B', 'main'],
      ],
    });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, ['B'], repository);
  });

  it(`occludes commits that have a more recent build, both descendents on ancestor paths`, async () => {
    // When all build's paths to the current build is "covered" by selected descendents, we don't
    // use it either.
    //
    //  A - B -[C]-[D]-(F)  [main]
    //            \   /
    //             [E]
    const repository = repositories.simpleLoop;
    await checkoutCommit('F', 'main', repository);
    const client = createClient({
      repository,
      builds: [
        ['C', 'main'],
        ['D', 'main'],
        ['E', 'main'],
      ],
    });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, ['E', 'D'], repository);
  });

  it(`returns the mainline commit with a build common to both ancestor paths when no builds on a loop`, async () => {
    // However, if ancestor commits exist without builds, we look past them for parent builds.
    //
    //  A - B -[C]- D -(F)  [main]
    //            \   /
    //              E
    const repository = repositories.simpleLoop;
    await checkoutCommit('F', 'main', repository);
    const client = createClient({ repository, builds: [['C', 'main']] });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, ['C'], repository);
  });

  it(`returns a commit on one ancestor path when the other has no builds before rejoining mainline`, async () => {
    // Although C is independently reachable from F, it is a "pure" ancestor of D
    // (C does not contain any code that isn't in D), so any changes or baseline
    // choices that happened in D will have taken C into account.
    //
    //  A - B -[C]-[D]-(F)  [main]
    //            \   /
    //              E
    const repository = repositories.simpleLoop;
    await checkoutCommit('F', 'main', repository);
    const client = createClient({
      repository,
      builds: [
        ['C', 'main'],
        ['D', 'main'],
      ],
    });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, ['D'], repository);
  });

  it(`ignores irrelevant builds ahead of the current commit`, async () => {
    //  A - B -[C]-[D]- F  [main]
    //            \   /
    //             (E)
    const repository = repositories.simpleLoop;
    await checkoutCommit('E', 'main', repository);
    const client = createClient({
      repository,
      builds: [
        ['C', 'main'],
        ['D', 'branch'],
      ],
    });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, ['C'], repository);
  });

  it(`returns nothing if the only builds are on irrelevant branches, build older`, async () => {
    //  A - B - C -[D]- F  [main]
    //            \   /
    //             (E)
    const repository = repositories.simpleLoop;
    await checkoutCommit('E', 'main', repository);
    const client = createClient({ repository, builds: [['D', 'branch']] });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, [], repository);
  });

  it(`returns nothing if the only builds are on irrelevant branches, build newer`, async () => {
    //  A - B - C -(D)- F  [main]
    //            \   /
    //             [E]
    const repository = repositories.simpleLoop;
    await checkoutCommit('D', 'main', repository);
    const client = createClient({ repository, builds: [['E', 'branch']] });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, [], repository);
  });

  it(`ignores builds on unreachable commits`, async () => {
    //  A - C -(D)  [main]
    //
    // [B]
    const repository = repositories.twoRoots;
    await checkoutCommit('D', 'main', repository);
    const client = createClient({ repository, builds: [['B', 'branch']] });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, [], repository);
  });

  it(`ignores non-existent commits (i.e. wrong repo)`, async () => {
    //  A - C -(D) [main]
    //
    //  B
    const repository = repositories.twoRoots;
    await checkoutCommit('D', 'main', repository);
    const client = createClient({
      repository: {
        commitMap: {
          Z: { hash: 'b0ff6070903ff046f769f958830d2ebf989ff981', committedAt: 1234 },
        },
      },
      builds: [['Z', 'branch']],
    });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, [], repository);
  });

  it(`returns what it can when not every ancestor path has a build`, async () => {
    //  A - B - C -[D]-(F)  [main]
    //            \   /
    //              E
    const repository = repositories.simpleLoop;
    await checkoutCommit('F', 'main', repository);
    const client = createClient({ repository, builds: [['D', 'main']] });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, ['D'], repository);
  });

  it(`continues to the end of a long list and fails`, async () => {
    //  A - B - ..... - Y -(Z)  [main]
    //
    // [z]
    const repository = repositories.longLine;
    await checkoutCommit('Z', 'main', repository);
    const client = createClient({ repository, builds: [['z', 'branch']] });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, [], repository);
  });

  it(`continues to the end of a long list and succeeds`, async () => {
    // [A]- B - ..... - Y -(Z)  [main]
    //
    //  z
    const repository = repositories.longLine;
    await checkoutCommit('Z', 'main', repository);
    const client = createClient({ repository, builds: [['A', 'branch']] });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, ['A'], repository);
  });

  it(`continues to the end of a long list and succeeds, even when the firstBuild has no committedAt`, async () => {
    // [A]- B - ..... - Y -(Z)  [main]
    //
    //  z
    const repository = repositories.longLine;
    await checkoutCommit('Z', 'branch', repository);

    const mockIndex = createMockIndex(repository, [['A', 'main']]);
    const mockIndexWithNullFirstBuildCommittedAt = (queryName, variables) => {
      if (queryName === 'FirstCommittedAtQuery') {
        return { app: { firstBuild: { committedAt: null } } };
      }
      return mockIndex(queryName, variables);
    };
    const client = {
      runQuery(query, variables) {
        const queryName = query.match(/query ([A-Za-z]+)/)[1];
        return mockIndexWithNullFirstBuildCommittedAt(queryName, variables);
      },
    };
    const git = { branch: 'branch', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, ['A'], repository);
  });

  it(`also includes rebased commits that were on the same branch`, async () => {
    // In this example, D has been rebased to E, so they have the same branch name
    // but E is newer and not directly connected in git history.
    //
    //             [D] [branch (rebased)]
    //            /   \
    //  A - B -[C]      F  [main]
    //            \   /
    //             (E)   [branch]
    const repository = repositories.simpleLoop;
    await checkoutCommit('E', 'branch', repository);
    const client = createClient({
      repository,
      builds: [
        ['C', 'main'],
        ['D', 'branch'],
      ],
    });
    const git = { branch: 'branch', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, ['D'], repository);
  });

  it(`also includes rebased commits that were on the same branch, even if the branch is not checked out`, async () => {
    // As above but sometimes git systems do not actually check the branch out, just the commit
    // (we read the branch from somewhere else, e.g. env var)
    //
    //             [D] [branch (rebased)]
    //            /   \
    //  A - B -[C]      F  [main]
    //            \   /
    //             (E)   [HEAD, with branch set]
    const repository = repositories.simpleLoop;
    await checkoutCommit('E', 'HEAD', repository);
    const client = createClient({
      repository,
      builds: [
        ['C', 'main'],
        ['D', 'branch'],
      ],
    });
    const git = { branch: 'branch', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, ['D'], repository);
  });

  it(`ignores rebased commits if they are *newer* than the current commit`, async () => {
    // Same scenario, but otherway around, i.e. the existing build is newer, so
    // we are running a historic commit and shouldn't use the baseline.
    //
    //             (D) [branch]
    //            /   \
    //  A - B -[C]      F  [main]
    //            \   /
    //             [E]   [branch (rebased)]
    const repository = repositories.simpleLoop;
    await checkoutCommit('D', 'branch', repository);
    const client = createClient({
      repository,
      builds: [
        ['C', 'main'],
        ['E', 'branch'],
      ],
    });
    const git = { branch: 'branch', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, ['C'], repository);
  });

  it(`ignores rebased commits if the ignoreLastBuildOnBranch option is passed`, async () => {
    // Same as the original example, but we've been asked not to infer rebasing.
    //
    //             [D] [branch (rebased)]
    //            /   \
    //  A - B -[C]      F  [main]
    //            \   /
    //             (E)   [branch]
    const repository = repositories.simpleLoop;
    await checkoutCommit('E', 'branch', repository);
    const client = createClient({
      repository,
      builds: [
        ['C', 'main'],
        ['D', 'branch'],
      ],
    });
    const git = { branch: 'branch', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git, { ignoreLastBuildOnBranch: true })
    );
    expectCommitsToEqualNames(parentCommits, ['C'], repository);
  });

  it(`also includes rebased commits that were on the same branch, even if they are no longer in the index`, async () => {
    // In this case we know nothing about Z in terms of history, which can often happen with rebasing
    //
    // [Z] [branch (rebased)]
    //
    //  A - B -[C]- D - F  [main]
    //            \   /
    //             (E)   [branch]
    const repository = repositories.simpleLoop;
    await checkoutCommit('E', 'branch', repository);
    const Zhash = 'b0ff6070903ff046f769f958830d2ebf989ff981';
    const client = createClient({
      repository: {
        ...repository,
        commitMap: {
          ...repository.commitMap,
          Z: { hash: Zhash, committedAt: repository.commitMap.A.committedAt },
        },
      },
      builds: [
        ['C', 'main'],
        ['Z', 'branch'],
      ],
    });
    const git = { branch: 'branch', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expect(parentCommits).toEqual([Zhash, repository.commitMap.C.hash]);
  });

  it(`doesn't include rebased commits if they are ancestors of other builds`, async () => {
    // Somehow (?) A has been rebased to E, but we still shouldn't use it as parent, because
    // B is a more recent ancestor with a build.
    //
    // [A] [branch]
    //    \
    //     [B] - C - D - F[main]
    //             \   /
    //              (E)   [branch]
    //
    const repository = repositories.simpleLoop;
    await checkoutCommit('C', 'branch', repository);
    const client = createClient({
      repository,
      builds: [
        ['A', 'branch'],
        ['B', 'main'],
      ],
    });
    const git = { branch: 'branch', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, ['B'], repository);
  });

  it(`doesn't include rebased commits if the current commit has a build`, async () => {
    // No need to use D as a parent as E has a build
    //
    //             [D] [branch (rebased)]
    //            /   \
    //  A - B -[C]      F  [main]
    //            \   /
    //             [E]   [branch]
    const repository = repositories.simpleLoop;
    await checkoutCommit('E', 'branch', repository);
    const client = createClient({
      repository,
      builds: [
        ['D', 'main'],
        ['E', 'branch'],
      ],
    });
    const git = { branch: 'branch', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, ['E'], repository);
  });

  it(`doesn't include rebased commits if the current branch is HEAD`, async () => {
    // We aren't get properly told about branch names. We shouldn't assume HEAD is a branch name
    // (it probably isn't).
    //
    //             [D] [HEAD]
    //            /   \
    //  A - B -[C]      F  [main]
    //            \   /
    //             [E]   [HEAD]
    const repository = repositories.simpleLoop;
    await checkoutCommit('E', 'HEAD', repository);
    const client = createClient({
      repository,
      builds: [
        ['C', 'main'],
        ['D', 'HEAD'],
      ],
    });
    const git = { branch: 'HEAD', ...(await getCommit(checkout)) };

    // We can pass 'HEAD' as the branch if we fail to find any other branch info from another source
    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, ['C'], repository);
  });

  describe('PR commits', () => {
    it(`also includes PR head commits that were squashed to this commit`, async () => {
      //
      //
      //             [D]   [branch, squash merged into E]
      //            /   \
      //  A - B -[C]      F
      //            \   /
      //             (E)   [main]
      const repository = repositories.simpleLoop;
      await checkoutCommit('E', 'main', repository);
      const client = createClient({
        repository,
        builds: [
          ['C', 'main'],
          ['D', 'branch'],
        ],
        // Talking to GH (etc) tells us that commit E is the merge commit for "branch"
        prs: [['E', 'branch']],
      });
      const git = { branch: 'main', ...(await getCommit(checkout)) };

      const { ancestorCommits: parentCommits } = await getParentCommits(
        { client, log, options, repository: checkout } as any,
        withGit(git)
      );
      // This doesn't include 'C' as D "covers" it.
      expectCommitsToEqualNames(parentCommits, ['D'], repository);
    });

    it(`also finds squash merge commits that were on previous commits without builds`, async () => {
      // []: has build, <>: is squash merge, (): current commit
      //
      //     B -[D]      [branch]
      //    /
      //  A -[C]-<E>-(G) [main]
      const repository = repositories.longLoop;
      await checkoutCommit('G', 'main', repository);
      const client = createClient({
        repository,
        builds: [
          ['C', 'main'],
          ['D', 'branch'],
        ],
        // Talking to GH (etc) tells us that commit E is the merge commit for "branch"
        prs: [['E', 'branch']],
      });
      const git = { branch: 'main', ...(await getCommit(checkout)) };

      const { ancestorCommits: parentCommits } = await getParentCommits(
        { client, log, options, repository: checkout } as any,
        withGit(git)
      );
      expectCommitsToEqualNames(parentCommits, ['D', 'C'], repository);
    });

    it(`deals with situations where the last build on the squashed branch isn't the last commit`, async () => {
      // []: has build, <>: is squash merge, (): current commit
      //
      //     [B]- D      [branch]
      //    /
      //  A -[C]-<E>-(G) [main]
      const repository = repositories.longLoop;
      await checkoutCommit('G', 'main', repository);
      const client = createClient({
        repository,
        builds: [
          ['C', 'main'],
          ['B', 'branch'],
        ],
        // Talking to GH (etc) tells us that commit E is the merge commit for "branch"
        prs: [['E', 'branch']],
      });
      const git = { branch: 'main', ...(await getCommit(checkout)) };

      const { ancestorCommits: parentCommits } = await getParentCommits(
        { client, log, options, repository: checkout } as any,
        withGit(git)
      );
      expectCommitsToEqualNames(parentCommits, ['C', 'B'], repository);
    });

    it(`occludes commits that have a more recent build on a squashed branch`, async () => {
      // []: has build, <>: is squash merge, (): current commit
      //
      //     [B]- D      [branch]
      //    /
      //  [A]- C -<E>-(G) [main]
      const repository = repositories.longLoop;
      await checkoutCommit('G', 'main', repository);
      const client = createClient({
        repository,
        builds: [
          ['A', 'main'],
          ['B', 'branch'],
        ],
        // Talking to GH (etc) tells us that commit E is the merge commit for "branch"
        prs: [['E', 'branch']],
      });
      const git = { branch: 'main', ...(await getCommit(checkout)) };

      const { ancestorCommits: parentCommits } = await getParentCommits(
        { client, log, options, repository: checkout } as any,
        withGit(git)
      );
      // This doesn't include A as B "covers" it.
      expectCommitsToEqualNames(parentCommits, ['B'], repository);
    });

    it(`deals with situations where squashed branches have no builds`, async () => {
      // []: has build, <>: is squash merge, (): current commit
      //
      //     B - D       [branch]
      //    /
      //  A -[C]-<E>-(G) [main]
      const repository = repositories.longLoop;
      await checkoutCommit('G', 'main', repository);
      const client = createClient({
        repository,
        builds: [['C', 'main']],
        // Talking to GH (etc) tells us that commit E is the merge commit for "branch"
        prs: [['E', 'branch']],
      });
      const git = { branch: 'main', ...(await getCommit(checkout)) };

      const { ancestorCommits: parentCommits } = await getParentCommits(
        { client, log, options, repository: checkout } as any,
        withGit(git)
      );
      expectCommitsToEqualNames(parentCommits, ['C'], repository);
    });

    it(`deals with situations where squashed branches no longer exist in the repo but have a build`, async () => {
      // []: has build, <>: is squash merge, (): current commit
      //
      //  [MISSING] [no longer in repo]
      //
      //  [A]- C -<(D)> [main]
      const repository = repositories.twoRoots;
      await checkoutCommit('D', 'main', repository);
      const client = createClient({
        repository,
        builds: [
          ['A', 'main'],
          ['MISSING', 'branch'],
        ],
        // Talking to GH (etc) tells us that commit D is the merge commit for "branch" (which no longer exists)
        prs: [['D', 'branch']],
      });
      const git = { branch: 'main', ...(await getCommit(checkout)) };

      const { ancestorCommits: parentCommits } = await getParentCommits(
        { client, log, options, repository: checkout } as any,
        withGit(git)
      );
      expectCommitsToEqualNames(parentCommits, ['MISSING', 'A'], repository);
    });

    it(`keeps build commits from the index that are not SHAs out of git`, async () => {
      // As above, but the index returns commits that git could read as shell syntax or options.
      const repository = repositories.twoRoots;
      await checkoutCommit('D', 'main', repository);
      const notASha = '$(exit 1)--output=x';
      const client = createClient({
        repository,
        builds: [
          ['A', 'main'],
          [notASha, 'branch'],
        ],
        prs: [['D', 'branch']],
      });
      const { runQuery } = client;
      client.runQuery = async (query, variables) => {
        const result = await runQuery(query, variables);
        return query.includes('HasBuildsWithCommitsQuery')
          ? { app: { hasBuildsWithCommits: [...result.app.hasBuildsWithCommits, '--all'] } }
          : result;
      };
      const gitArguments: string[] = [];
      const { runGit } = runner;
      onTestFinished(() => {
        vi.restoreAllMocks();
      });
      vi.spyOn(runner, 'runGit').mockImplementation(async (settings, command, options) => {
        gitArguments.push(...command);
        return runGit(settings, command, options);
      });
      const git = { branch: 'main', ...(await getCommit(checkout)) };

      const { ancestorCommits: parentCommits } = await getParentCommits(
        { client, log, options, repository: checkout } as any,
        withGit(git)
      );
      // Like a commit that isn't in the repository, it still goes to the index as a parent.
      expectCommitsToEqualNames(parentCommits, [notASha, 'A'], repository);
      expect(gitArguments).not.toContain(notASha);
      expect(gitArguments).not.toContain('--all');
    });

    // We could support this situation via recursing and doing a second (etc) check for squash merge commits,
    // but that would make things a lot more complex and this situation seems quite unlikely and is easily avoided
    // by ensuring you run a build for E.
    it(`does not find parents for commits on a squashed branch that are themselves squash merge commits`, async () => {
      // []: has build, <>: is squash merge, (): current commit
      //
      //       [F]        [branch2]
      //      /
      //    [C]-<E>       [branch]
      //   /
      //  A -[B]-<D>- G  [main]
      const repository = repositories.doubleLoop;
      await checkoutCommit('G', 'main', repository);
      const client = createClient({
        repository,
        builds: [
          ['B', 'main'],
          ['C', 'branch'],
          ['F', 'branch2'],
        ],
        // Talking to GH (etc) tells us that D is the merge commit for "branch" and E for "branch2"
        prs: [
          ['D', 'branch'],
          ['E', 'branch2'],
        ],
      });
      const git = { branch: 'main', ...(await getCommit(checkout)) };

      const { ancestorCommits: parentCommits } = await getParentCommits(
        { client, log, options, repository: checkout } as any,
        withGit(git)
      );
      expectCommitsToEqualNames(parentCommits, ['C', 'B'], repository);
    });

    it(`does not affect finding a merge commit's parents (in correct order) when they already have a build`, async () => {
      // []: has build, <>: is squash merge, (): current commit
      //  A - B - C -[D]-(F)  [main]
      //            \   /
      //             [E]      [branch]
      const repository = repositories.simpleLoop;
      await checkoutCommit('F', 'main', repository);
      const client = createClient({
        repository,
        builds: [
          ['D', 'main'],
          ['E', 'branch'],
        ],
        // Talking to GH (etc) tells us that commit F is the merge commit for "branch"
        prs: [['F', 'branch']],
      });
      const git = { branch: 'main', ...(await getCommit(checkout)) };

      const { ancestorCommits: parentCommits } = await getParentCommits(
        { client, log, options, repository: checkout } as any,
        withGit(git)
      );
      expectCommitsToEqualNames(parentCommits, ['E', 'D'], repository);
    });
  });

  describe('visitedCommits', () => {
    it('marks commits with hasBuild correctly', async () => {
      //  A -[B]-(C) [main]
      const repository = repositories.simpleLoop;
      await checkoutCommit('C', 'main', repository);
      const client = createClient({ repository, builds: [['B', 'main']] });
      const git = { branch: 'main', ...(await getCommit(checkout)) };

      const { visitedCommits } = await getParentCommits(
        { client, log, options, repository: checkout } as any,
        withGit(git)
      );

      const { commitMap } = repository;
      const visited = Object.fromEntries(visitedCommits.map((v) => [v.commit, v]));

      expect(visited[commitMap.C.hash].hasBuild).toBe(false);
      expect(visited[commitMap.B.hash].hasBuild).toBe(true);
    });

    it('marks the PR merge commit as isMergePoint', async () => {
      //  A - B -[C]      [main]
      //            \
      //            (E)   [main, squash merge of branch]
      //           /
      //         [D]      [branch]
      const repository = repositories.simpleLoop;
      await checkoutCommit('E', 'main', repository);
      const client = createClient({
        repository,
        builds: [
          ['C', 'main'],
          ['D', 'branch'],
        ],
        prs: [['E', 'branch']],
      });
      const git = { branch: 'main', ...(await getCommit(checkout)) };

      const { visitedCommits } = await getParentCommits(
        { client, log, options, repository: checkout } as any,
        withGit(git)
      );

      const { commitMap } = repository;
      const visited = Object.fromEntries(visitedCommits.map((v) => [v.commit, v]));

      expect(visited[commitMap.E.hash].isMergePoint).toBe(true);
      expect(visited[commitMap.C.hash].isMergePoint).toBe(false);
    });

    it('marks commits at the shallow boundary as isShallowBoundary', async () => {
      //  A -[B]-(C)- D - F  [main]
      //            \   /
      //              E
      const repository = repositories.simpleLoop;
      await checkoutCommit('C', 'main', repository);
      const { commitMap } = repository;
      const client = createClient({ repository, builds: [['B', 'main']] });
      const git = {
        branch: 'main',
        ...(await getCommit(checkout)),
        shallowBoundaryCommits: [commitMap.B.hash],
      };

      const { visitedCommits } = await getParentCommits(
        { client, log, options, repository: checkout } as any,
        withGit(git)
      );

      const visited = Object.fromEntries(visitedCommits.map((v) => [v.commit, v]));
      expect(visited[commitMap.B.hash].isShallowBoundary).toBe(true);
      expect(visited[commitMap.C.hash].isShallowBoundary).toBe(false);
    });
  });
});

describe('getParentCommits with unusual git output', () => {
  const originalCwd = process.cwd();
  afterEach(() => {
    vi.restoreAllMocks();
    process.chdir(originalCwd);
  });

  it('returns only commits when a ref named after a commit makes git warn', async () => {
    //  A -[B]-(C)- D - F  [main], plus a branch named after B's SHA
    const repository = repositories.simpleLoop;
    await checkoutCommit('C', 'main', repository);
    const sha = repository.commitMap.B.hash;
    await repository.runGit(`git branch ${sha} ${sha}`);
    try {
      const client = createClient({ repository, builds: [['B', 'main']] });
      const git = { branch: 'main', ...(await getCommit(checkout)) };

      const { ancestorCommits: parentCommits } = await getParentCommits(
        { client, log, options, repository: checkout } as any,
        withGit(git)
      );
      expectCommitsToEqualNames(parentCommits, ['B'], repository);
    } finally {
      await repository.runGit(`git branch -D ${sha}`);
    }
  });

  it('never returns a line from git rev-list that is not a commit', async () => {
    //  A -[B]-(C)- D - F  [main], with an extra line in front of every rev-list result
    const repository = repositories.simpleLoop;
    await checkoutCommit('C', 'main', repository);
    const { runGit } = runner;
    vi.spyOn(runner, 'runGit').mockImplementation(async (settings, command, options) => {
      const output = await runGit(settings, command, options);
      return command[1] === 'rev-list' ? `warning: something\n${output}` : output;
    });
    const client = createClient({ repository, builds: [['B', 'main']] });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(parentCommits, ['B'], repository);
  });

  it('returns SHA-256 commits', async () => {
    //  [A]-(B)  [main], in a repository with SHA-256 object names
    const { path: dirname } = await tmp.dir({ unsafeCleanup: true, prefix: `chromatictest-` });
    const runGit = makeRunGit(dirname);
    await runGit('git init -q -b main --object-format=sha256');
    await runGit('git -c user.email=a@b.c -c user.name=A commit -q --allow-empty -m A');
    const { stdout } = await runGit('git rev-parse HEAD');
    const commitA = stdout.trim();
    await runGit('git -c user.email=a@b.c -c user.name=A commit -q --allow-empty -m B');
    process.chdir(dirname);

    const client = {
      runQuery: async (query: string, variables: any) => {
        if (query.includes('FirstCommittedAtQuery')) {
          return { app: { firstBuild: { committedAt: 0 }, lastBuild: null } };
        }
        if (query.includes('HasBuildsWithCommitsQuery')) {
          return { app: { hasBuildsWithCommits: variables.commits.filter((c) => c === commitA) } };
        }
        return { app: { mergedPullRequests: [] } };
      },
    };
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits: parentCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expect(parentCommits).toEqual([commitA]);
  });
});

// The mock index, with one query's answer replaced.
function clientAnswering(
  { repository, builds, prs }: Parameters<typeof createClient>[0],
  queryName: string,
  answer: unknown
) {
  const client = createClient({ repository, builds, prs });
  return {
    runQuery(query: string, variables: unknown) {
      return query.includes(queryName) ? answer : client.runQuery(query, variables);
    },
  };
}

// The mock index sends undefined for a missing build, where the real index sends null, and its pull
// requests always have a head build. These pin the answers it never gives, and the debug lines a
// run logs, against the same repositories.
describe('getParentCommits with the null fields the index sends', () => {
  const originalCwd = process.cwd();
  afterEach(() => {
    process.chdir(originalCwd);
  });

  it('returns no baseline when the first build is null', async () => {
    const repository = repositories.simpleLoop;
    await checkoutCommit('C', 'main', repository);
    const client = clientAnswering({ repository, builds: [['B', 'main']] }, 'FirstCommittedAt', {
      app: { firstBuild: null, lastBuild: null },
    });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const result = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expect(result).toEqual({ ancestorCommits: [], visitedCommits: [] });
  });

  it('skips a merged pull request whose head build is null', async () => {
    //  A - B -[C]- D -(F)  [main], F the merge commit of a pull request without a head build
    //            \   /
    //              E
    const repository = repositories.simpleLoop;
    await checkoutCommit('F', 'main', repository);
    const { commitMap } = repository;
    const client = clientAnswering({ repository, builds: [['C', 'main']] }, 'MergeCommits', {
      app: { mergedPullRequests: [{ mergeCommitSha: commitMap.F.hash, lastHeadBuild: null }] },
    });
    const git = { branch: 'main', ...(await getCommit(checkout)) };

    const { ancestorCommits, visitedCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(ancestorCommits, ['C'], repository);
    expect(visitedCommits.find((v) => v.commit === commitMap.F.hash)?.isMergePoint).toBe(false);
  });

  it('adds the head build of a merged pull request whose merge commit is null, as no merge point', async () => {
    //  A - B -[C]- D -(F)  [main]
    //            \   /
    //             [E]      head build of a pull request the index has no merge commit for
    const repository = repositories.simpleLoop;
    await checkoutCommit('F', 'main', repository);
    const { commitMap } = repository;
    const client = clientAnswering({ repository, builds: [['C', 'main']] }, 'MergeCommits', {
      app: {
        mergedPullRequests: [{ mergeCommitSha: null, lastHeadBuild: { commit: commitMap.E.hash } }],
      },
    });
    const git = { branch: 'main', ...(await getCommit(checkout)) };
    const debug = vi.fn();

    const { ancestorCommits, visitedCommits } = await getParentCommits(
      { client, log: { debug }, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(ancestorCommits, ['E'], repository);
    expect(visitedCommits.some((v) => v.isMergePoint)).toBe(false);
    expect(debug.mock.lastCall?.[0]).toMatch(/mergePoints=0$/);
  });

  it('skips the last build on the branch when the commit has no time', async () => {
    // [Z] [branch, rebased away]
    //
    //  A - B -[C]- D - F  [main]
    //            \
    //            (E)      [branch], whose commit time is missing
    const repository = repositories.simpleLoop;
    await checkoutCommit('E', 'branch', repository);
    const { commitMap } = repository;
    const Zhash = 'b0ff6070903ff046f769f958830d2ebf989ff981';
    const client = createClient({
      repository: {
        commitMap: { ...commitMap, Z: { hash: Zhash, committedAt: commitMap.A.committedAt } },
      },
      builds: [
        ['C', 'main'],
        ['Z', 'branch'],
      ],
    });
    const { committedAt: _, ...git } = { branch: 'branch', ...(await getCommit(checkout)) };

    const { ancestorCommits } = await getParentCommits(
      { client, log, options, repository: checkout } as any,
      withGit(git)
    );
    expectCommitsToEqualNames(ancestorCommits, ['C'], repository);
  });

  it('logs where each parent came from', async () => {
    // [Z] [branch, rebased away and at the shallow boundary]
    //
    //  A - B -[C]-[D]- F  [main]
    //            \
    //            (E)      [branch], the merge commit of two pull requests: one whose head build M
    //                     is not in the repository, and one whose head build is D
    const repository = repositories.simpleLoop;
    await checkoutCommit('E', 'branch', repository);
    const { commitMap } = repository;
    const Zhash = 'b0ff6070903ff046f769f958830d2ebf989ff981';
    const Mhash = 'c0ffee0000000000000000000000000000000000';
    const client = clientAnswering(
      {
        repository: {
          commitMap: { ...commitMap, Z: { hash: Zhash, committedAt: commitMap.A.committedAt } },
        },
        builds: [
          ['C', 'main'],
          ['Z', 'branch'],
        ],
      },
      'MergeCommits',
      {
        app: {
          mergedPullRequests: [
            { mergeCommitSha: commitMap.E.hash, lastHeadBuild: { commit: Mhash } },
            { mergeCommitSha: 'deadbeef00', lastHeadBuild: null },
            { mergeCommitSha: commitMap.E.hash, lastHeadBuild: { commit: commitMap.D.hash } },
          ],
        },
      }
    );
    const debug = vi.fn();
    const git = {
      branch: 'branch',
      ...(await getCommit(checkout)),
      shallowBoundaryCommits: [Zhash],
    };

    const { ancestorCommits } = await getParentCommits(
      { client, log: { debug }, options, repository: checkout } as any,
      withGit(git)
    );

    const names: Record<string, string> = { [Zhash]: 'Z', [Mhash]: 'M' };
    for (const [name, { hash }] of Object.entries(commitMap)) names[hash] = name;
    const named = (value: unknown) =>
      JSON.parse(JSON.stringify(value).replaceAll(/[\da-f]{40}/g, (hash) => names[hash] ?? hash));
    // The walk's own `step:` lines come from code this pin doesn't cover.
    const lines = debug.mock.calls
      .map((call) => named(call))
      .filter(([line]) => !line.startsWith('step:'));
    expect(lines).toEqual([
      [
        'App firstBuild: %o, lastBuild: %o',
        { committedAt: commitMap.C.committedAt * 1000 },
        { commit: 'Z', committedAt: commitMap.A.committedAt * 1000 },
      ],
      ['Last branch build commit Z not in index (shallow boundary), blindly appending to parents'],
      ['Merged PR build commit M not in index, blindly appending to parents'],
      ['Adding merged PR build commit D to commits with builds'],
      ['Final commitsWithBuilds: C,D'],
      ['visitedCommits: total=3, withBuilds=2, mergePoints=1'],
    ]);
    expect(named(ancestorCommits)).toEqual(['Z', 'M', 'D']);
  });
});
