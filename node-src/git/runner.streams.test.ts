import { execa as execaDefault } from 'execa';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as shell from '../lib/shell/shell';
import TestLogger from '../lib/testLogger';
import gitNotInitialized from '../ui/messages/errors/gitNotInitialized';
import { createExecaStreamer } from './execa.fake';
import { GitTimeout, openRepository, settingsOf } from './repository';
import { runGitCountLines, runGitEntries, runGitFirstLine } from './runner';

// The runners that read git's output as it streams. runner.test.ts has the buffered ones.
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
    // Let the reader take the first chunk alone, so only the stream's decoder can rejoin the bytes.
    await new Promise(setImmediate);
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
