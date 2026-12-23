import { getCliCommand as unmockedGetCliCommand } from '@antfu/ni';
import { ExecaError } from 'execa';
import { describe, expect, it, vi } from 'vitest';

import { ourFailure, shouldReport } from '../failure';
import { installDependencies } from './installDependencies';
import { createLogger } from './log';
import { runCommand as unmockedRunCommand } from './shell/shell';

vi.mock('@antfu/ni');
vi.mock('./shell/shell');

const getCliCommand = vi.mocked(unmockedGetCliCommand);
const runCommand = vi.mocked(unmockedRunCommand);

// Runs a failing script through real execa and hands its error to installDependencies.
const install = async (script: string) => {
  const { execa } = await vi.importActual<typeof import('execa')>('execa');
  getCliCommand.mockResolvedValue({ command: 'npm', args: ['install'] });
  const failure = await execa('node', ['-e', script], { timeout: 10_000 }).then(
    () => {
      throw new Error('Expected the script to fail');
    },
    (error: unknown) => error as ExecaError
  );
  // Reading the stack, as a logger would, makes V8 format it with the full message.
  expect(failure.stack.length).toBeGreaterThan(failure.message.length);
  runCommand.mockRejectedValueOnce(failure);
  const err = (await installDependencies().catch((error: unknown) => error)) as ExecaError;
  expect(err).toBe(failure);
  return err;
};

describe('installDependencies', () => {
  it('runs the install command detected for the project, without streaming its output', async () => {
    getCliCommand.mockResolvedValue({ command: 'yarn', args: ['install'] });

    await installDependencies();

    expect(getCliCommand).toHaveBeenCalledWith(expect.any(Function), [], { programmatic: true });
    // An exact match keeps `stdio` out of the options, so output stays buffered.
    expect(runCommand).toHaveBeenCalledWith('yarn install', { timeout: expect.any(Number) });
  });

  it('fails when the install command fails, marking only package manager failures', async () => {
    const failure = Object.assign(new ExecaError(), {
      message: 'yarn install exited with code 1',
      stdio: [],
    });
    getCliCommand.mockResolvedValue({ command: 'yarn', args: ['install'] });
    runCommand.mockRejectedValue(failure);

    let err;
    try {
      await installDependencies();
    } catch (error) {
      err = error;
    }

    expect(err).toBe(failure);
    expect(shouldReport(failure)).toBe(false);
    const taskFailure = ourFailure('NPM_INSTALL_FAILED', 'Failed to install dependencies', {
      cause: failure,
    });
    expect(shouldReport(taskFailure)).toBe(false);

    // A package manager killed by SIGKILL, such as by a runner out of memory, is marked too, unlike
    // other commands killed that way.
    const killed = await install("process.kill(process.pid, 'SIGKILL')");
    expect(killed.signal).toBe('SIGKILL');
    expect(shouldReport(killed)).toBe(false);

    // Our own timeout and execa's buffer limit are ours to look into.
    for (const ours of [
      new Error('Command timed out after 600000ms'),
      Object.assign(new ExecaError(), { isMaxBuffer: true, stdio: [] }),
    ]) {
      runCommand.mockRejectedValueOnce(ours);
      await expect(installDependencies()).rejects.toBe(ours);
      expect(shouldReport(ours)).toBe(true);
    }
  });

  it('cuts the middle out of a failed install output that is too long to log', async () => {
    // The markers are built at runtime, because execa puts the command itself in the message.
    const err = await install(
      [
        `const text = (start, length, end) => start + 'x'.repeat(length) + end;`,
        `const [escape, carriageReturn] = [String.fromCharCode(27), String.fromCharCode(13)];`,
        `process.stderr.write(escape + '[2JERA' + 'SE' + carriageReturn + 'BACK ' + text('ERR' + 'START', 250000, 'ERR' + 'END'));`,
        `process.stdout.write(text('OUT' + 'START', 300000, 'OUT' + 'END'));`,
        `process.exitCode = 1;`,
      ].join(' ')
    );

    expect(err.message.length).toBeLessThan(100_100);
    expect(err.message.startsWith('Command failed with exit code 1: node -e')).toBe(true);
    // execa's escaping of terminal control characters survives the cut.
    expect(err.message.includes(String.raw`ERASE\rBACK ERRSTART`)).toBe(true);
    expect(err.message.includes('\u001B') || err.message.includes('\r')).toBe(false);
    expect(/\n\[\d+ characters cut\]\n/.test(err.message)).toBe(true);
    expect(err.message.includes('ERREND')).toBe(false);
    expect(err.message.includes('OUTSTART')).toBe(false);
    expect(err.message.endsWith('xOUTEND')).toBe(true);
    expect(err.stack.startsWith(`ExecaError: ${err.message}\n    at `)).toBe(true);
    for (const [output, start, end] of [
      [err.stderr, '\u001B[2JERASE\rBACK ERRSTART', 'xERREND'],
      [err.stdout, 'OUTSTART', 'xOUTEND'],
    ] as const) {
      expect(String(output).length).toBeLessThan(100_100);
      expect(String(output).startsWith(start)).toBe(true);
      expect(String(output).endsWith(end)).toBe(true);
    }
    expect(err.stdio[1]).toBe(err.stdout);
    expect(err.stdio[2]).toBe(err.stderr);
    expect(shouldReport(err)).toBe(false);

    // Output up to the limit stays as execa wrote it, and one character more is cut.
    const atLimit = await install(`process.stdout.write('x'.repeat(100000)); process.exitCode = 1`);
    expect(atLimit.stdout).toBe('x'.repeat(100_000));
    const overLimit = await install(
      `process.stdout.write('x'.repeat(100001)); process.exitCode = 1`
    );
    expect(overLimit.stdout).toBe(
      `${'x'.repeat(50_000)}\n[1 characters cut]\n${'x'.repeat(50_000)}`
    );
    const small = await install('console.log("ok"); process.exitCode = 1');
    expect(small.message).toBe(`${small.shortMessage}\n\nok`);
  });

  it('redacts secrets before cutting, so the cut leaves no piece of one behind', async () => {
    const log = createLogger();
    log.setSecrets(['chpt_a1b2c3d4e5f6g7h8']);
    try {
      // Without redaction first, the cut after 50,000 characters would keep the token's prefix.
      const err = await install(
        `process.stdout.write('x'.repeat(49995) + 'ch' + 'pt_' + 'a1b2c3d4e5f6g7h8' + 'x'.repeat(50000)); process.exitCode = 1`
      );
      expect(String(err.stdout).startsWith(`${'x'.repeat(49_995)}<reda\n[`)).toBe(true);
      for (const text of [err.stdout, err.message, err.stack]) {
        expect(String(text).includes('chpt_')).toBe(false);
      }

      // Output that redaction brings back under the limit isn't cut at all.
      const shrunk = await install(
        `process.stdout.write(('ch' + 'pt_' + 'a1b2c3d4e5f6g7h8').repeat(8000)); process.exitCode = 1`
      );
      expect(shrunk.stdout).toBe('<redacted>'.repeat(8000));
    } finally {
      log.setSecrets([]);
    }
  });

  it('fails when no install command is detected', async () => {
    getCliCommand.mockResolvedValue(undefined);

    let err;
    try {
      await installDependencies();
    } catch (error) {
      err = error;
    }

    expect(err).toEqual(new Error('Unable to determine the package manager install command'));
    expect(shouldReport(err)).toBe(true);
    expect(runCommand).not.toHaveBeenCalled();
  });
});
