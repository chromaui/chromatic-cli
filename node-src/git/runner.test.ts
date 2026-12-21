import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { execa as execaDefault } from 'execa';
import tmp from 'tmp-promise';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as shell from '../lib/shell/shell';
import TestLogger from '../lib/testLogger';
import gitNoCommits from '../ui/messages/errors/gitNoCommits';
import gitNotInitialized from '../ui/messages/errors/gitNotInitialized';
import gitNotInstalled from '../ui/messages/errors/gitNotInstalled';
import { createExecaStreamer } from './execa.fake';
import { GitTimeout, openRepository, settingsOf } from './repository';
import { runGit, runGitCountLines, runGitFirstLine, runGitToFile } from './runner';

// The settings every function of the module runs git with, from a repository opened as the build opens one.
const settings = settingsOf(
  openRepository({ log: new TestLogger(), timeout: GitTimeout.default() })
);
const execa = vi.mocked(execaDefault);

vi.mock('execa', async (importOriginal) => {
  const actual = await importOriginal<typeof import('execa')>();
  return {
    ...actual,
    execa: vi.fn(() => Promise.resolve()),
  };
});

beforeEach(() => {
  vi.restoreAllMocks();
});
describe('runGit', () => {
  it('returns stdout without the warnings git writes to stderr', async () => {
    execa.mockResolvedValue({
      stdout: Buffer.from('some output'),
      stderr: Buffer.from('warning: some warning'),
      all: Buffer.from('warning: some warning\nsome output'),
    } as any);

    expect(await runGit(settings, ['git', 'some-command'])).toEqual('some output');
  });

  it('errors if there is no output', async () => {
    execa.mockResolvedValue({
      stdout: undefined,
    } as any);

    await expect(runGit(settings, ['git', 'some-command'])).rejects.toThrow(
      /Unexpected missing git/
    );
  });

  it('reports the error git writes to stderr when a command fails', async () => {
    const { execa: realExeca } = await vi.importActual<{ execa: typeof execa }>('execa');
    execa.mockImplementationOnce(realExeca);
    const { path: directory } = await tmp.dir({ unsafeCleanup: true });
    const command = 'git rev-parse --show-toplevel';

    await expect(
      runGit(settings, ['git', 'rev-parse', '--show-toplevel'], {
        cwd: directory,
        env: { LANG: 'C', LC_ALL: 'C', GIT_CEILING_DIRECTORIES: path.dirname(directory) },
      })
    ).rejects.toMatchObject({
      name: 'GitError',
      kind: 'not-a-repository',
      command: ['git', 'rev-parse', '--show-toplevel'],
      exitCode: 128,
      message: gitNotInitialized({ command }),
    });
  });

  it('shows an argv command with its argument boundaries in errors', async () => {
    execa.mockRejectedValue(
      Object.assign(new Error('spawn failed'), {
        code: 'ENOENT',
        cause: { syscall: 'spawn git' },
      })
    );

    await expect(
      runGit(settings, ['git', 'log', '--format=%H ## %an', "it's-a-branch"])
    ).rejects.toThrow(
      gitNotInstalled({ command: `git log '--format=%H ## %an' 'it'\\''s-a-branch'` })
    );
  });

  it('reports git as not installed when it is not on PATH', async () => {
    const { execa: realExeca } = await vi.importActual<{ execa: typeof execa }>('execa');
    execa.mockImplementationOnce(realExeca);

    await expect(
      runGit(settings, ['git', '--version'], { env: { LANG: 'C', LC_ALL: 'C', PATH: '' } })
    ).rejects.toMatchObject({
      kind: 'not-installed',
      command: ['git', '--version'],
      message: gitNotInstalled({ command: 'git --version' }),
    });
  });

  it('recognizes the not-a-repository error of git before 2.17, which capitalizes it', async () => {
    execa.mockRejectedValue(
      new Error('fatal: Not a git repository (or any of the parent directories): .git')
    );

    await expect(runGit(settings, ['git', 'some-command'])).rejects.toThrow(
      gitNotInitialized({ command: 'git some-command' })
    );
  });

  it('handles no commits yet', async () => {
    execa.mockRejectedValue(new Error('does not have any commits yet'));

    await expect(runGit(settings, ['git', 'some-command'])).rejects.toMatchObject({
      kind: 'no-commits',
      message: gitNoCommits({ command: 'git some-command' }),
    });
  });

  it('keeps the message and exit code of any other failure', async () => {
    const failure = Object.assign(new Error('something random'), {
      exitCode: 128,
      stderr: 'fatal: something random',
    });
    execa.mockRejectedValue(failure);

    await expect(runGit(settings, ['git', 'some-command'])).rejects.toMatchObject({
      kind: 'failed',
      command: ['git', 'some-command'],
      message: 'something random',
      exitCode: 128,
      stderr: 'fatal: something random',
      cause: failure,
    });
  });

  it.each([
    ['runGit', runGit],
    ['runGitFirstLine', runGitFirstLine],
    ['runGitCountLines', runGitCountLines],
  ])('%s names the command that timed out and how to give git more time', async (_, run) => {
    execa.mockImplementation(() => createExecaStreamer() as any);
    const hint =
      '\nTo give git more time, set `gitTimeout` (in seconds) in your Chromatic config file.';

    await expect(
      run({ ...settings, timeout: 20 }, ['git', 'ls-files', '--', 'a b'])
    ).rejects.toMatchObject({
      kind: 'timeout',
      command: ['git', 'ls-files', '--', 'a b'],
      message: `Git command timed out after 20ms: git ls-files -- 'a b'${hint}`,
    });
    await expect(run(settings, ['git', 'log'], { timeout: 30 })).rejects.toThrow(
      `Git command timed out after 30ms: git log${hint}`
    );
  });

  it('runs git with the repository timeout, 20 seconds by default', async () => {
    const runCommand = vi
      .spyOn(shell, 'runCommand')
      .mockReturnValue(Promise.resolve({ stdout: Buffer.from('output') }) as any);

    await runGit(settings, ['git', 'some-command']);

    expect(runCommand).toHaveBeenCalledWith(
      ['git', 'some-command'],
      expect.objectContaining({ timeout: 20_000 })
    );
  });

  it('overrides the repository timeout when a command sets its own', async () => {
    const runCommand = vi
      .spyOn(shell, 'runCommand')
      .mockReturnValue(Promise.resolve({ stdout: Buffer.from('output') }) as any);

    await runGit(settings, ['git', 'some-command'], { timeout: 60_000 });

    expect(runCommand).toHaveBeenCalledWith(
      ['git', 'some-command'],
      expect.objectContaining({ timeout: 60_000 })
    );
    expect(runCommand).not.toHaveBeenCalledWith(
      ['git', 'some-command'],
      expect.objectContaining({ timeout: 20_000 })
    );
  });
});
describe('runGitToFile', () => {
  it('streams stdout into the file without buffering it', async () => {
    const { execa: realExeca } = await vi.importActual<{ execa: typeof execa }>('execa');
    // A buffered stdout would fail on a limit this small.
    execa.mockImplementationOnce(((file, commandArguments, options) =>
      realExeca(file, commandArguments, { ...options, maxBuffer: 1 })) as typeof execa);
    const { path: directory } = await tmp.dir({ unsafeCleanup: true });
    const filePath = path.join(directory, 'version.txt');

    await runGitToFile(settings, ['git', '--version'], filePath);

    expect(readFileSync(filePath, 'utf8')).toBe(
      execFileSync('git', ['--version'], { encoding: 'utf8' })
    );
  });

  it('keeps the error for an output file it cannot open', async () => {
    const { execa: realExeca } = await vi.importActual<{ execa: typeof execa }>('execa');
    execa.mockImplementationOnce(realExeca);
    const { path: directory } = await tmp.dir({ unsafeCleanup: true });
    const filePath = path.join(directory, 'missing', 'version.txt');

    await expect(runGitToFile(settings, ['git', '--version'], filePath)).rejects.toThrow(
      `ENOENT: no such file or directory, open '${filePath}'`
    );
  });
});
