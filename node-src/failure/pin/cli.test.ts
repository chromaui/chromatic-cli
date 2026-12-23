/**
 * Pins how the `chromatic` command ends when `run()` resolves or rejects: `bin-src/main.ts` sets
 * the exit code, reports to Sentry through the real `beforeSend`, and prints the error. Also pins
 * `run()` in a folder without a package.json, which calls `process.exit(253)`.
 */
import './environment';
import '../../errorMonitoring';

import { stripVTControlCharacters } from 'util';
import { describe, expect, it, vi } from 'vitest';

import { runCli } from './entries';
import { runBuild, throwing } from './run';

vi.mock('@sentry/node', (importOriginal) =>
  import('./sentry').then((pin) => pin.recordingSentry(importOriginal))
);
vi.mock('node-fetch', (importOriginal) =>
  import('./run').then((pin) => pin.fakeIndex(importOriginal))
);
vi.mock('../../renderer/steps', (importOriginal) =>
  import('./run').then((pin) => pin.rowSteps(importOriginal))
);
vi.mock('../../index', (importOriginal) =>
  import('./entries').then((pin) => pin.spiedRun(importOriginal))
);
vi.mock('../../lib/checkForUpdates', () => ({ default: vi.fn() }));
vi.mock('../../lib/installedPackages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/installedPackages')>()),
  allowPnpRuntime: vi.fn(),
}));

const TOKEN = ['--project-token', 'chpt_pin'];

describe('bin-src/main.ts', () => {
  it('exits with the code run() resolves with, such as a failed build', async () => {
    const outcome = await runCli(TOKEN, { steps: [throwing(() => new Error('Something broke'))] });
    expect(outcome).toEqual({
      thrown: 'Error: Something broke',
      exitCode: 255,
      sentry: ['Error'],
      print: 'box',
    });
  });

  it('an unknown flag is an ArgumentError from parseArguments: exit 254, Error: prefix, no event', async () => {
    const outcome = await runCli(['--no-such-flag'], { steps: [] });
    expect(outcome).toEqual({ exitCode: 254, sentry: [], print: 'error-prefixed' });
  });

  it('a package.json that is not JSON rejects run() as a user error: exit 255, message, no event', async () => {
    const outcome = await runCli(TOKEN, { steps: [], packageJson: '{ not json' });
    expect(outcome).toEqual({ exitCode: 255, sentry: [], print: 'message' });
  });
});

describe('bin-src/main.ts, when run() rejects with an error nobody named', () => {
  it('exits 255, prints the message, and reports it', async () => {
    // No input makes today's run() reject this way, so this stands in for a future bug.
    const { run } = await import('../../index');
    vi.mocked(run).mockRejectedValueOnce(new Error('Something broke'));
    const outcome = await runCli(TOKEN, { steps: [] });
    expect(outcome).toEqual({ exitCode: 255, sentry: ['Error'], print: 'message' });
  });
});

describe('run() without a package.json', () => {
  it('prints why and calls process.exit(253) before anything reports', async () => {
    const exited = new Error('process.exit');
    let printed = '';
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
      // The run's console is still captured when it exits.
      printed = vi.mocked(console.error).mock.calls.flat().join('\n');
      throw exited;
    });
    try {
      const rejected = await runBuild({ steps: [], packageJson: false }).catch((error) => error);
      expect(rejected).toBe(exited);
      expect(exit).toHaveBeenCalledWith(253);
      expect(stripVTControlCharacters(printed)).toContain('No package.json found');
      const { sentEvents } = await import('./sentry');
      expect(await sentEvents()).toEqual([]);
    } finally {
      exit.mockRestore();
    }
  });
});
