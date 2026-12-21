import { describe, expect, it } from 'vitest';

import { getGitInfo } from '..';
import TestLogger from '../lib/testLogger';
import { describeCheckout, GitTimeout, openRepository } from '.';
import { cloneRepository, createDirectory, createRepository } from './pin/repository';

// Outside a repository every fact that runs git fails, so the error names the first one that ran.
function outsideRepository() {
  const log = new TestLogger();
  return {
    log,
    repository: openRepository({ log, timeout: GitTimeout.default(), cwd: createDirectory() }),
  };
}

describe('describeCheckout', () => {
  it('reads facts in the order the request lists them', async () => {
    await expect(
      describeCheckout(outsideRepository().repository, { facts: ['commit', 'branch'] })
    ).rejects.toThrow('git --no-pager log -n 1');
    await expect(
      describeCheckout(outsideRepository().repository, { facts: ['branch', 'commit'] })
    ).rejects.toThrow('git rev-parse --abbrev-ref HEAD');
  });

  it('logs a fact a build can go without once, and leaves it undefined on every request', async () => {
    const { log, repository } = outsideRepository();

    const first = await describeCheckout(repository, { facts: ['userEmail', 'cloneDepth'] });
    const second = await describeCheckout(repository, { facts: ['userEmail'] });

    expect(first).toEqual({ userEmail: undefined, cloneDepth: undefined });
    expect(second).toEqual({ userEmail: undefined });
    expect(
      log.debug.mock.calls.filter(([message]) => message === 'Failed to retrieve Git user email')
    ).toHaveLength(1);
  });
});

describe('describeCheckout in a repository', () => {
  it('runs git once for a fact, and again only for other parameters', async () => {
    const repository = createRepository();
    repository.commit('first', { 'a.txt': 'a\n' });
    repository.write({ 'debug.log': 'log\n' });
    process.chdir(repository.root);
    const log = new TestLogger();
    const opened = openRepository({ log, timeout: GitTimeout.default() });
    const request = { facts: ['uncommittedHash'] } as const;

    const first = await describeCheckout(opened, request);
    const again = await describeCheckout(opened, request);
    const ignoringLog = await describeCheckout(opened, { ...request, ignoredFiles: ['debug.log'] });

    expect(first.uncommittedHash).toMatch(/^[0-9a-f]{40}$/);
    expect(again.uncommittedHash).toBe(first.uncommittedHash);
    expect(ignoringLog.uncommittedHash).toBe('');
    const hashes = log.debug.mock.calls.filter(
      ([message]) => message === 'execGitCommand: git hash-object --stdin'
    );
    expect(hashes).toHaveLength(1);
  });

  it("reads files relative to the repository's directory, not the process's", async () => {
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

    const facts = await describeCheckout(opened, {
      facts: ['shallowBoundaryCommits', 'uncommittedHash'],
      ignoredFiles: ['debug.log'],
    });

    expect(facts).toMatchObject({
      shallowBoundaryCommits: [clone.git('rev-parse', 'HEAD')],
      uncommittedHash: '',
    });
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
