import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PassThrough, Transform } from 'node:stream';

import { execa as execaDefault } from 'execa';
import tmp from 'tmp-promise';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as shell from '../lib/shell/shell';
import TestLogger from '../lib/testLogger';
import gitNoCommits from '../ui/messages/errors/gitNoCommits';
import gitNotInitialized from '../ui/messages/errors/gitNotInitialized';
import gitNotInstalled from '../ui/messages/errors/gitNotInstalled';
import { GitTimeout, openRepository, settingsOf } from './repository';
import { runGit, runGitCountLines, runGitEntries, runGitFirstLine, runGitToFile } from './runner';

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
    ).rejects.toThrow(gitNotInitialized({ command }));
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
    ).rejects.toThrow(gitNotInstalled({ command: 'git --version' }));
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

    await expect(runGit(settings, ['git', 'some-command'])).rejects.toThrow(
      gitNoCommits({ command: 'git some-command' })
    );
  });

  it('rethrows arbitrary errors', async () => {
    execa.mockRejectedValue(new Error('something random'));
    await expect(runGit(settings, ['git', 'some-command'])).rejects.toThrow('something random');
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
    ).rejects.toThrow(`Git command timed out after 20ms: git ls-files -- 'a b'${hint}`);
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

describe('runGitEntries', () => {
  it('yields each NUL-terminated entry, however the output is chunked', async () => {
    const streamer = createExecaStreamer();
    execa.mockReturnValue(streamer as any);

    const entries = Array.fromAsync(runGitEntries(settings, ['git', 'some-command']));

    streamer.stdout.write('first\0sec');
    streamer.stdout.write('ond\0third\0');
    streamer.stdout.end();
    streamer._resolver();

    expect(await entries).toEqual(['first', 'second', 'third']);
  });

  it('yields a final entry that has no terminator', async () => {
    const streamer = createExecaStreamer();
    execa.mockReturnValue(streamer as any);

    const entries = Array.fromAsync(runGitEntries(settings, ['git', 'some-command']));

    streamer.stdout.write('first\0last');
    streamer.stdout.end();
    streamer._resolver();

    expect(await entries).toEqual(['first', 'last']);
  });

  it('keeps a multi-byte character whole across a chunk boundary', async () => {
    const streamer = createExecaStreamer();
    execa.mockReturnValue(streamer as any);

    const entries = Array.fromAsync(runGitEntries(settings, ['git', 'some-command']));

    const bytes = Buffer.from('caf\u00E9\0');
    streamer.stdout.write(bytes.subarray(0, 4));
    streamer.stdout.write(bytes.subarray(4));
    streamer.stdout.end();
    streamer._resolver();

    expect(await entries).toEqual(['caf\u00E9']);
  });

  it('yields nothing for empty output', async () => {
    const streamer = createExecaStreamer();
    execa.mockReturnValue(streamer as any);

    const entries = Array.fromAsync(runGitEntries(settings, ['git', 'some-command']));

    streamer.stdout.end();
    streamer._resolver();

    expect(await entries).toEqual([]);
  });

  it('translates a failed command like the buffered variant does', async () => {
    const streamer = createExecaStreamer();
    execa.mockReturnValue(streamer as any);

    const entries = Array.fromAsync(runGitEntries(settings, ['git', 'some-command']));

    streamer.stdout.end();
    streamer._rejecter(new Error('fatal: not a git repository'));

    await expect(entries).rejects.toThrow(gitNotInitialized({ command: 'git some-command' }));
  });

  it('kills the process when the consumer stops early', async () => {
    const runCommand = vi.spyOn(shell, 'runCommand');
    const streamer = createExecaStreamer();
    execa.mockReturnValue(streamer as any);

    const first = firstEntryOf(runGitEntries(settings, ['git', 'some-command']));
    // runCommand replaces kill with a tree kill, so the spy goes on what it returned.
    const kill = vi.fn();
    runCommand.mock.results[0].value.kill = kill;
    streamer.stdout.write('first\0second\0');

    expect(await first).toBe('first');
    expect(kill).toHaveBeenCalled();
  });

  it('handles the exit of a process the consumer stopped early, so it is never an unhandled rejection', async () => {
    // No spy on runCommand here: a spy tracks the settled state of what it returns, which would
    // handle the rejection itself and hide the gap this test is for.
    const streamer = createExecaStreamer();
    execa.mockReturnValue(streamer as any);
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);

    try {
      await firstEntryOf(runGitEntries(settings, ['git', 'some-command']), () =>
        streamer.stdout.write('first\0second\0')
      );
      streamer._rejecter(new Error('killed'));
      await new Promise((resolve) => setImmediate(resolve));

      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('reads stdout alone, unbuffered, with the git timeout', async () => {
    const runCommand = vi.spyOn(shell, 'runCommand');
    const streamer = createExecaStreamer();
    execa.mockReturnValue(streamer as any);

    const entries = Array.fromAsync(runGitEntries(settings, ['git', 'some-command']));
    streamer.stdout.end();
    streamer._resolver();
    await entries;

    expect(runCommand).toHaveBeenCalledWith(
      ['git', 'some-command'],
      expect.objectContaining({ timeout: 20_000, buffer: false, all: false })
    );
  });
});

/**
 * Reads one entry and stops, the way a consumer that has what it needs would.
 *
 * @param entries The entries to read from.
 * @param feed Writes the output to read, once the iteration is waiting on it.
 *
 * @returns The first entry.
 */
async function firstEntryOf(entries: AsyncIterable<string>, feed?: () => void) {
  const first = (async () => {
    for await (const entry of entries) {
      return entry;
    }
  })();
  feed?.();
  return first;
}

function createExecaStreamer() {
  let resolver;
  let rejecter;
  const promiseLike = new Promise((aResolver, aRejecter) => {
    resolver = aResolver;
    rejecter = aRejecter;
  }) as Promise<unknown> & {
    stdout: Transform;
    _resolver: () => void;
    _rejecter: (err: Error) => void;
  };
  promiseLike.stdout = new PassThrough();
  promiseLike._resolver = resolver;
  promiseLike._rejecter = rejecter;
  return promiseLike;
}

describe('runGitFirstLine', () => {
  it('returns the first line if the command works', async () => {
    const streamer = createExecaStreamer();
    execa.mockReturnValue(streamer as any);

    const promise = runGitFirstLine(settings, ['git', 'some-command']);

    streamer.stdout.write('First line\n');
    streamer.stdout.write('Second line\n');

    expect(await promise).toEqual('First line');
  });

  it('returns the output if the command only has one line', async () => {
    const streamer = createExecaStreamer();
    execa.mockReturnValue(streamer as any);

    const promise = runGitFirstLine(settings, ['git', 'some-command']);

    streamer.stdout.write('First line\n');
    streamer.stdout.end();

    expect(await promise).toEqual('First line');
  });

  it('Return an error if the command has no output', async () => {
    const streamer = createExecaStreamer();
    execa.mockReturnValue(streamer as any);

    const promise = runGitFirstLine(settings, ['git', 'some-command']);

    streamer._resolver();

    await expect(promise).rejects.toThrow(/missing git command output/);
  });

  it('rethrows arbitrary errors', async () => {
    const streamer = createExecaStreamer();
    execa.mockReturnValue(streamer as any);

    const promise = runGitFirstLine(settings, ['git', 'some-command']);

    streamer._rejecter(new Error('some error'));

    await expect(promise).rejects.toThrow(/some error/);
  });
});

describe('runGitCountLines', () => {
  it('counts lines, many', async () => {
    const streamer = createExecaStreamer();
    execa.mockReturnValue(streamer as any);

    const promise = runGitCountLines(settings, ['git', 'some-command']);

    streamer.stdout.write('First line\n');
    streamer.stdout.write('Second line\n');
    streamer._resolver();

    expect(await promise).toEqual(2);
  });

  it('counts lines, one', async () => {
    const streamer = createExecaStreamer();
    execa.mockReturnValue(streamer as any);

    const promise = runGitCountLines(settings, ['git', 'some-command']);

    streamer.stdout.write('First line\n');
    streamer._resolver();

    expect(await promise).toEqual(1);
  });

  it('counts lines, none', async () => {
    const streamer = createExecaStreamer();
    execa.mockReturnValue(streamer as any);

    const promise = runGitCountLines(settings, ['git', 'some-command']);

    streamer._resolver();

    expect(await promise).toEqual(0);
  });
});
