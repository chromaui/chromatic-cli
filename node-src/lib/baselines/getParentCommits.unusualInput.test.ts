import process from 'process';
import tmp from 'tmp-promise';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getCommit } from '../../git';
import * as runner from '../../git/runner';
import {
  checkout,
  checkoutCommit,
  createClient,
  expectCommitsToEqualNames,
  log,
  makeRunGit,
  options,
  repositories,
  withGit,
} from './__fixtures__/parentCommitsRepositories';
import { getParentCommits } from './getParentCommits';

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
