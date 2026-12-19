import { beforeEach, describe, expect, it, vi } from 'vitest';

import { GitTimeout, openRepository } from '../../git';
import * as history from '../../git/history';
import TestLogger from '../testLogger';
import { AncestorMissingError, BaselineDirtyError, GitCommandError } from '../turbosnap/v1/errors';
import { getChangedFilesWithReplacement } from './getChangedFilesWithReplacement';

// Commits are SHAs, as the index sends them. The mocked repository has only `c0ffee`.
vi.mock('../../git/history', async (importOriginal) => ({
  ...(await importOriginal()),
  getChangedFilesSince: vi.fn(async (_: unknown, commit: string) => {
    if (commit === 'c0ffee') return ['changed', 'files'];
    throw new AncestorMissingError(commit, { cause: new Error(`fatal: bad object ${commit}`) });
  }),
  commitExists: vi.fn(async (_: unknown, commit: string) => commit === 'c0ffee'),
}));

const mockedGetChangedFilesSince = vi.mocked(history.getChangedFilesSince);

describe('getChangedFilesWithReplacements', () => {
  const client = { runQuery: vi.fn() } as any;
  beforeEach(() => {
    client.runQuery.mockReset();
  });
  const log = new TestLogger();
  const context = {
    client,
    log,
    repository: openRepository({ log, timeout: GitTimeout.default() }),
  };

  it('passes changedFiles on through on the happy path', async () => {
    expect(
      await getChangedFilesWithReplacement(context, {
        id: 'id',
        number: 3,
        commit: 'c0ffee',
        uncommittedHash: '',
        isLocalBuild: false,
      })
    ).toEqual({
      changedFiles: ['changed', 'files'],
    });

    expect(client.runQuery).not.toHaveBeenCalled();
  });

  it('uses a replacement when build has missing commit', async () => {
    const replacementBuild = {
      id: 'replacement',
      number: 2,
      commit: 'c0ffee',
      uncommittedHash: '',
    };
    client.runQuery.mockReturnValue({ app: { build: { ancestorBuilds: [replacementBuild] } } });

    expect(
      await getChangedFilesWithReplacement(context, {
        id: 'id',
        number: 3,
        commit: 'deadbeef',
        uncommittedHash: '',
        isLocalBuild: false,
      })
    ).toEqual({
      changedFiles: ['changed', 'files'],
      replacementBuild,
    });

    expect(client.runQuery).toHaveBeenCalled();
  });

  it('uses a replacement without running git when the commit is not a SHA', async () => {
    const replacementBuild = {
      id: 'replacement',
      number: 2,
      commit: 'c0ffee',
      uncommittedHash: '',
    };
    client.runQuery.mockReturnValue({ app: { build: { ancestorBuilds: [replacementBuild] } } });

    expect(
      await getChangedFilesWithReplacement(context, {
        id: 'id',
        number: 3,
        commit: '--output=x',
        uncommittedHash: '',
        isLocalBuild: false,
      })
    ).toEqual({ changedFiles: ['changed', 'files'], replacementBuild });
    expect(mockedGetChangedFilesSince).not.toHaveBeenCalledWith(expect.anything(), '--output=x');
  });

  it('uses a replacement when local build has uncommitted changes', async () => {
    const replacementBuild = {
      id: 'replacement',
      number: 2,
      commit: 'c0ffee',
      uncommittedHash: '',
    };
    client.runQuery.mockReturnValue({ app: { build: { ancestorBuilds: [replacementBuild] } } });

    expect(
      await getChangedFilesWithReplacement(context, {
        id: 'id',
        number: 3,
        commit: 'c0ffee',
        uncommittedHash: 'abcdef',
        isLocalBuild: true,
      })
    ).toEqual({
      changedFiles: ['changed', 'files'],
      replacementBuild,
    });

    expect(client.runQuery).toHaveBeenCalled();
  });

  it('runs git with the configured timeout for an existing baseline commit', async () => {
    const repository = openRepository({
      log,
      timeout: GitTimeout.fromOptions({ gitTimeout: 60_000 }),
    });
    const deps = { client, log, repository };
    const baselineBuild = {
      id: 'baseline',
      number: 3,
      commit: 'c0ffee',
      uncommittedHash: '',
      isLocalBuild: false,
    };

    const result = await getChangedFilesWithReplacement(deps, baselineBuild);

    expect(result.changedFiles).toEqual(['changed', 'files']);
    expect(mockedGetChangedFilesSince).toHaveBeenCalledWith(repository, baselineBuild.commit);
    expect(history.commitExists).not.toHaveBeenCalled();
    expect(result.replacementBuild).toBeUndefined();
  });

  it('runs git with the configured timeout when replacing a missing baseline commit', async () => {
    const repository = openRepository({
      log,
      timeout: GitTimeout.fromOptions({ gitTimeout: 60_000 }),
    });
    const deps = { client, log, repository };
    const baselineBuild = {
      id: 'baseline',
      number: 3,
      commit: 'deadbeef',
      uncommittedHash: '',
      isLocalBuild: false,
    };
    const replacementBuild = { ...baselineBuild, id: 'replacement', number: 2, commit: 'c0ffee' };
    client.runQuery.mockResolvedValue({ app: { build: { ancestorBuilds: [replacementBuild] } } });

    const result = await getChangedFilesWithReplacement(deps, baselineBuild);

    expect(result.changedFiles).toEqual(['changed', 'files']);
    expect(mockedGetChangedFilesSince).toHaveBeenNthCalledWith(1, repository, baselineBuild.commit);
    expect(history.commitExists).toHaveBeenCalledWith(repository, replacementBuild.commit);
    expect(mockedGetChangedFilesSince).toHaveBeenNthCalledWith(
      2,
      repository,
      replacementBuild.commit
    );
    expect(result.replacementBuild).toEqual(replacementBuild);
  });

  it('does not use a replacement when non-local build has uncommitted changes', async () => {
    const replacementBuild = {
      id: 'replacement',
      number: 2,
      commit: 'c0ffee',
      uncommittedHash: '',
    };
    client.runQuery.mockReturnValue({ app: { build: { ancestorBuilds: [replacementBuild] } } });

    expect(
      await getChangedFilesWithReplacement(context, {
        id: 'id',
        number: 3,
        commit: 'c0ffee',
        uncommittedHash: 'abcdef',
        isLocalBuild: false,
      })
    ).toEqual({
      changedFiles: ['changed', 'files'],
    });
  });

  it('throws AncestorMissingError if there is no replacement', async () => {
    const replacementBuild = {
      id: 'replacement',
      number: 2,
      commit: 'decade',
      uncommittedHash: '',
    };
    client.runQuery.mockReturnValue({ app: { build: { ancestorBuilds: [replacementBuild] } } });

    let err;
    try {
      await getChangedFilesWithReplacement(context, {
        id: 'id',
        number: 3,
        commit: 'deadbeef',
        uncommittedHash: '',
        isLocalBuild: false,
      });
    } catch (error) {
      err = error;
    }

    expect(err).toBeInstanceOf(AncestorMissingError);
    expect(err).toMatchObject({ commit: 'deadbeef' });
  });

  it('throws BaselineDirtyError when a local build with uncommitted changes has no replacement', async () => {
    client.runQuery.mockReturnValue({ app: { build: { ancestorBuilds: [] } } });

    let err;
    try {
      await getChangedFilesWithReplacement(context, {
        id: 'id',
        number: 3,
        commit: 'c0ffee',
        uncommittedHash: 'abcdef',
        isLocalBuild: true,
      });
    } catch (error) {
      err = error;
    }

    expect(err).toBeInstanceOf(BaselineDirtyError);
    expect(err).toMatchObject({ commit: 'c0ffee' });
  });

  it('rethrows unknown errors', async () => {
    mockedGetChangedFilesSince.mockImplementationOnce(() => {
      throw new GitCommandError('git diff', { cause: new Error('git broken') });
    });

    let err;
    try {
      await getChangedFilesWithReplacement(context, {
        id: 'id',
        number: 3,
        commit: 'c0ffee',
        uncommittedHash: '',
        isLocalBuild: false,
      });
    } catch (error) {
      err = error;
    }

    expect(err).toBeInstanceOf(GitCommandError);
    expect(client.runQuery).not.toHaveBeenCalled();
  });
});
