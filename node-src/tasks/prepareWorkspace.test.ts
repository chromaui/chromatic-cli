import { describe, expect, it, vi } from 'vitest';

import * as git from '../git/git';
import { MissingReferenceError } from '../git/revisions';
import { installDependencies as unmockedInstallDependencies } from '../lib/installDependencies';
import { TaskFailure } from '../lib/setExitCode';
import TestLogger from '../lib/testLogger';
import { prepareWorkspaceStep } from './prepareWorkspace';

const runPrepareWorkspace = prepareWorkspaceStep.run;

vi.mock('../git/git');
vi.mock('../lib/installDependencies');

const checkout = vi.mocked(git.checkout);
const getRestorePoint = vi.mocked(git.getRestorePoint);
const restoreCheckout = vi.mocked(git.restoreCheckout);
const isClean = vi.mocked(git.isClean);
const isUpToDate = vi.mocked(git.isUpToDate);
const findMergeBase = vi.mocked(git.findMergeBase);
const installDependencies = vi.mocked(unmockedInstallDependencies);

const log = new TestLogger();
const input = { patchHeadRef: 'head', patchBaseRef: 'base' };
const makeDeps = () => ({ log, options: input, report: vi.fn() }) as any;

const catchError = (promise: Promise<unknown>) =>
  promise.then(
    () => {
      throw new Error('Expected runPrepareWorkspace to reject');
    },
    (error) => error
  );

describe('runPrepareWorkspace', () => {
  it('retrieves the merge base, does a git checkout and installs dependencies', async () => {
    isClean.mockResolvedValue(true);
    isUpToDate.mockResolvedValue(true);
    findMergeBase.mockResolvedValue('1234asd');
    getRestorePoint.mockResolvedValue({ branch: 'head' });
    const deps = makeDeps();

    const result = await runPrepareWorkspace(deps, input);

    expect(result).toEqual({
      kind: 'continue',
      output: { mergeBase: '1234asd', restorePoint: { branch: 'head' } },
    });
    expect(checkout).toHaveBeenCalledWith(deps, '1234asd');
    // Recorded after the checkout, the restore point would be the merge base itself.
    expect(getRestorePoint.mock.invocationCallOrder[0]).toBeLessThan(
      checkout.mock.invocationCallOrder[0]
    );
    expect(installDependencies).toHaveBeenCalled();
  });

  it('fails when not clean', async () => {
    isClean.mockResolvedValue(false);
    const deps = makeDeps();

    const error = await catchError(runPrepareWorkspace(deps, input));

    expect(error).toBeInstanceOf(TaskFailure);
    expect(error.message).toBe('Working directory is not clean');
    expect(error.exitCode).toBe(101);
    expect(error.userError).toBe(true);
  });

  it('fails when not up-to-date', async () => {
    isClean.mockResolvedValue(true);
    isUpToDate.mockResolvedValue(false);
    const deps = makeDeps();

    const error = await catchError(runPrepareWorkspace(deps, input));

    expect(error).toBeInstanceOf(TaskFailure);
    expect(error.message).toBe('Workspace not up-to-date with remote');
    expect(error.exitCode).toBe(102);
    expect(error.userError).toBe(true);
  });

  it('fails when no merge base is found', async () => {
    isClean.mockResolvedValue(true);
    isUpToDate.mockResolvedValue(true);
    findMergeBase.mockResolvedValue(undefined);
    const deps = makeDeps();

    const error = await catchError(runPrepareWorkspace(deps, input));

    expect(error).toBeInstanceOf(TaskFailure);
    expect(error.message).toBe('Could not find a merge base');
    expect(error.exitCode).toBe(103);
    expect(error.userError).toBe(true);
  });

  it('names the ref git cannot find', async () => {
    isClean.mockResolvedValue(true);
    isUpToDate.mockResolvedValue(true);
    findMergeBase.mockRejectedValue(new MissingReferenceError('head'));
    const deps = makeDeps();
    const logError = vi.spyOn(log, 'error');

    const error = await catchError(runPrepareWorkspace(deps, input));

    expect(error).toBeInstanceOf(TaskFailure);
    expect(error.exitCode).toBe(103);
    expect(error.userError).toBe(true);
    expect(logError.mock.calls.at(-1)?.[0]).toMatch(/Git can't find \S*head\b/);
  });

  it("fails when dependencies can't be installed", async () => {
    isClean.mockResolvedValue(true);
    isUpToDate.mockResolvedValue(true);
    findMergeBase.mockResolvedValue('1234asd');
    const installError = new Error('some error');
    installDependencies.mockRejectedValueOnce(installError);
    getRestorePoint.mockResolvedValue({ commit: 'abc123' });
    const deps = makeDeps();

    const error = await catchError(runPrepareWorkspace(deps, input));

    expect(restoreCheckout).toHaveBeenCalledWith(deps, { commit: 'abc123' });
    expect(error).toBeInstanceOf(TaskFailure);
    expect(error.message).toBe('Failed to install dependencies');
    expect(error.exitCode).toBe(104);
    expect(error.userError).toBe(false);
    // Sentry drops the failure by its cause, see `isNotOurBug`.
    expect(error.cause).toBe(installError);
  });
});
