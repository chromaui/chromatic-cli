import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import * as fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';

const traceMain = vi.hoisted(() => vi.fn());
vi.mock('./trace', () => ({ main: traceMain }));
const mainMain = vi.hoisted(() => vi.fn());
vi.mock('./main', () => ({ main: mainMain }));
const doctorMain = vi.hoisted(() => vi.fn());
vi.mock('./doctor', () => ({ main: doctorMain }));
const initMain = vi.hoisted(() => vi.fn());
vi.mock('./setup/init', () => ({ main: initMain }));
const turbosnapManifestMain = vi.hoisted(() => vi.fn());
vi.mock('./turbosnapManifest', () => ({ main: turbosnapManifestMain }));

const originalArgv = process.argv;
const stdoutErrorListeners = process.stdout.listeners('error');

// What each test, and each run of a property, leaves behind.
function reset() {
  process.argv = originalArgv;
  for (const listener of process.stdout.listeners('error')) {
    if (!stdoutErrorListeners.includes(listener)) {
      process.stdout.off('error', listener as (err: Error) => void);
    }
  }
  process.exitCode = undefined;
  vi.restoreAllMocks();
  vi.resetModules();
}

afterEach(reset);

async function runSubcommand(rejection: unknown, exitCode = 1) {
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  traceMain.mockRejectedValue(rejection);
  process.argv = ['node', 'chromatic', 'trace'];
  await import('./register');
  await vi.waitFor(() => expect(process.exitCode).toBe(exitCode), { interval: 1 });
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

  it('exits 254 when a command refuses its arguments', async () => {
    const { ArgumentError } = await import('../node-src/failure');
    const output = await runSubcommand(new ArgumentError("unknown option '--bogus'"), 254);
    expect(output).toBe("Error: unknown option '--bogus'");
  });

  it.each([
    [['--only-changed', '-h'], 'Usage: chromatic [command] [options]'],
    [['--help', '--dry-run'], 'Usage: chromatic [command] [options]'],
    [['help'], 'Usage: chromatic [command] [options]'],
    [['doctor', '-yh'], 'Usage: chromatic doctor'],
    [['help', 'trace'], 'Usage: chromatic trace [options] [changed-files...]'],
    [['trace', '--mode', 'compact', '--help'], 'Usage: chromatic trace [options]'],
    [['trace', '-h'], 'Usage: chromatic trace [options]'],
    [['doctor', '--project', 'a', '--project', 'b', '-yh'], 'Usage: chromatic doctor'],
    [['--skip', '--skip', '--help'], 'Usage: chromatic [command] [options]'],
    [['help', '--help'], 'Usage: chromatic [command] [options]'],
    [['help', 'foo'], 'Usage: chromatic [command] [options]'],
    [['doctor', '--project', '-yh'], 'Usage: chromatic doctor'],
    [['trim-stats-file', '--help'], 'Usage: chromatic trim-stats-file [options] [stats-file]'],
    // A command that takes no words reads `help` as asking for its help.
    [['doctor', 'help'], 'Usage: chromatic doctor'],
    [['init', 'help'], 'Usage: chromatic init'],
    [['init', '--dry-run', 'help'], 'Usage: chromatic init'],
    [['init', '--version', 'help'], 'Usage: chromatic init'],
    [['turbosnap-manifest', 'help'], 'Usage: chromatic turbosnap-manifest'],
  ])('shows help for %j without running a command', async (args, usage) => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    process.argv = ['node', 'chromatic', ...args];
    await import('./register');
    await vi.waitFor(() => expect(write).toHaveBeenCalled(), { interval: 1 });
    expect(write.mock.calls.flat().join('')).toContain(usage);
    expect(mainMain).not.toHaveBeenCalled();
    expect(traceMain).not.toHaveBeenCalled();
    expect(doctorMain).not.toHaveBeenCalled();
    expect(initMain).not.toHaveBeenCalled();
    expect(turbosnapManifestMain).not.toHaveBeenCalled();
    expect(process.exitCode).toBeUndefined();
  });

  // `-h` or `--help` given as an argument of its own asks for help wherever it comes before `--`,
  // even after a flag that takes a value, so no words around it can run a command instead.
  const commands = {
    main: mainMain,
    trace: traceMain,
    doctor: doctorMain,
    init: initMain,
    'turbosnap-manifest': turbosnapManifestMain,
  };
  const word = fc
    .oneof(
      // Flags that take a value, where a parser could read the help flag as that value.
      {
        arbitrary: fc.constantFrom('-t', '-c', '-b', '-s', '-m', '--project', '--log-prefix'),
        weight: 2,
      },
      fc.constantFrom('--dry-run', '--only-changed', '--ci', '-y', '-zx', 'main', 'help', 'false'),
      fc.string()
    )
    .filter((argument) => argument !== '--');
  const helpArgv = fc.record({
    name: fc.constantFrom(...Object.keys(commands)),
    before: fc.array(word, { maxLength: 4 }),
    help: fc.constantFrom('-h', '--help'),
    between: fc.array(word, { maxLength: 2 }),
    after: fc.option(fc.array(fc.string(), { maxLength: 2 }), { nil: undefined }),
  });

  it('shows help and runs nothing for -h or --help anywhere before --', async () => {
    await fc.assert(
      fc.asyncProperty(helpArgv, async ({ name, before, help, between, after }) => {
        for (const command of Object.values(commands)) command.mockClear();
        const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const args = [
          ...(name === 'main' ? [] : [name]),
          ...before,
          help,
          ...between,
          ...(after ? ['--', ...after] : []),
        ];
        process.argv = ['node', 'chromatic', ...args];
        try {
          await import('./register');
          const ran = () => Object.values(commands).some((command) => command.mock.calls.length);
          await vi.waitFor(
            () => expect(write.mock.calls.length > 0 || ran() || !!process.exitCode).toBe(true),
            { interval: 1 }
          );
          expect(write.mock.calls.flat().join('')).toContain('Usage: chromatic');
          expect(ran()).toBe(false);
          expect(process.exitCode).toBeUndefined();
        } finally {
          reset();
        }
      }),
      // Each run loads register.js again, about 17 ms, so fewer runs than the default 100.
      { numRuns: 50 }
    );
  });

  // Help shows defaults from the environment, so it reads .env first, as the command does.
  it('shows defaults from .env in help', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'register-test-'));
    writeFileSync(path.join(directory, '.env'), 'WEBPACK_STATS_FILE=custom-stats.json\n');
    vi.stubEnv('WEBPACK_STATS_FILE', undefined);
    vi.spyOn(process, 'cwd').mockReturnValue(directory);
    // Node caches dotenv/config after the first test imports it, so load it again here.
    vi.doMock('dotenv/config', async () => {
      const { default: dotenv } = await import('dotenv');
      dotenv.config({ quiet: true });
      return {};
    });
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    process.argv = ['node', 'chromatic', 'trace', '--help'];
    try {
      await import('./register');
      await vi.waitFor(() => expect(write).toHaveBeenCalled(), { interval: 1 });
      expect(write.mock.calls.flat().join('')).toContain('custom-stats.json');
    } finally {
      vi.unstubAllEnvs();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it.each([['trace'], ['turbosnap-manifest'], ['generate-manifest'], ['react-native-build']])(
    'shows each default once in %s help',
    async (name) => {
      const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
      process.argv = ['node', 'chromatic', name, '--help'];
      await import('./register');
      await vi.waitFor(() => expect(write).toHaveBeenCalled(), { interval: 1 });
      expect(write.mock.calls.flat().join('')).not.toMatch(/\(default:[^)]*\)\s*\(default:/);
    }
  );

  it('lists the commands before the options in the main help', async () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    process.argv = ['node', 'chromatic', '--help'];
    await import('./register');
    await vi.waitFor(() => expect(write).toHaveBeenCalled(), { interval: 1 });
    const help = write.mock.calls.flat().join('');
    expect(help.indexOf('Commands:')).toBeLessThan(help.indexOf('Options:'));
    expect(help).toContain('--only-changed [branch]');
    // The --no- forms commander accepts aren't listed as options of their own.
    expect(help).not.toMatch(/^ {2}--no-only-changed/m);
    expect(help).not.toContain('--only-changed-off');
  });

  it.each([[['--help']], [['trace', '--version']]])(
    'ignores a closed pipe after %j, as in `chromatic --help | head`',
    async (args) => {
      const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      process.argv = ['node', 'chromatic', ...args];
      await import('./register');
      await vi.waitFor(() => expect(write).toHaveBeenCalled(), { interval: 1 });
      const closed = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
      expect(() => process.stdout.emit('error', closed)).not.toThrow();
      const other = Object.assign(new Error('write EIO'), { code: 'EIO' });
      expect(() => process.stdout.emit('error', other)).toThrow('write EIO');
      expect(warn).not.toHaveBeenCalled();
      expect(traceMain).not.toHaveBeenCalled();
      expect(process.exitCode).toBeUndefined();
    }
  );

  it('leaves a closed pipe during a build as it was', async () => {
    mainMain.mockResolvedValue(undefined);
    process.argv = ['node', 'chromatic', '--dry-run'];
    await import('./register');
    await vi.waitFor(() => expect(mainMain).toHaveBeenCalled(), { interval: 1 });
    const closed = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
    expect(() => process.stdout.emit('error', closed)).toThrow('write EPIPE');
  });

  it.each([[['--dry-run', '--', '-h'], ['--dry-run', '--', '-h'], mainMain]])(
    'runs the command for %j with %j',
    async (args, expected, command) => {
      command.mockResolvedValue(undefined);
      process.argv = ['node', 'chromatic', ...args];
      await import('./register');
      await vi.waitFor(() => expect(command).toHaveBeenCalledWith(expected), { interval: 1 });
    }
  );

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
      await vi.waitFor(() => expect(command).toHaveBeenCalled(), { interval: 1 });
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
      await vi.waitFor(() => expect(command).toHaveBeenCalled(), { interval: 1 });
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

  it.each([
    [['doctr'], "unknown command 'doctr'\n(Did you mean doctor?)"],
    [['int'], "unknown command 'int'\n(Did you mean init?)"],
    [['trce', '--only-changed'], "unknown command 'trce'\n(Did you mean trace?)"],
    [['docs'], "unknown command 'docs'\n(Did you mean doctor?)"],
    [['in'], "unknown command 'in'\n(Did you mean init?)"],
    [['foo', '--dry-run'], "unknown command: the first argument isn't a chromatic command"],
    // A script can pass a project token, old-style ones too, as its first argument.
    [['chpt_secret', '--dry-run'], "unknown command: the first argument isn't"],
    [['a1b2c3chpt_secret', '--dry-run'], "unknown command: the first argument isn't"],
    [['doctor', 'foo'], "too many arguments for 'doctor'. Expected 0 arguments but got 1."],
    // The main command takes no words either, so a word after a flag isn't dropped.
    [['--ci', 'foo'], "too many arguments for 'chromatic'. Expected 0 arguments but got 1."],
    [['--zip', 'main'], "too many arguments for 'chromatic'. Expected 0 arguments but got 1."],
    [['--dry-run', 'yes'], "too many arguments for 'chromatic'. Expected 0 arguments but got 1."],
    [['--ci', '1', 'x'], "too many arguments for 'chromatic'. Expected 0 arguments but got 1."],
    [
      ['main', '--dry-run', 'x'],
      "too many arguments for 'chromatic'. Expected 0 arguments but got 1.",
    ],
    [
      ['--project-token', 'chpt_secret', 'chpt_secret', '--dry-run'],
      "too many arguments for 'chromatic'. Expected 0 arguments but got 1.",
    ],
    [
      ['init', 'chpt_secret', 'x', '--dry-run'],
      "too many arguments for 'init'. Expected 0 arguments but got 2.",
    ],
    [
      ['doctor', '--project', 'a', '--project', 'b', 'foo'],
      "too many arguments for 'doctor'. Expected 0 arguments but got 1.",
    ],
  ])('stops with 254 before running anything for %j', async (args, message) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    process.argv = ['node', 'chromatic', ...args];
    await import('./register');
    await vi.waitFor(() => expect(process.exitCode).toBe(254), { interval: 1 });
    const output = error.mock.calls.flat().join('\n');
    expect(output).toContain(`Error: ${message}`);
    expect(output).not.toContain('chpt_secret');
    for (const command of [mainMain, traceMain, doctorMain, initMain]) {
      expect(command).not.toHaveBeenCalled();
    }
  });

  it.each([
    [['--only-changed', 'main', '--dry-run']],
    [['main', '--dry-run']],
    [['--dry-run', '--', '--bogus', 'foo']],
    [['--projectToken', 'x', '--build_script_name', 'y']],
    [['', '--dry-run']],
    [['--ci', '0', '--dry-run']],
    [['--ci', '1']],
    [['--no-only-changed', 'main', '--dry-run']],
    [['--dry-run', '']],
    [['doctor', '--project', 'help']],
    [['doctor', '', '--fix']],
    [['doctor', '--', 'help']],
    // trace takes file names, and `help` can be one.
    [['trace', 'help']],
    [['trace', 'src/a.ts', '--mode', 'compact']],
  ])('runs %j without a warning or error', async (args) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const command = { doctor: doctorMain, trace: traceMain }[args[0]] ?? mainMain;
    command.mockResolvedValue(undefined);
    process.argv = ['node', 'chromatic', ...args];
    await import('./register');
    // A subcommand gets its arguments without its own name; the main command gets them all.
    const expected = command === mainMain ? args : args.slice(1);
    await vi.waitFor(() => expect(command).toHaveBeenCalledWith(expected), { interval: 1 });
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(process.exitCode).toBeUndefined();
  });
});
