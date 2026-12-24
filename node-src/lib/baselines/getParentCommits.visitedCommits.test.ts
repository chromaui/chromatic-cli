import { describe, expect, it } from 'vitest';

import { getCommit } from '../../git';
import {
  checkout,
  checkoutCommit,
  createClient,
  log,
  options,
  repositories,
  withGit,
} from './__fixtures__/parentCommitsRepositories';
import { getParentCommits } from './getParentCommits';

describe('getParentCommits', () => {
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
