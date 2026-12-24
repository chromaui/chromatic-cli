import { describe, it } from 'vitest';

import { getCommit } from '../../git';
import {
  checkout,
  checkoutCommit,
  createClient,
  expectCommitsToEqualNames,
  log,
  options,
  repositories,
  withGit,
} from './__fixtures__/parentCommitsRepositories';
import { getParentCommits } from './getParentCommits';
import createMockIndex from './mocks/mockIndex';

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
});
