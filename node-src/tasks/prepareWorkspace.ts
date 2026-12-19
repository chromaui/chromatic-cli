import {
  checkoutMergeBase,
  findMergeBase,
  getUpdateMessage,
  isUpToDate,
  isWorkspaceClean,
  Reference,
  RestorePoint,
} from '../git';
import { MissingReferenceError } from '../git/revisions';
import { installDependencies } from '../lib/installDependencies';
import { exitCodes, TaskFailure } from '../lib/setExitCode';
import { clackTaskLogRenderer } from '../renderer/engine/clack/taskLogRenderer';
import { step } from '../renderer/steps';
import { Context, Deps, TaskFunction } from '../types';
import mergeBaseNotFound from '../ui/messages/errors/mergeBaseNotFound';
import workspaceNotClean from '../ui/messages/errors/workspaceNotClean';
import workspaceNotUpToDate from '../ui/messages/errors/workspaceNotUpToDate';
import { initial, pending, success } from '../ui/tasks/prepareWorkspace';
import { runRestoreWorkspace } from './restoreWorkspace';

type PrepareWorkspaceDeps = Pick<Deps, 'log' | 'options' | 'report' | 'repository'>;

interface PrepareWorkspaceInput {
  patchHeadRef: string;
  patchBaseRef: string;
}

interface PrepareWorkspaceOutput {
  mergeBase: string;
  restorePoint: RestorePoint;
}

const extractPrepareWorkspaceInput = (ctx: Context): PrepareWorkspaceInput => ({
  patchHeadRef: ctx.options.patchHeadRef,
  patchBaseRef: ctx.options.patchBaseRef,
});

const runPrepareWorkspace: TaskFunction<
  PrepareWorkspaceInput,
  PrepareWorkspaceOutput,
  PrepareWorkspaceDeps
> = async (deps, input) => {
  const { patchHeadRef, patchBaseRef } = input;

  // Make sure the git repo is in a clean state (no changes / untracked files).
  if (!(await isWorkspaceClean(deps.repository))) {
    deps.log.error(workspaceNotClean());
    throw new TaskFailure('Working directory is not clean', {
      exitCode: exitCodes.GIT_NOT_CLEAN,
      userError: true,
    });
  }

  // Make sure both the head and base branches are up-to-date with the remote.
  if (!(await isUpToDate(deps.repository))) {
    deps.log.error(workspaceNotUpToDate(await getUpdateMessage(deps.repository)));
    throw new TaskFailure('Workspace not up-to-date with remote', {
      exitCode: exitCodes.GIT_OUT_OF_DATE,
      userError: true,
    });
  }

  deps.report({
    output: `Looking up the git merge base for '${patchHeadRef}' on '${patchBaseRef}'`,
  });

  // Get the merge base commit hash.
  let missingReference: string | undefined;
  const mergeBase = await findMergeBase(
    deps.repository,
    Reference.from(patchHeadRef),
    Reference.from(patchBaseRef)
  ).catch((err) => {
    if (!(err instanceof MissingReferenceError)) throw err;
    missingReference = err.ref;
    return undefined;
  });
  if (!mergeBase) {
    deps.log.error(mergeBaseNotFound({ ...deps.options, missingRef: missingReference }));
    throw new TaskFailure('Could not find a merge base', {
      exitCode: exitCodes.GIT_NO_MERGE_BASE,
      userError: true,
    });
  }

  deps.report({ output: `Checking out merge base commit '${mergeBase.slice(0, 7)}'` });
  const restorePoint = await checkoutMergeBase(deps.repository, mergeBase);

  deps.report({ output: 'Installing dependencies' });
  try {
    await installDependencies(); // this might modify a lockfile
  } catch (err) {
    deps.log.error(err);
    await runRestoreWorkspace(deps, restorePoint); // checkout already happened; don't strand the user
    throw new TaskFailure('Failed to install dependencies', {
      exitCode: exitCodes.NPM_INSTALL_FAILED,
      cause: err,
    });
  }

  return { kind: 'continue', output: { mergeBase, restorePoint } };
};

// Where each run's workspace returns to. Kept here rather than on `Context`, which `chromatic/node`
// publishes, so only the build can read it.
const restorePoints = new WeakMap<Context, RestorePoint>();

/**
 * Where `--patch-build` returns the workspace to after the build.
 *
 * @param ctx The CLI context.
 *
 * @returns The point `checkoutMergeBase` recorded, or undefined when this run checked nothing out.
 */
export function getPatchBuildRestorePoint(ctx: Context) {
  return restorePoints.get(ctx);
}

const applyPrepareWorkspaceOutput = (ctx: Context, output: PrepareWorkspaceOutput) => {
  ctx.mergeBase = output.mergeBase;
  restorePoints.set(ctx, output.restorePoint);
};

export const prepareWorkspaceStep = step({
  name: 'prepareWorkspace',
  title: initial.title,
  renderer: clackTaskLogRenderer,
  // Checks out the merge base before the rest of the pipeline runs against it.
  when: (ctx) => !!(ctx.options.patchHeadRef && ctx.options.patchBaseRef),
  transitions: { pending, success },
  extractInput: extractPrepareWorkspaceInput,
  run: runPrepareWorkspace,
  applyOutput: applyPrepareWorkspaceOutput,
});
