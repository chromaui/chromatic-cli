import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { getCommit } from '../../git';
import * as runner from '../../git/runner';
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
});
