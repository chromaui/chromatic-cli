import { execa as execaDefault } from 'execa';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as shell from '../lib/shell/shell';
import TestLogger from '../lib/testLogger';
import gitNotInitialized from '../ui/messages/errors/gitNotInitialized';
import { createExecaStreamer } from './execa.fake';
import { GitTimeout, openRepository, settingsOf } from './repository';
import { runGit, runGitCountLines, runGitEntries, runGitFirstLine } from './runner';

// What the readers can't show of the runner: how it reads git's output as it streams, and the
// timeouts that the readers either swallow, as the metadata readers do, or never set themselves.
// runner.test.ts has the rest, through the readers.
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

/**
 * Reads one entry and stops, the way a consumer that has what it needs would.
 *
 * @param entries The entries to read from.
 * @param feed Writes the output to read, once the iteration is waiting on it.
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

describe('runGitEntries', () => {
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
    // Let the reader take the first chunk alone, so only the stream's decoder can rejoin the bytes.
    await new Promise(setImmediate);
    streamer.stdout.write(bytes.subarray(4));
    streamer.stdout.end();
    streamer._resolver();

    expect(await entries).toEqual(['caf\u00E9']);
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

describe('runGitFirstLine', () => {
  it('Return an error if the command has no output', async () => {
    const streamer = createExecaStreamer();
    execa.mockReturnValue(streamer as any);

    const promise = runGitFirstLine(settings, ['git', 'some-command']);

    streamer._resolver();

    await expect(promise).rejects.toThrow(/missing git command output/);
  });
});

describe('timeouts', () => {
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

  it('overrides the repository timeout when a command sets its own', async () => {
    const runCommand = vi
      .spyOn(shell, 'runCommand')
      .mockReturnValue(Promise.resolve({ stdout: Buffer.from('output') }) as any);

    await runGit(settings, ['git', 'some-command'], { timeout: 60_000 });

    expect(runCommand).toHaveBeenCalledWith(
      ['git', 'some-command'],
      expect.objectContaining({ timeout: 60_000 })
    );
  });
});
