import { describe, expect, it } from 'vitest';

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

describe('getParentCommits', () => {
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
});
