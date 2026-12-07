import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

const traceMain = vi.hoisted(() => vi.fn());
vi.mock('./trace', () => ({ main: traceMain }));
const mainMain = vi.hoisted(() => vi.fn());
vi.mock('./main', () => ({ main: mainMain }));
const doctorMain = vi.hoisted(() => vi.fn());
vi.mock('./doctor', () => ({ main: doctorMain }));
const initMain = vi.hoisted(() => vi.fn());
vi.mock('./setup/init', () => ({ main: initMain }));

const originalArgv = process.argv;

afterEach(() => {
  process.argv = originalArgv;
  process.exitCode = undefined;
  vi.restoreAllMocks();
  vi.resetModules();
});

async function runSubcommand(rejection: unknown, exitCode = 1) {
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  traceMain.mockRejectedValue(rejection);
  process.argv = ['node', 'chromatic', 'trace'];
  await import('./register');
  await vi.waitFor(() => expect(process.exitCode).toBe(exitCode));
  return consoleError.mock.calls.flat().map(String).join('\n');
}

describe('register', () => {
  it('exits 1 with only the message when a subcommand throws', async () => {
    // execa errors carry the child's exit code; only a SubcommandFailure picks the exit code.
    const error = Object.assign(new Error('Unable to trace package manifest file'), {
      envPairs: ['CHROMATIC_PROJECT_TOKEN=chpt_secret'],
      exitCode: 42,
    });
    const output = await runSubcommand(error);
    expect(output).toBe('Error: Unable to trace package manifest file');
  });

  it('does not serialize a non-Error rejection', async () => {
    const output = await runSubcommand({ envPairs: ['CHROMATIC_PROJECT_TOKEN=chpt_secret'] });
    expect(output).not.toContain('chpt_secret');
  });

  it('exits with the code a SubcommandFailure carries', async () => {
    // Import after `resetModules`, so it's the same class register.js checks against.
    const { SubcommandFailure } = await import('./subcommandFailure');
    const output = await runSubcommand(
      new SubcommandFailure('No package.json found', { exitCode: 253 }),
      253
    );
    expect(output).toBe('Error: No package.json found');
  });

  it.each([
    [['--only-changed', '-h'], ['--help'], mainMain],
    [['--help', '--dry-run'], ['--help'], mainMain],
    [['main', '-h'], ['--help'], mainMain],
    [['trace', '--mode', 'compact', '--help'], ['--help'], traceMain],
    [['trace', '-h'], ['--help'], traceMain],
    [['--dry-run', '--', '-h'], ['--dry-run', '--', '-h'], mainMain],
  ])('turns %j into %j for the command', async (args, expected, command) => {
    command.mockResolvedValue(undefined);
    process.argv = ['node', 'chromatic', ...args];
    await import('./register');
    await vi.waitFor(() => expect(command).toHaveBeenCalledWith(expected));
  });

  // init and doctor take the token from the .env of the project they set up or check, which
  // --project or a monorepo pick can put in another folder, but keep this folder's other settings.
  // dotenv's own settings in .env don't apply to its load, so init and doctor don't keep them.
  // dotenv's override setting from the shell still applies to init's and doctor's other settings.
  it.each([
    ['init', initMain],
    ['doctor', doctorMain],
  ])('%s lets .env win over the shell with DOTENV_CONFIG_OVERRIDE', async (name, command) => {
    const directory = mkdtempSync(path.join(tmpdir(), 'register-test-'));
    writeFileSync(path.join(directory, '.env'), 'CHROMATIC_INDEX_URL=http://index.test\n');
    vi.stubEnv('CHROMATIC_INDEX_URL', 'http://shell.test');
    vi.stubEnv('DOTENV_CONFIG_OVERRIDE', 'true');
    vi.spyOn(process, 'cwd').mockReturnValue(directory);
    let seen: string | undefined;
    command.mockImplementation(async () => {
      seen = process.env.CHROMATIC_INDEX_URL;
    });
    process.argv = ['node', 'chromatic', name];
    try {
      await import('./register');
      await vi.waitFor(() => expect(command).toHaveBeenCalled());
      expect(seen).toBe('http://index.test');
    } finally {
      vi.unstubAllEnvs();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it.each([
    ['init', undefined, undefined, initMain],
    ['doctor', undefined, undefined, doctorMain],
    ['trace', 'chpt_dotenv', 'true', traceMain],
    ['main', 'chpt_dotenv', 'true', mainMain],
  ])('%s loads .env where it runs, with the token %s', async (name, token, override, command) => {
    const directory = mkdtempSync(path.join(tmpdir(), 'register-test-'));
    writeFileSync(
      path.join(directory, '.env'),
      'CHROMATIC_INDEX_URL=http://index.test\nCHROMATIC_PROJECT_TOKEN=chpt_dotenv\nDOTENV_CONFIG_OVERRIDE=true\n'
    );
    vi.stubEnv('CHROMATIC_INDEX_URL', undefined);
    vi.stubEnv('CHROMATIC_PROJECT_TOKEN', undefined);
    vi.stubEnv('DOTENV_CONFIG_OVERRIDE', undefined);
    vi.spyOn(process, 'cwd').mockReturnValue(directory);
    // Node caches dotenv/config after the first test imports it, so load it again for each one.
    vi.doMock('dotenv/config', async () => {
      const { default: dotenv } = await import('dotenv');
      dotenv.config({ quiet: true });
      return {};
    });
    let seen: Record<string, string | undefined> = {};
    command.mockImplementation(async () => {
      const { CHROMATIC_INDEX_URL, CHROMATIC_PROJECT_TOKEN, DOTENV_CONFIG_OVERRIDE } = process.env;
      seen = { CHROMATIC_INDEX_URL, CHROMATIC_PROJECT_TOKEN, DOTENV_CONFIG_OVERRIDE };
    });
    process.argv = ['node', 'chromatic', name];
    try {
      await import('./register');
      await vi.waitFor(() => expect(command).toHaveBeenCalled());
      expect(seen).toEqual({
        CHROMATIC_INDEX_URL: 'http://index.test',
        CHROMATIC_PROJECT_TOKEN: token,
        DOTENV_CONFIG_OVERRIDE: override,
      });
    } finally {
      vi.unstubAllEnvs();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
