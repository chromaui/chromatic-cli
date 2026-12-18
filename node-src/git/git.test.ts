/* eslint-disable max-lines */
import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import TestLogger from '../lib/testLogger';
import {
  AncestorMissingError,
  BaselineCheckoutFailedError,
  GitCommandError,
} from '../lib/turbosnap/v1/errors';
import * as execGit from './execGit';
import {
  checkout,
  checkoutFile,
  commitExists,
  commitsExist,
  findFilesFromRepositoryRoot,
  findMergeBase,
  getBranch,
  getChangedFiles,
  getCloneDepth,
  getCloneFilter,
  getCommit,
  getCommittedFileCount,
  getNumberOfCommitters,
  getRepositoryCreationDate,
  getRestorePoint,
  getShallowBoundaryCommits,
  getSlug,
  getStorybookCreationDate,
  getUncommittedHash,
  getUserEmail,
  getVersion,
  getVisitedCommitDetails,
  hasPreviousCommit,
  restoreCheckout,
  trackedFiles,
} from './git';
import { MissingReferenceError } from './revisions';

vi.mock('./execGit');
vi.mock('fs/promises', () => ({ mkdir: vi.fn(), readFile: vi.fn(), stat: vi.fn() }));

const execGitCommand = vi.mocked(execGit.execGitCommand);
const execGitCommandEntries = vi.mocked(execGit.execGitCommandEntries);
const execGitCommandOneLine = vi.mocked(execGit.execGitCommandOneLine);
const execGitCommandCountLines = vi.mocked(execGit.execGitCommandCountLines);
const execGitCommandToFile = vi.mocked(execGit.execGitCommandToFile);

const { mkdir, readFile, stat } = vi.mocked(await import('fs/promises'));

const ctx = { log: new TestLogger(), options: {} };

afterEach(() => {
  vi.clearAllMocks();
});

describe('getVersion', () => {
  it('returns the Git version', async () => {
    execGitCommand.mockResolvedValue('git version 2.39.5 (Apple Git-154)');
    expect(await getVersion(ctx)).toEqual('2.39.5');
  });
});

describe('getUserEmail', () => {
  it('returns the user email', async () => {
    execGitCommand.mockResolvedValue('support@chromatic.com');
    expect(await getUserEmail(ctx)).toEqual('support@chromatic.com');
  });
});

describe('getCommit', () => {
  it('parses log output', async () => {
    execGitCommand.mockResolvedValue(
      `19b6c9c5b3d34d9fc55627fcaf8a85bd5d5e5b2a ## 1696588814 ## info@ghengeveld.nl ## Gert Hengeveld`
    );
    expect(await getCommit(ctx)).toEqual({
      commit: '19b6c9c5b3d34d9fc55627fcaf8a85bd5d5e5b2a',
      committedAt: 1_696_588_814 * 1000,
      committerEmail: 'info@ghengeveld.nl',
      committerName: 'Gert Hengeveld',
    });
  });

  it('ignores gpg signature information', async () => {
    execGitCommand.mockResolvedValue(
      `gpg: Signature made Fri Oct  6 12:40:14 2023 CEST
gpg:                using RSA key 4AEE18F83AFDEB23
gpg: Can't check signature: No public key
19b6c9c5b3d34d9fc55627fcaf8a85bd5d5e5b2a ## 1696588814 ## info@ghengeveld.nl ## Gert Hengeveld`.trim()
    );
    expect(await getCommit(ctx)).toEqual({
      commit: '19b6c9c5b3d34d9fc55627fcaf8a85bd5d5e5b2a',
      committedAt: 1_696_588_814 * 1000,
      committerEmail: 'info@ghengeveld.nl',
      committerName: 'Gert Hengeveld',
    });
  });

  describe('with a revision from outside the CLI', () => {
    let markerDirectory: string;

    beforeEach(async () => {
      const actualExecGit = await vi.importActual<typeof execGit>('./execGit');
      execGitCommand.mockImplementation(actualExecGit.execGitCommand);
      markerDirectory = mkdtempSync(path.join(os.tmpdir(), 'chromatic-getcommit-'));
    });

    afterEach(() => {
      execGitCommand.mockReset();
      rmSync(markerDirectory, { recursive: true, force: true });
    });

    it('passes the revision to git as one argument, without a shell', async () => {
      const substitutionMarker = path.join(markerDirectory, 'substitution');
      const redirectMarker = path.join(markerDirectory, 'redirect');

      // A valid branch name, so it can arrive through GITHUB_HEAD_REF.
      const revision = `evil$(touch\${IFS}${substitutionMarker});echo>${redirectMarker}`;

      await expect(getCommit(ctx, revision)).rejects.toThrow(/ambiguous argument 'evil\$\(touch/);
      expect(existsSync(substitutionMarker)).toBe(false);
      expect(existsSync(redirectMarker)).toBe(false);
    });

    it('does not let the revision pass options to git', async () => {
      const outputMarker = path.join(markerDirectory, 'output');

      await expect(getCommit(ctx, `--output=${outputMarker}`)).rejects.toThrow('Invalid revision');
      expect(existsSync(outputMarker)).toBe(false);
    });
  });
});

describe('getBranch', () => {
  it('returns the branch name', async () => {
    execGitCommand.mockResolvedValue('main');
    expect(await getBranch(ctx)).toEqual('main');
  });

  it('returns HEAD if the branch is not found', async () => {
    execGitCommand.mockResolvedValue('');
    expect(await getBranch(ctx)).toEqual('HEAD');
  });

  it('supports Git before v2.22', async () => {
    execGitCommand.mockRejectedValueOnce(new Error(`git: 'branch' is not a git command`));
    execGitCommand.mockResolvedValue('refs/heads/main');
    expect(await getBranch(ctx)).toEqual('main');
  });

  it('supports Git v1.7', async () => {
    execGitCommand.mockRejectedValueOnce(new Error(`git: 'branch' is not a git command`));
    execGitCommand.mockRejectedValueOnce(new Error(`git: 'symbolic-ref' is not a git command`));
    execGitCommand.mockResolvedValue('heads/main');
    expect(await getBranch(ctx)).toEqual('main');
  });
});

describe('getUncommittedHash', () => {
  beforeEach(() => {
    stat.mockResolvedValue({ isFile: () => true } as any);
  });

  it('returns the uncommitted hash', async () => {
    execGitCommand.mockResolvedValue('1234567890');
    expect(await getUncommittedHash(ctx)).toEqual('1234567890');
  });

  it('lists untracked files relative to the repository root', async () => {
    execGitCommand.mockResolvedValue('1234567890');
    await getUncommittedHash(ctx);
    expect(execGitCommand).toHaveBeenCalledWith(ctx, [
      'git',
      '-c',
      'core.quotePath=false',
      'ls-files',
      '--others',
      '--exclude-standard',
      '--full-name',
    ]);
  });

  it('hashes only regular files, leaving out the files the CLI writes', async () => {
    // Run from a subdirectory: the CLI's files are resolved from there, not from the root.
    const root = path.dirname(process.cwd());
    const cwd = path.basename(process.cwd());
    const outputs = {
      'git -c core.quotePath=false -c diff.relative=false diff --name-only --diff-filter=d --cached':
        'src/staged.ts\n',
      'git -c core.quotePath=false -c diff.relative=false diff --name-only --diff-filter=d':
        'src/unstaged.ts\nsubmodule\n',
      'git -c core.quotePath=false ls-files --others --exclude-standard --full-name': [
        `${cwd}/chromatic.log`,
        `${cwd}/build-storybook.log`,
        `${cwd}/chromatic-diagnostics.json`,
        'logs/custom.log',
        'chromatic.log', // Not the CLI's: it's at the root, and the CLI ran from the subdirectory.
        'nested-repo/',
        'src/vanished.ts',
        'src/untracked.ts',
      ].join('\n'),
      'git rev-parse --show-toplevel': root,
      'git hash-object --stdin-paths': 'a\nb\nc\nd\n',
      'git hash-object --stdin': 'abc123\n',
    };
    execGitCommand.mockImplementation(async (_, command) => outputs[command.join(' ')]);
    stat.mockImplementation(async (filePath) => {
      if (filePath === path.join(root, 'src/vanished.ts')) throw new Error('ENOENT');
      // A submodule and an untracked nested repository are directories.
      const directories = new Set([path.join(root, 'submodule'), path.join(root, 'nested-repo/')]);
      return { isFile: () => !directories.has(String(filePath)) } as any;
    });

    expect(await getUncommittedHash(ctx, [path.join(root, 'logs/custom.log'), undefined])).toBe(
      'abc123'
    );
    expect(execGitCommand).toHaveBeenCalledWith(ctx, ['git', 'hash-object', '--stdin-paths'], {
      input: 'src/staged.ts\nsrc/unstaged.ts\nchromatic.log\nsrc/untracked.ts',
    });
  });
});

describe('getSlug', () => {
  it('returns the slug portion of the git url', async () => {
    execGitCommand.mockResolvedValue('git@github.com:chromaui/chromatic-cli.git');
    expect(await getSlug(ctx)).toBe('chromaui/chromatic-cli');

    execGitCommand.mockResolvedValue('https://github.com/chromaui/chromatic-cli');
    expect(await getSlug(ctx)).toBe('chromaui/chromatic-cli');

    execGitCommand.mockResolvedValue('https://gitlab.com/foo/bar.baz.git');
    expect(await getSlug(ctx)).toBe('foo/bar.baz');
  });

  it('handles Azure DevOps remote urls', async () => {
    execGitCommand.mockResolvedValue('https://dev.azure.com/org/project/_git/repo');
    expect(await getSlug(ctx)).toBe('project/repo');

    execGitCommand.mockResolvedValue('https://org@dev.azure.com/org/project/_git/repo');
    expect(await getSlug(ctx)).toBe('project/repo');

    execGitCommand.mockResolvedValue('git@ssh.dev.azure.com:v3/org/project/repo');
    expect(await getSlug(ctx)).toBe('project/repo');
  });

  it('does not alter repo names containing _git', async () => {
    execGitCommand.mockResolvedValue('https://github.com/owner/my_git_repo.git');
    expect(await getSlug(ctx)).toBe('owner/my_git_repo');
  });

  it('does not drop a _git path segment for non-Azure DevOps remotes', async () => {
    execGitCommand.mockResolvedValue('https://gitlab.com/group/_git/repo.git');
    expect(await getSlug(ctx)).toBe('_git/repo');
  });

  it('decodes percent-encoded Azure DevOps project and repo names', async () => {
    execGitCommand.mockResolvedValue('https://dev.azure.com/org/My%20Project/_git/My%20Repo');
    expect(await getSlug(ctx)).toBe('my project/my repo');

    execGitCommand.mockResolvedValue('git@ssh.dev.azure.com:v3/org/My%20Project/My%20Repo');
    expect(await getSlug(ctx)).toBe('my project/my repo');

    execGitCommand.mockResolvedValue('https://org.visualstudio.com/My%20Project/_git/My%20Repo');
    expect(await getSlug(ctx)).toBe('my project/my repo');
  });

  it('keeps malformed percent-encoding in Azure DevOps remote urls as-is', async () => {
    execGitCommand.mockResolvedValue('https://dev.azure.com/org/bad%zz/_git/repo');
    expect(await getSlug(ctx)).toBe('bad%zz/repo');
  });

  it('uses the repo name as the project for short-form Azure DevOps remote urls', async () => {
    execGitCommand.mockResolvedValue('https://dev.azure.com/org/_git/repo');
    expect(await getSlug(ctx)).toBe('repo/repo');

    execGitCommand.mockResolvedValue('https://org@dev.azure.com/org/_git/repo');
    expect(await getSlug(ctx)).toBe('repo/repo');

    execGitCommand.mockResolvedValue('https://org.visualstudio.com/_git/repo');
    expect(await getSlug(ctx)).toBe('repo/repo');

    execGitCommand.mockResolvedValue('https://org.visualstudio.com/DefaultCollection/_git/repo');
    expect(await getSlug(ctx)).toBe('repo/repo');

    execGitCommand.mockResolvedValue('https://dev.azure.com/org/_git/My%20Repo');
    expect(await getSlug(ctx)).toBe('my repo/my repo');
  });

  it('skips the DefaultCollection segment in visualstudio.com remote urls', async () => {
    execGitCommand.mockResolvedValue(
      'https://org.visualstudio.com/DefaultCollection/project/_git/repo'
    );
    expect(await getSlug(ctx)).toBe('project/repo');
  });

  it('ignores trailing slashes in the remote url', async () => {
    execGitCommand.mockResolvedValue('https://github.com/chromaui/chromatic-cli/');
    expect(await getSlug(ctx)).toBe('chromaui/chromatic-cli');

    execGitCommand.mockResolvedValue('https://gitlab.com/foo/bar.baz.git/');
    expect(await getSlug(ctx)).toBe('foo/bar.baz');

    execGitCommand.mockResolvedValue('ssh://git@github.com/chromaui/chromatic-cli.git//');
    expect(await getSlug(ctx)).toBe('chromaui/chromatic-cli');
  });
});

describe('hasPreviousCommit', () => {
  it('returns true if a commit is found', async () => {
    execGitCommand.mockResolvedValue(`19b6c9c5b3d34d9fc55627fcaf8a85bd5d5e5b2a`);
    expect(await hasPreviousCommit(ctx)).toEqual(true);
  });

  it('returns false if no commit is found', async () => {
    execGitCommand.mockResolvedValue(``);
    expect(await hasPreviousCommit(ctx)).toEqual(false);
  });

  it('ignores gpg signature information', async () => {
    execGitCommand.mockResolvedValue(
      `
gpg: Signature made Fri Oct  6 12:40:14 2023 CEST
gpg:                using RSA key 4AEE18F83AFDEB23
gpg: Can't check signature: No public key
19b6c9c5b3d34d9fc55627fcaf8a85bd5d5e5b2a`.trim()
    );
    expect(await hasPreviousCommit(ctx)).toEqual(true);
  });
});

describe('commitExists', () => {
  it('returns true if the commit exists', async () => {
    execGitCommand.mockResolvedValue('');
    expect(await commitExists(ctx, '1234567890')).toEqual(true);
  });

  it('returns false if the commit does not exist', async () => {
    execGitCommand.mockRejectedValueOnce(
      new Error(`fatal: Not a valid object name 1234567890^{commit}`)
    );
    expect(await commitExists(ctx, '1234567890')).toEqual(false);
  });
});

describe('commitsExist', () => {
  it('does not run git when given no commits', async () => {
    expect(await commitsExist(ctx, [])).toEqual(new Set());
    expect(execGitCommand).not.toHaveBeenCalled();
  });

  it('matches results to inputs by line position', async () => {
    const full = 'a'.repeat(40);
    execGitCommand.mockResolvedValue(
      [
        'bbb^{commit} missing',
        `${full} commit 284`,
        'ccc^{commit} ambiguous',
        `${'d'.repeat(40)} commit 190`,
      ].join('\n')
    );
    // The short `aaa` is printed back as its full SHA, so text matching would miss it.
    expect(await commitsExist(ctx, ['bbb', 'aaa', 'ccc', 'ddd'])).toEqual(new Set(['aaa', 'ddd']));
    expect(execGitCommand).toHaveBeenCalledWith(ctx, ['git', 'cat-file', '--batch-check'], {
      input: 'bbb^{commit}\naaa^{commit}\nccc^{commit}\nddd^{commit}',
    });
  });

  it('checks commits one at a time when the line count does not match the input', async () => {
    execGitCommand.mockImplementation(async (_, command) => {
      if (command.join(' ') === 'git cat-file --batch-check') return `${'a'.repeat(40)} commit 284`;
      if (command.join(' ') === 'git cat-file -e bbb^{commit}') return '';
      throw new Error('fatal: Not a valid object name');
    });
    // By position, the single line would wrongly mark `aaa` as existing.
    expect(await commitsExist(ctx, ['aaa', 'bbb'])).toEqual(new Set(['bbb']));
  });

  it('checks commits one at a time when the batch call fails', async () => {
    execGitCommand.mockImplementation(async (_, command) => {
      if (command.join(' ') === 'git cat-file -e aaa^{commit}') return '';
      throw new Error('Command timed out');
    });
    expect(await commitsExist(ctx, ['aaa', 'bbb'])).toEqual(new Set(['aaa']));
  });
});

describe('findMergeBase', () => {
  let repository: string;
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args],
      { cwd: repository, encoding: 'utf8' }
    ).trim();

  beforeEach(async () => {
    const actualExecGit = await vi.importActual<typeof execGit>('./execGit');
    repository = mkdtempSync(path.join(os.tmpdir(), 'chromatic-git-'));
    execGitCommand.mockImplementation((deps, command, options) =>
      actualExecGit.execGitCommand(deps, command, { ...options, cwd: repository })
    );
  });

  afterEach(() => {
    execGitCommand.mockReset();
    rmSync(repository, { recursive: true, force: true });
  });

  it('picks one of several merge bases', async () => {
    git('init', '-q');
    git('checkout', '-q', '-b', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'common');
    git('checkout', '-q', '-b', 'feature');
    git('commit', '-q', '--allow-empty', '-m', 'feature');
    const featureCommit = git('rev-parse', 'HEAD');
    git('checkout', '-q', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'main');
    const mainCommit = git('rev-parse', 'HEAD');
    // A criss-cross merge: each branch merges the other's commit, so both commits are merge bases.
    git('merge', '-q', '--no-ff', '-m', 'merge feature', featureCommit);
    git('checkout', '-q', 'feature');
    git('merge', '-q', '--no-ff', '-m', 'merge main', mainCommit);

    expect([featureCommit, mainCommit]).toContain(await findMergeBase(ctx, 'feature', 'main'));
  });
});

describe('getRestorePoint and restoreCheckout', () => {
  let repository: string;
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args],
      { cwd: repository, encoding: 'utf8' }
    ).trim();
  // `HEAD` when detached. Not `git branch --show-current`, which git 2.15 doesn't have.
  const head = () => ({
    reference: git('rev-parse', '--symbolic-full-name', 'HEAD'),
    commit: git('rev-parse', 'HEAD'),
  });

  beforeEach(async () => {
    const actualExecGit = await vi.importActual<typeof execGit>('./execGit');
    repository = mkdtempSync(path.join(os.tmpdir(), 'chromatic-git-'));
    execGitCommand.mockImplementation((deps, command, options) =>
      actualExecGit.execGitCommand(deps, command, { ...options, cwd: repository })
    );
    // Without a reflog, `git checkout -` has no earlier checkout to return to.
    git('init', '-q');
    git('config', 'core.logAllRefUpdates', 'false');
    rmSync(path.join(repository, '.git', 'logs'), { recursive: true, force: true });
    git('checkout', '-q', '-b', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'merge base');
    git('checkout', '-q', '-b', 'feature');
    git('commit', '-q', '--allow-empty', '-m', 'feature');
  });

  afterEach(() => {
    execGitCommand.mockReset();
    rmSync(repository, { recursive: true, force: true });
  });

  it('returns to the starting branch, even with a tag named like it', async () => {
    git('tag', 'feature', 'main');
    const start = head();

    const point = await getRestorePoint(ctx);
    await checkout(ctx, git('rev-parse', 'main'));
    await restoreCheckout(ctx, point);

    expect(point).toEqual({ branch: 'feature' });
    expect(head()).toEqual(start);
  });

  it('returns to the starting commit when HEAD was detached', async () => {
    git('checkout', '-q', '--detach');
    const start = head();

    const point = await getRestorePoint(ctx);
    await checkout(ctx, git('rev-parse', 'main'));
    await restoreCheckout(ctx, point);

    expect(point).toEqual({ commit: start.commit });
    expect(head()).toEqual({ reference: 'HEAD', commit: start.commit });
  });

  it('fails instead of checking out a file when the branch is gone', async () => {
    writeFileSync(path.join(repository, 'feature'), 'a file, not a branch');
    git('add', 'feature');
    git('commit', '-q', '-m', 'add a file named like the branch');
    const point = await getRestorePoint(ctx);
    await checkout(ctx, git('rev-parse', 'main'));
    git('branch', '-D', 'feature');

    await expect(restoreCheckout(ctx, point)).rejects.toThrow('invalid reference: feature');
  });

  it('rethrows a failure that does not mean HEAD is detached', async () => {
    execGitCommand.mockRejectedValueOnce(new Error('Command timed out'));

    await expect(getRestorePoint(ctx)).rejects.toThrow('Command timed out');
  });
});

describe('with values from outside the CLI', () => {
  let markerDirectory: string;

  beforeEach(async () => {
    const actualExecGit = await vi.importActual<typeof execGit>('./execGit');
    execGitCommand.mockImplementation(actualExecGit.execGitCommand);
    markerDirectory = mkdtempSync(path.join(os.tmpdir(), 'chromatic-git-'));
  });

  afterEach(() => {
    execGitCommand.mockReset();
    rmSync(markerDirectory, { recursive: true, force: true });
  });

  it('does not pass a commit from the index that is not a SHA to git', async () => {
    const marker = path.join(markerDirectory, 'marker');

    expect(await commitExists(ctx, `$(touch ${marker})`)).toBe(false);
    await expect(getChangedFiles(ctx, `--output=${marker}`)).rejects.toThrow(AncestorMissingError);
    expect(execGitCommand).not.toHaveBeenCalled();
    expect(existsSync(marker)).toBe(false);
  });

  it('does not let a --patch-build branch run commands or pass options to git', async () => {
    const marker = path.join(markerDirectory, 'marker');

    await expect(findMergeBase(ctx, `--output=${marker}`, 'HEAD')).rejects.toThrow(
      'Invalid revision'
    );
    await expect(findMergeBase(ctx, 'HEAD', `--output=${marker}`)).rejects.toThrow(
      'Invalid revision'
    );
    // git reads it as one ref it can't resolve, so there is no merge base.
    await expect(findMergeBase(ctx, `main;touch ${marker};#`, 'HEAD')).rejects.toThrow(
      MissingReferenceError
    );
    expect(existsSync(marker)).toBe(false);
  });
});

describe('findMergeBase', () => {
  it('finds no merge base when git exits 1 because the refs share no history', async () => {
    execGitCommand.mockRejectedValue(Object.assign(new Error('Command failed'), { exitCode: 1 }));
    expect(await findMergeBase(ctx, 'feature', 'main')).toBeUndefined();
  });

  it('names the ref git cannot resolve', async () => {
    execGitCommand.mockRejectedValue(
      Object.assign(new Error('Command failed'), {
        exitCode: 128,
        // git warns about the other ref first when it names both a branch and a tag.
        stderr: "warning: refname 'main' is ambiguous.\nfatal: Not a valid object name feature",
      })
    );
    await expect(findMergeBase(ctx, 'feature', 'main')).rejects.toMatchObject({ ref: 'feature' });
  });

  it('rethrows any other git failure, even when a ref holds the diagnostic', async () => {
    execGitCommand.mockRejectedValue(
      Object.assign(new Error('git merge-base --all Not a valid object name main'), {
        exitCode: 128,
        stderr: 'fatal: bad object deadbeef',
      })
    );
    await expect(findMergeBase(ctx, 'Not a valid object name', 'main')).rejects.toThrow(
      'git merge-base'
    );
  });
});

describe('getChangedFiles', () => {
  it('returns the parsed list of changed files on success', async () => {
    execGitCommand.mockResolvedValue('a.ts\nb.ts\n');
    expect(await getChangedFiles(ctx, 'abc123')).toEqual(['a.ts', 'b.ts']);
  });

  it('throws AncestorMissingError when execGitCommand rejects with "bad object"', async () => {
    const cause = new Error('fatal: bad object abc123');
    execGitCommand.mockRejectedValueOnce(cause);

    let err;
    try {
      await getChangedFiles(ctx, 'abc123');
    } catch (error) {
      err = error;
    }

    expect(err).toBeInstanceOf(AncestorMissingError);
    expect(err).toMatchObject({ commit: 'abc123', cause });
  });

  it('throws GitCommandError for any other execGitCommand rejection', async () => {
    const cause = new Error('fatal: git is broken');
    execGitCommand.mockRejectedValueOnce(cause);

    let err;
    try {
      await getChangedFiles(ctx, 'abc123');
    } catch (error) {
      err = error;
    }

    expect(err).toBeInstanceOf(GitCommandError);
    expect(err).toMatchObject({ cause });
  });
});

describe('listing changes with diff.relative set', () => {
  let repository: string;
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args],
      // A sync call blocks Vitest's own timeout, so a stalled git would hang the worker.
      { cwd: repository, encoding: 'utf8', timeout: 10_000 }
    ).trim();

  beforeEach(async () => {
    const actualExecGit = await vi.importActual<typeof execGit>('./execGit');
    const actualFs = await vi.importActual<typeof import('fs/promises')>('fs/promises');
    repository = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'chromatic-git-')));
    // The CLI runs from a package in the repository.
    execGitCommand.mockImplementation((deps, command, options) =>
      actualExecGit.execGitCommand(deps, command, {
        ...options,
        cwd: path.join(repository, 'packages/ui'),
      })
    );
    stat.mockImplementation(actualFs.stat);
  });

  afterEach(() => {
    execGitCommand.mockReset();
    stat.mockReset();
    rmSync(repository, { recursive: true, force: true });
  });

  // Git 2.28 added `diff.relative` along with `--no-relative`, which older git rejects.
  it('lists paths from the repository root, on every git version', async () => {
    git('init', '-q');
    mkdirSync(path.join(repository, 'packages/ui'), { recursive: true });
    writeFileSync(path.join(repository, 'package.json'), '1');
    writeFileSync(path.join(repository, 'packages/ui/Button.tsx'), '1');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    const base = git('rev-parse', 'HEAD');
    writeFileSync(path.join(repository, 'package.json'), '2');
    git('add', 'package.json');
    writeFileSync(path.join(repository, 'packages/ui/Button.tsx'), '2');
    git('config', 'diff.relative', 'true');
    // The CLI hashes the hashes of the changed files, listed without a trailing newline.
    const fileHashes = git('hash-object', 'package.json', 'packages/ui/Button.tsx');
    const expectedHash = execFileSync('git', ['hash-object', '--stdin'], {
      input: fileHashes,
      encoding: 'utf8',
      timeout: 10_000,
    }).trim();

    expect(await getChangedFiles(ctx, base)).toEqual(['package.json', 'packages/ui/Button.tsx']);
    expect(await getUncommittedHash(ctx)).toBe(expectedHash);
  });
});

describe('trackedFiles', () => {
  it('streams the whole index from the repository root', async () => {
    execGitCommandEntries.mockImplementationOnce(async function* () {
      yield* ['tailwind.config.js', 'packages/ui/src/Button.tsx'];
    });

    const results = await Array.fromAsync(trackedFiles(ctx, '/root'));

    expect(execGitCommandEntries).toHaveBeenCalledWith(
      ctx,
      ['git', 'ls-files', '--full-name', '-z'],
      { cwd: '/root' }
    );
    expect(results).toEqual(['tailwind.config.js', 'packages/ui/src/Button.tsx']);
  });
});

describe('findFilesFromRepositoryRoot', () => {
  it('finds files relative to the repository root', async () => {
    const filesFound = ['package.json', 'another/package/package.json'];

    // first call from getRepositoryRoot()
    execGitCommand.mockResolvedValueOnce(filesFound.join('\0'));

    const results = await findFilesFromRepositoryRoot(
      ctx,
      '/root',
      'package.json',
      '**/package.json'
    );

    expect(execGitCommand).toBeCalledTimes(1);
    expect(execGitCommand).toHaveBeenNthCalledWith(1, ctx, [
      'git',
      'ls-files',
      '--full-name',
      '-z',
      '/root/package.json',
      '/root/**/package.json',
    ]);
    expect(results).toEqual(filesFound);
  });
});

describe('checkoutFile', () => {
  it('shows the file at the reference when it is a regular file', async () => {
    execGitCommand.mockResolvedValueOnce('100644 blob abc123\tpackage.json');

    await checkoutFile(ctx, 'abc123', 'package.json', '/tmp/anywhere');

    expect(execGitCommand).toHaveBeenNthCalledWith(1, ctx, [
      'git',
      'ls-tree',
      '--full-tree',
      'abc123',
      '--',
      'package.json',
    ]);
    expect(execGitCommandToFile).toHaveBeenCalledWith(
      ctx,
      ['git', 'show', 'abc123:package.json'],
      '/tmp/anywhere/package.json'
    );
  });

  it('keeps the repository-relative path of the file under tmpdir', async () => {
    execGitCommand.mockResolvedValueOnce('100644 blob abc123\tpackages/ui/package.json');

    await checkoutFile(ctx, 'abc123', 'packages/ui/package.json', '/tmp/anywhere');

    expect(mkdir).toHaveBeenCalledWith('/tmp/anywhere/packages/ui', { recursive: true });
    expect(execGitCommandToFile).toHaveBeenCalledWith(
      ctx,
      ['git', 'show', 'abc123:packages/ui/package.json'],
      '/tmp/anywhere/packages/ui/package.json'
    );
  });

  it('follows committed symlinks to the linked file', async () => {
    execGitCommand.mockResolvedValueOnce('120000 blob abc123\tpackages/app/pnpm-lock.yaml');
    execGitCommand.mockResolvedValueOnce('../../shared/pnpm-lock.yaml\n');
    execGitCommand.mockResolvedValueOnce('100644 blob def456\tshared/pnpm-lock.yaml');

    await checkoutFile(ctx, 'abc123', 'packages/app/pnpm-lock.yaml', '/tmp/anywhere');

    expect(execGitCommand).toHaveBeenNthCalledWith(2, ctx, [
      'git',
      'show',
      'abc123:packages/app/pnpm-lock.yaml',
    ]);
    // The linked file's contents land at the symlink's own path, which is where callers look.
    expect(execGitCommandToFile).toHaveBeenCalledWith(
      ctx,
      ['git', 'show', 'abc123:shared/pnpm-lock.yaml'],
      '/tmp/anywhere/packages/app/pnpm-lock.yaml'
    );
  });

  it('wraps a symlink cycle in BaselineCheckoutFailedError', async () => {
    execGitCommand.mockResolvedValueOnce('120000 blob abc123\ta/one');
    execGitCommand.mockResolvedValueOnce('../b/two\n');
    execGitCommand.mockResolvedValueOnce('120000 blob def456\tb/two');
    execGitCommand.mockResolvedValueOnce('../a/one\n');

    await expect(checkoutFile(ctx, 'abc123', 'a/one', '/tmp/anywhere')).rejects.toMatchObject({
      name: 'BaselineCheckoutFailedError',
      cause: { message: 'Symbolic link cycle: abc123:a/one' },
    });
  });

  it('marks the error when the file is not at the reference, and otherwise fails as before', async () => {
    const cause = new Error("fatal: path 'packages/new/package.json' does not exist in 'abc123'");
    execGitCommand.mockResolvedValueOnce('');
    execGitCommandToFile.mockRejectedValueOnce(cause);

    await expect(
      checkoutFile(ctx, 'abc123', 'packages/new/package.json', '/tmp/anywhere')
    ).rejects.toEqual(
      Object.assign(
        new BaselineCheckoutFailedError('abc123:packages/new/package.json', { cause }),
        { fileMissing: true }
      )
    );
    expect(execGitCommandToFile).toHaveBeenCalledWith(
      ctx,
      ['git', 'show', 'abc123:packages/new/package.json'],
      '/tmp/anywhere/packages/new/package.json'
    );
  });

  it.each([
    ['the reference is missing', () => execGitCommand.mockRejectedValueOnce(new Error('bad ref'))],
    [
      'a symlink target is missing',
      () => {
        execGitCommand.mockResolvedValueOnce('120000 blob abc123\tpackages/ui/package.json');
        execGitCommand.mockResolvedValueOnce('../gone/package.json\n');
        execGitCommand.mockResolvedValueOnce('');
        execGitCommandToFile.mockRejectedValueOnce(new Error('git show failed'));
      },
    ],
  ])('does not report a missing file when %s', async (_, mockGit) => {
    mockGit();

    await expect(
      checkoutFile(ctx, 'abc123', 'packages/ui/package.json', '/tmp/anywhere')
    ).rejects.toMatchObject({ name: 'BaselineCheckoutFailedError', fileMissing: false });
  });

  it('wraps a failing `git show` in BaselineCheckoutFailedError with cause', async () => {
    const cause = new Error('git show failed');
    execGitCommand.mockResolvedValueOnce('100644 blob abc123\tpackage.json');
    execGitCommandToFile.mockRejectedValueOnce(cause);

    let err;
    try {
      await checkoutFile(ctx, 'abc123', 'package.json', '/tmp/anywhere');
    } catch (error) {
      err = error;
    }

    expect(err).toBeInstanceOf(BaselineCheckoutFailedError);
    expect(err).toMatchObject({ cause });
  });
});

describe('getRepositoryCreationDate', () => {
  it('parses the date successfully', async () => {
    execGitCommandOneLine.mockResolvedValue(`2017-05-17 10:00:35 -0700`);
    expect(await getRepositoryCreationDate(ctx)).toEqual(new Date('2017-05-17T17:00:35.000Z'));
  });
});

describe('getStorybookCreationDate', () => {
  it('passes the config dir to the git command', async () => {
    const ctxWithConfig = {
      ...ctx,
      options: { storybookConfigDir: 'special-config-dir' },
    };
    await getStorybookCreationDate(ctxWithConfig);
    expect(execGitCommandOneLine).toHaveBeenCalledWith(
      ctxWithConfig,
      expect.arrayContaining(['special-config-dir']),
      expect.anything()
    );
  });

  it('defaults the config dir to the git command', async () => {
    await getStorybookCreationDate({ ...ctx, options: {} });
    expect(execGitCommandOneLine).toHaveBeenCalledWith(
      { ...ctx, options: {} },
      expect.arrayContaining(['.storybook']),
      expect.anything()
    );
  });

  it('parses the date successfully', async () => {
    execGitCommandOneLine.mockResolvedValue(`2017-05-17 10:00:35 -0700`);
    expect(
      await getStorybookCreationDate({ ...ctx, options: { storybookConfigDir: '.storybook' } })
    ).toEqual(new Date('2017-05-17T17:00:35.000Z'));
  });
});

describe('getNumberOfComitters', () => {
  it('parses the count successfully', async () => {
    execGitCommandCountLines.mockResolvedValue(17);
    expect(await getNumberOfCommitters(ctx)).toEqual(17);
  });
});

describe('getCommittedFileCount', () => {
  it('constructs the correct command', async () => {
    await getCommittedFileCount(ctx, ['page', 'screen'], ['js', 'ts']);
    expect(execGitCommandCountLines).toHaveBeenCalledWith(
      ctx,
      [
        'git',
        'ls-files',
        '--',
        '*page*.js',
        '*page*.ts',
        '*Page*.js',
        '*Page*.ts',
        '*screen*.js',
        '*screen*.ts',
        '*Screen*.js',
        '*Screen*.ts',
      ],
      expect.anything()
    );
  });
  it('parses the count successfully', async () => {
    execGitCommandCountLines.mockResolvedValue(17);
    expect(await getCommittedFileCount(ctx, ['page', 'screen'], ['js', 'ts'])).toEqual(17);
  });
});

describe('getCloneDepth', () => {
  it('returns shallow when git reports true', async () => {
    execGitCommandOneLine.mockResolvedValue('true');
    expect(await getCloneDepth(ctx)).toBe('shallow');
  });

  it('returns full when git reports false', async () => {
    execGitCommandOneLine.mockResolvedValue('false');
    expect(await getCloneDepth(ctx)).toBe('full');
  });
});

describe('getShallowBoundaryCommits', () => {
  it('returns the boundary commits listed in the shallow file', async () => {
    execGitCommandOneLine.mockResolvedValue('/path/to/.git/shallow');
    readFile.mockResolvedValue('abc1234\ndef5678\n');
    expect(await getShallowBoundaryCommits(ctx)).toEqual(['abc1234', 'def5678']);
  });

  it('returns an empty array when the shallow file does not exist', async () => {
    execGitCommandOneLine.mockResolvedValue('/path/to/.git/shallow');
    readFile.mockRejectedValue(new Error('ENOENT'));
    expect(await getShallowBoundaryCommits(ctx)).toEqual([]);
  });

  it('returns an empty array for an empty shallow file', async () => {
    execGitCommandOneLine.mockResolvedValue('/path/to/.git/shallow');
    readFile.mockResolvedValue('');
    expect(await getShallowBoundaryCommits(ctx)).toEqual([]);
  });
});

describe('getCloneFilter', () => {
  it('returns blobless when the filter is blob:none', async () => {
    execGitCommandOneLine.mockResolvedValue('blob:none');
    expect(await getCloneFilter(ctx)).toBe('blobless');
  });

  it('returns treeless when the filter is tree:0', async () => {
    execGitCommandOneLine.mockResolvedValue('tree:0');
    expect(await getCloneFilter(ctx)).toBe('treeless');
  });

  it('returns full when no filter is configured (git config exits non-zero)', async () => {
    execGitCommandOneLine.mockRejectedValue(new Error('exit code 1'));
    expect(await getCloneFilter(ctx)).toBe('full');
  });
});

describe('getVisitedCommitDetails', () => {
  it('returns an empty array when given no commits', async () => {
    expect(await getVisitedCommitDetails(ctx, [])).toEqual([]);
    expect(execGitCommand).not.toHaveBeenCalled();
  });

  it('parses commit SHA, parent SHAs, and marks non-squash subject', async () => {
    execGitCommand.mockResolvedValue('abc123\0def456 ghi789\0Regular commit message\0');
    expect(await getVisitedCommitDetails(ctx, ['abc123'])).toEqual([
      { commit: 'abc123', parentCommits: ['def456', 'ghi789'], isProbableSquashMerge: false },
    ]);
  });

  it('sets isProbableSquashMerge true when subject contains (#N)', async () => {
    execGitCommand.mockResolvedValue('abc123\0def456\0Merge my feature (#42)\0');
    const [result] = await getVisitedCommitDetails(ctx, ['abc123']);
    expect(result.isProbableSquashMerge).toBe(true);
  });

  it('sets isProbableSquashMerge false for a regular merge commit subject', async () => {
    execGitCommand.mockResolvedValue(
      'abc123\0def456 ghi789\0Merge pull request #42 from org/branch\0'
    );
    const [result] = await getVisitedCommitDetails(ctx, ['abc123']);
    expect(result.isProbableSquashMerge).toBe(false);
  });

  it('returns an empty parentCommits array for a root commit', async () => {
    execGitCommand.mockResolvedValue('abc123\0\0Initial commit\0');
    expect(await getVisitedCommitDetails(ctx, ['abc123'])).toEqual([
      { commit: 'abc123', parentCommits: [], isProbableSquashMerge: false },
    ]);
  });

  it('parses multiple commits', async () => {
    execGitCommand.mockResolvedValue(
      'aaa111\0bbb222\0Fix bug (#10)\0\nccc333\0ddd444\0Regular commit\0'
    );
    const results = await getVisitedCommitDetails(ctx, ['aaa111', 'ccc333']);
    expect(results).toEqual([
      { commit: 'aaa111', parentCommits: ['bbb222'], isProbableSquashMerge: true },
      { commit: 'ccc333', parentCommits: ['ddd444'], isProbableSquashMerge: false },
    ]);
  });

  it('returns an empty array when git returns no output', async () => {
    execGitCommand.mockResolvedValue('');
    expect(await getVisitedCommitDetails(ctx, ['abc123'])).toEqual([]);
  });

  it('passes SHAs via stdin instead of as arguments', async () => {
    execGitCommand.mockResolvedValue('');
    const commits = Array.from({ length: 50_000 }, (_, index) =>
      index.toString(16).padStart(40, '0')
    );
    await getVisitedCommitDetails(ctx, commits);
    const [, command, options] = execGitCommand.mock.calls[0];
    expect(command).toEqual([
      'git',
      'log',
      '--no-walk=unsorted',
      '--stdin',
      '--format=%H%x00%P%x00%s%x00',
    ]);
    expect(command).not.toContain(commits[0]);
    expect(options).toEqual({ input: commits.join('\n') });
  });

  it('returns an empty array instead of throwing when git fails', async () => {
    execGitCommand.mockRejectedValue(new Error('Command failed with E2BIG'));
    expect(await getVisitedCommitDetails(ctx, ['abc123'])).toEqual([]);
  });
});
