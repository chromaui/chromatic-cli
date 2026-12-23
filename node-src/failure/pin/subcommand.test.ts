/**
 * Pins how `bin-src/register.js` ends a command it rejects before it runs, and a subcommand that
 * fails: `Error: ` and the message, exit 254 for an argument, the failure's own code, or 1. No
 * subcommand loads Sentry.
 */
import './environment';

import { mkdtempSync, realpathSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { stripVTControlCharacters } from 'util';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/node', (importOriginal) =>
  import('./sentry').then((pin) => pin.recordingSentry(importOriginal))
);

/**
 * Runs `chromatic` with these arguments in an empty folder, as `register.js` does when it loads.
 *
 * @param argv The arguments after `chromatic`.
 *
 * @returns The exit code, what it printed to stderr, and whether Sentry started.
 */
async function chromatic(...argv: string[]) {
  const directory = realpathSync(mkdtempSync(path.join(tmpdir(), 'failure-pin-')));
  const errors: string[] = [];
  const error = vi.spyOn(console, 'error').mockImplementation((...messages) => {
    errors.push(stripVTControlCharacters(messages.join(' ')));
  });
  // init and doctor draw their steps on stdout.
  const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  const { argv: originalArgv } = process;
  const previous = process.cwd();
  process.chdir(directory);
  process.argv = ['node', 'chromatic', ...argv];
  process.exitCode = undefined;
  try {
    vi.resetModules();
    await import('../../../bin-src/register');
    await vi.waitFor(() => expect(process.exitCode).toBeDefined(), { timeout: 10_000 });
    const { sentryStarted } = await import('./sentry');
    return { exitCode: process.exitCode, errors, sentryStarted: sentryStarted() };
  } finally {
    process.exitCode = undefined;
    process.argv = originalArgv;
    process.chdir(previous);
    error.mockRestore();
    write.mockRestore();
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('bin-src/register.js', () => {
  it.each<[string, string[], number, RegExp]>([
    ['an unknown command is an ArgumentError', ['foo'], 254, /^Error: unknown command: /],
    [
      "a subcommand's unknown flag is an ArgumentError",
      ['trim-stats-file', '--bogus'],
      254,
      /^Error: unknown option '--bogus'$/,
    ],
    [
      "any other subcommand error exits 1, such as a stats file that isn't there",
      ['trim-stats-file', 'missing.json'],
      1,
      /^Error: .*missing\.json/,
    ],
    [
      'a SubcommandFailure exits with its own code, such as init outside a repository',
      ['init', '--yes'],
      1,
      /^Error: Not a git repository$/,
    ],
    [
      'a SubcommandFailure exits with its own code, such as doctor with nothing to check',
      ['doctor', '--yes'],
      2,
      /^Error: /,
    ],
  ])('%s', async (_, argv, exitCode, printed) => {
    const outcome = await chromatic(...argv);
    expect(outcome).toEqual({
      exitCode,
      errors: [expect.stringMatching(printed)],
      sentryStarted: false,
    });
  });
});
