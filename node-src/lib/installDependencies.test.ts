import { getCliCommand as unmockedGetCliCommand } from '@antfu/ni';
import { ExecaError } from 'execa';
import { describe, expect, it, vi } from 'vitest';

import { installDependencies } from './installDependencies';
import { exitCodes, isNotOurBug, TaskFailure } from './setExitCode';
import { runCommand as unmockedRunCommand } from './shell/shell';

// Only detection is mocked; the real serializeCommand turns its result into the command we run.
vi.mock(import('@antfu/ni'), async (importOriginal) => ({
  ...(await importOriginal()),
  getCliCommand: vi.fn(),
}));
vi.mock('./shell/shell');

const getCliCommand = vi.mocked(unmockedGetCliCommand);
const runCommand = vi.mocked(unmockedRunCommand);

describe('installDependencies', () => {
  it('runs the install command detected for the project, without streaming its output', async () => {
    getCliCommand.mockResolvedValue({ command: 'yarn', args: ['install'] });

    await installDependencies();

    expect(getCliCommand).toHaveBeenCalledWith(expect.any(Function), [], { programmatic: true });
    // An exact match keeps `stdio` out of the options, so output stays buffered.
    expect(runCommand).toHaveBeenCalledWith('yarn install', { timeout: expect.any(Number) });
  });

  it('fails when the install command fails, marking only package manager failures', async () => {
    const failure = Object.assign(new ExecaError(), { message: 'yarn install exited with code 1' });
    getCliCommand.mockResolvedValue({ command: 'yarn', args: ['install'] });
    runCommand.mockRejectedValue(failure);

    let err;
    try {
      await installDependencies();
    } catch (error) {
      err = error;
    }

    expect(err).toBe(failure);
    expect(isNotOurBug(failure)).toBe(true);
    const taskFailure = new TaskFailure('Failed to install dependencies', {
      exitCode: exitCodes.NPM_INSTALL_FAILED,
      cause: failure,
    });
    expect(isNotOurBug(taskFailure)).toBe(true);

    // Our own timeout and execa's buffer limit are ours to look into.
    for (const ours of [
      new Error('Command timed out after 600000ms'),
      Object.assign(new ExecaError(), { isMaxBuffer: true }),
    ]) {
      runCommand.mockRejectedValueOnce(ours);
      await expect(installDependencies()).rejects.toBe(ours);
      expect(isNotOurBug(ours)).toBe(false);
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
    expect(isNotOurBug(err)).toBe(false);
    expect(runCommand).not.toHaveBeenCalled();
  });
});
