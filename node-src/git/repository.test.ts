import { describe, expect, it } from 'vitest';

import { getGitInfo } from '..';
import TestLogger from '../lib/testLogger';
import {
  getCloneDepth,
  getShallowBoundaryCommits,
  getUncommittedHash,
  getUserEmail,
  GitTimeout,
  openRepository,
} from '.';
import { cloneRepository, createDirectory, createRepository } from './pin/repository';

// Outside a repository every getter that runs git fails.
function outsideRepository() {
  const log = new TestLogger();
  return {
    log,
    repository: openRepository({ log, timeout: GitTimeout.default(), cwd: createDirectory() }),
  };
}

describe('a getter a build can go without', () => {
  it('logs its failure and returns undefined', async () => {
    const { log, repository } = outsideRepository();

    expect(await getUserEmail(repository)).toBeUndefined();
    expect(await getCloneDepth(repository)).toBeUndefined();
    expect(log.debug.mock.calls.map(([message]) => message)).toContain(
      'Failed to retrieve Git user email'
    );
  });
});

describe('getters in a repository', () => {
  it("read files relative to the repository's directory, not the process's", async () => {
    const origin = createRepository();
    origin.commit('first', { 'a.txt': 'a\n' });
    origin.commit('second', { 'a.txt': 'b\n' });
    const clone = cloneRepository(origin, '--depth=1');
    clone.write({ 'debug.log': 'log\n' });
    process.chdir(createDirectory());
    const opened = openRepository({
      log: new TestLogger(),
      timeout: GitTimeout.default(),
      cwd: clone.root,
    });

    expect(await getShallowBoundaryCommits(opened)).toEqual([clone.git('rev-parse', 'HEAD')]);
    expect(await getUncommittedHash(opened, ['debug.log'])).toBe('');
  });
});

describe('getGitInfo', () => {
  it('names the branch lookup when it runs outside a repository', async () => {
    process.chdir(createDirectory());

    await expect(getGitInfo({ log: new TestLogger() })).rejects.toThrow(
      'git rev-parse --abbrev-ref HEAD'
    );
  });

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

describe('GitTimeout', () => {
  it('gives git the default timeout when a JavaScript caller passes a null gitTimeout', () => {
    const options = { gitTimeout: null as unknown as number };

    expect(GitTimeout.fromPublicOptions(options)).toBe(GitTimeout.default());
  });
});
