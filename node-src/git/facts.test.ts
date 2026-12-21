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
      describeCheckout(outsideRepository().repository, {
        facts: { commit: 'required', branch: 'required' },
      })
    ).rejects.toThrow('git --no-pager log -n 1');
    await expect(
      describeCheckout(outsideRepository().repository, {
        facts: { branch: 'required', commit: 'required' },
      })
    ).rejects.toThrow('git rev-parse --abbrev-ref HEAD');
  });

  it('reports an optional failure once and keeps it on every request', async () => {
    const { log, repository } = outsideRepository();

    const first = await describeCheckout(repository, { facts: { userEmail: 'optional' } });
    const second = await describeCheckout(repository, { facts: { userEmail: 'optional' } });

    expect(first.userEmail).toBeUndefined();
    expect(second.failures.userEmail).toBe(first.failures.userEmail);
    expect(
      log.debug.mock.calls.filter(([message]) => message === 'Failed to retrieve Git user email')
    ).toHaveLength(1);
    await expect(describeCheckout(repository, { facts: { userEmail: 'required' } })).rejects.toBe(
      first.failures.userEmail
    );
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
    const request = { facts: { uncommittedHash: 'required' } } as const;

    const first = await describeCheckout(opened, request);
    const again = await describeCheckout(opened, request);
    const ignoringLog = await describeCheckout(opened, { ...request, ignoredFiles: ['debug.log'] });

    expect(first.uncommittedHash).not.toBe('');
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
      facts: { shallowBoundaryCommits: 'required', uncommittedHash: 'required' },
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
});

describe('GitTimeout', () => {
  it('gives git the default timeout when a JavaScript caller passes a null gitTimeout', () => {
    const options = { gitTimeout: null as unknown as number };

    expect(GitTimeout.fromPublicOptions(options)).toBe(GitTimeout.default());
  });
});
