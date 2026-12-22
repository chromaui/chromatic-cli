import { describe, expect, it, vi } from 'vitest';

import * as git from '../git';
import {
  GitError,
  MissingReferenceError,
  type Repository,
  type RestorePoint,
  type Sha,
} from '../git';
import { installDependencies as unmockedInstallDependencies } from '../lib/installDependencies';
import { getPatchBuildRestorePoint } from '../lib/patchBuildRestorePoint';
import { TaskFailure } from '../lib/setExitCode';
import TestLogger from '../lib/testLogger';
import { Context } from '../types';
import { prepareWorkspaceStep } from './prepareWorkspace';

const runPrepareWorkspace = prepareWorkspaceStep.run;

vi.mock('../git', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../git')>()),
  checkoutMergeBase: vi.fn(),
  discardChanges: vi.fn(),
  findMergeBase: vi.fn(),
  getCloneDepth: vi.fn(),
  getUpdateMessage: vi.fn(),
  isUpToDate: vi.fn(),
  isWorkspaceClean: vi.fn(),
  restoreWorkspace: vi.fn(),
}));
vi.mock('../lib/installDependencies');

const checkoutMergeBase = vi.mocked(git.checkoutMergeBase);
const restoreWorkspace = vi.mocked(git.restoreWorkspace);
const isClean = vi.mocked(git.isWorkspaceClean);
const isUpToDate = vi.mocked(git.isUpToDate);
const findMergeBase = vi.mocked(git.findMergeBase);
const getCloneDepth = vi.mocked(git.getCloneDepth);
const installDependencies = vi.mocked(unmockedInstallDependencies);

const log = new TestLogger();
const input = { patchHeadRef: 'head', patchBaseRef: 'base' };
const restorePoint = { branch: 'head' } as RestorePoint;
const repository = {} as Repository;
const makeDeps = () => ({ log, options: input, repository, report: vi.fn() }) as any;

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
    findMergeBase.mockResolvedValue('1234asd' as Sha);
    checkoutMergeBase.mockResolvedValue(restorePoint);
    const deps = makeDeps();

    const result = await runPrepareWorkspace(deps, input);

    expect(result).toEqual({
      kind: 'continue',
      output: { mergeBase: '1234asd', restorePoint },
    });
    expect(checkoutMergeBase).toHaveBeenCalledWith(repository, '1234asd');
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

  it.each([
    ['shallow', /shallow clone[\s\S]*fetch-depth: 0/],
    ['full', /descendant/],
    // When git can't say, the clone may well be full, so don't send the user to fetch history.
    [undefined, /descendant/],
  ] as const)('explains a missing merge base in a %s clone', async (depth, message) => {
    isClean.mockResolvedValue(true);
    isUpToDate.mockResolvedValue(true);
    findMergeBase.mockResolvedValue(undefined);
    getCloneDepth.mockResolvedValue(depth);
    const logError = vi.spyOn(log, 'error');

    const error = await catchError(runPrepareWorkspace(makeDeps(), input));

    expect(error).toBeInstanceOf(TaskFailure);
    expect(error.message).toBe('Could not find a merge base');
    expect(error.exitCode).toBe(103);
    expect(error.userError).toBe(true);
    expect(logError.mock.calls.at(-1)?.[0]).toMatch(message);
    expect(logError.mock.calls.at(-1)?.[0]).not.toMatch(
      depth === 'shallow' ? /descendant/ : /shallow/
    );
  });

  it('names the ref git cannot find', async () => {
    isClean.mockResolvedValue(true);
    isUpToDate.mockResolvedValue(true);
    findMergeBase.mockRejectedValue(
      new MissingReferenceError(
        'head',
        new GitError('failed', ['git', 'merge-base', '--all', 'head', 'main'], 'git failed')
      )
    );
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
    findMergeBase.mockResolvedValue('1234asd' as Sha);
    const installError = new Error('some error');
    installDependencies.mockRejectedValueOnce(installError);
    checkoutMergeBase.mockResolvedValue(restorePoint);
    const deps = makeDeps();

    const error = await catchError(runPrepareWorkspace(deps, input));

    expect(restoreWorkspace).toHaveBeenCalledWith(repository, restorePoint);
    expect(error).toBeInstanceOf(TaskFailure);
    expect(error.message).toBe('Failed to install dependencies');
    expect(error.exitCode).toBe(104);
    expect(error.userError).toBe(false);
    // Sentry drops the failure by its cause, see `isNotOurBug`.
    expect(error.cause).toBe(installError);
  });

  it("fails with the install's exit code when the restore's install fails too", async () => {
    isClean.mockResolvedValue(true);
    isUpToDate.mockResolvedValue(true);
    findMergeBase.mockResolvedValue('1234asd' as Sha);
    const installError = new Error('merge base install failed');
    installDependencies
      .mockRejectedValueOnce(installError)
      .mockRejectedValueOnce(new Error('head install failed'));
    checkoutMergeBase.mockResolvedValue(restorePoint);
    const deps = makeDeps();
    const logError = vi.spyOn(log, 'error');

    const error = await catchError(runPrepareWorkspace(deps, input));

    expect(error).toBeInstanceOf(TaskFailure);
    expect(error.exitCode).toBe(104);
    expect(error.cause).toBe(installError);
    expect(logError.mock.calls.at(-1)?.[0]).toBe(
      'Failed to restore your workspace to its original branch: head install failed'
    );
  });

  it('keeps the restore point for the build to restore after it', async () => {
    const ctx = {} as Context;

    await prepareWorkspaceStep.applyOutput(ctx, { mergeBase: '1234asd', restorePoint });

    expect(getPatchBuildRestorePoint(ctx)).toBe(restorePoint);
    expect(getPatchBuildRestorePoint({} as Context)).toBeUndefined();
  });
});
