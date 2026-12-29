// How the runner behind every reader turns git's output and failures into results and GitErrors,
// seen through the readers that run it. runner.streams.test.ts has what the readers can't show.
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { execa as execaDefault } from 'execa';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import TestLogger from '../lib/testLogger';
import gitNoCommits from '../ui/messages/errors/gitNoCommits';
import gitNotInitialized from '../ui/messages/errors/gitNotInitialized';
import gitNotInstalled from '../ui/messages/errors/gitNotInstalled';
import {
  assertRepository,
  copyFileAt,
  getCommit,
  getNumberOfCommitters,
  getRepositoryCreationDate,
  getRepositoryRoot,
  getVersion,
  GitTimeout,
  openRepository,
  readFileAt,
  type Reference,
} from '.';
import { createExecaStreamer } from './execa.fake';
import { fakeGit } from './gitBinary.fake';
import { createDirectory, createRepository } from './pin/repository';

const open = (cwd?: string) =>
  openRepository({ log: new TestLogger(), timeout: GitTimeout.default(), cwd });

const execa = vi.mocked(execaDefault);

// Real execa unless a test answers for it, because execa always returns stdout and stderr.
vi.mock('execa', async (importOriginal) => {
  const actual = await importOriginal<typeof import('execa')>();
  return { ...actual, execa: vi.fn(actual.execa) };
});

const { execa: realExeca } = await vi.importActual<{ execa: typeof execa }>('execa');

beforeEach(() => {
  execa.mockImplementation(realExeca);
});

describe('a command that succeeds', () => {
  it.each([
    ['with warnings on stderr', { stderr: Buffer.from('warning: some warning') }],
    ['without stderr', {}],
  ])('returns its stdout alone, %s', async (_, output) => {
    execa.mockResolvedValueOnce({ stdout: Buffer.from('git version 2.40.0'), ...output } as any);

    expect(await getVersion(open())).toBe('2.40.0');
  });

  it('fails without any stdout', async () => {
    execa.mockResolvedValueOnce({ stdout: undefined } as any);

    await expect(getVersion(open())).rejects.toThrow(
      "Unexpected missing git command output for command: 'git --version'"
    );
  });

  it('streams stdout into a file without buffering it', async () => {
    const repository = createRepository();
    repository.commit('first', { 'package.json': '{ "name": "app" }\n' });
    // A buffered stdout would fail on a limit this small.
    execa.mockImplementation(((file, commandArguments, options) =>
      realExeca(file, commandArguments, {
        ...options,
        ...(commandArguments?.[0] === 'show' && { maxBuffer: 1 }),
      })) as typeof execa);
    const directory = createDirectory();

    await copyFileAt(open(repository.root), 'HEAD', 'package.json', directory);

    expect(readFileSync(path.join(directory, 'package.json'), 'utf8')).toBe('{ "name": "app" }\n');
  });
});

describe('a command that fails', () => {
  it('reports git as not installed when it is not on PATH, naming the command as typed', async () => {
    vi.stubEnv('PATH', '');
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });

    await expect(
      readFileAt(open(createDirectory()), 'HEAD' as Reference, "it's a file")
    ).rejects.toMatchObject({
      kind: 'not-installed',
      command: ['git', 'show', "HEAD:it's a file"],
      message: gitNotInstalled({ command: `git show 'HEAD:it'\\''s a file'` }),
    });
  });

  it('keeps a file it could not write to as a failure of its own, not a missing git', async () => {
    const repository = createRepository();
    repository.commit('first', { 'package.json': '{}\n' });
    // Opening the output file fails as git starts, with ENOENT as a missing git does.
    const missing = path.join(createDirectory(), 'missing', 'package.json');
    execa.mockImplementation(((file, commandArguments, options) =>
      realExeca(file, commandArguments, {
        ...options,
        ...(commandArguments?.[0] === 'show' && { stdout: { file: missing } }),
      })) as typeof execa);

    await expect(
      copyFileAt(open(repository.root), 'HEAD', 'package.json', createDirectory())
    ).rejects.toMatchObject({
      cause: {
        kind: 'failed',
        message: expect.stringContaining(`ENOENT: no such file or directory, open '${missing}'`),
      },
    });
  });

  it('reports the error git writes to stderr outside a repository, with its exit code', async () => {
    const directory = createDirectory();
    vi.stubEnv('GIT_CEILING_DIRECTORIES', path.dirname(directory));
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });

    await expect(getRepositoryRoot(open(directory))).rejects.toMatchObject({
      name: 'GitError',
      kind: 'not-a-repository',
      command: ['git', 'rev-parse', '--show-toplevel'],
      exitCode: 128,
      message: gitNotInitialized({ command: 'git rev-parse --show-toplevel' }),
    });
  });

  it('recognizes the not-a-repository error of git before 2.17, which capitalizes it', async () => {
    fakeGit({
      'rev-parse --git-dir': {
        exitCode: 128,
        stderr: 'fatal: Not a git repository (or any of the parent directories): .git\n',
      },
    });

    await expect(assertRepository(open(createDirectory()))).rejects.toMatchObject({
      kind: 'not-a-repository',
    });
  });

  it("stops a command at its own timeout when it sets one below the repository's", async () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    // A git that never answers.
    execa.mockImplementation(() => createExecaStreamer() as any);
    const repository = openRepository({
      log: new TestLogger(),
      timeout: GitTimeout.fromOptions({ gitTimeout: 60_000 }),
    });

    let settled = false;
    const created = getRepositoryCreationDate(repository).finally(() => {
      settled = true;
    });
    // Metadata reads give up after 5 seconds, however long the build lets git run.
    await vi.advanceTimersByTimeAsync(5000);

    expect(settled).toBe(true);
    expect(await created).toBeUndefined();
  });

  it('names a repository with no commits yet', async () => {
    const repository = createRepository();

    await expect(getCommit(open(repository.root))).rejects.toMatchObject({
      kind: 'no-commits',
      message: gitNoCommits({
        command: "git --no-pager log -n 1 '--format=%H ## %ct ## %ae ## %an'",
      }),
    });
  });

  it('keeps the exit code and stderr of any other failure', async () => {
    fakeGit({ '--version': { exitCode: 128, stderr: 'fatal: something random\n' } });

    await expect(getVersion(open(createDirectory()))).rejects.toMatchObject({
      kind: 'failed',
      command: ['git', '--version'],
      message: expect.stringMatching(/^Command failed with exit code 128/),
      exitCode: 128,
      stderr: 'fatal: something random',
      // The Sentry rule reads the cause chain for the command that failed.
      cause: expect.objectContaining({ exitCode: 128 }),
    });
  });

  it('counts nothing when git fails partway through its output', async () => {
    fakeGit({
      'shortlog -sn --all --since=6 months ago': { stdout: '3\tAda\n1\tGrace\n', exitCode: 1 },
    });

    expect(await getNumberOfCommitters(open(createDirectory()))).toBeUndefined();
  });
});
