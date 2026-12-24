import { describe, expect, it } from 'vitest';

import { getGitInfo } from '..';
import TestLogger from '../lib/testLogger';
import {
  getCloneDepth,
  getShallowBoundaryCommits,
  getSlug,
  getUncommittedHash,
  getUserEmail,
  GitTimeout,
  openRepository,
} from '.';
import { createDirectory, createRepository } from './pin/repository';

// Outside a repository every getter that runs git fails.
function outsideRepository() {
  const log = new TestLogger();
  return {
    log,
    repository: openRepository({ log, timeout: GitTimeout.default(), cwd: createDirectory() }),
  };
}

describe('a getter a build can go without', () => {
  it.each([
    ['getUserEmail', getUserEmail, 'debug', 'Failed to retrieve Git user email'],
    ['getSlug', getSlug, 'debug', 'Failed to retrieve Git repository slug'],
    ['getUncommittedHash', getUncommittedHash, 'warn', 'Failed to retrieve uncommitted files hash'],
    ['getCloneDepth', getCloneDepth, 'debug', 'Failed to detect clone depth'],
    [
      'getShallowBoundaryCommits',
      getShallowBoundaryCommits,
      'debug',
      'Failed to retrieve shallow boundary commits',
    ],
  ] as const)('%s logs its failure and returns undefined', async (_, get, level, message) => {
    const { log, repository } = outsideRepository();

    expect(await get(repository)).toBeUndefined();
    expect(log[level].mock.calls.filter((call) => call.includes(message))).toHaveLength(1);
  });
});

describe('getGitInfo', () => {
  it('resolves with an empty email when git has none', async () => {
    const repository = createRepository();
    repository.commit('first', { 'a.txt': 'a\n' });
    repository.git('config', '--unset', 'user.email');
    process.chdir(repository.root);

    await expect(getGitInfo({ log: new TestLogger() })).resolves.toMatchObject({
      userEmail: '',
      // The MD5 of the empty string.
      userEmailHash: 'd41d8cd98f00b204e9800998ecf8427e',
    });
  });
});
