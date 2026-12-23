import { createAnalyticsClient } from '@cli/analytics';
import { trySetComponentOwnersIfPresent } from '@cli/componentowners';
import { validateStorybookReactNativeVersion } from '@cli/react-native/validateStorybookVersion';

import { faultOf, userFailure } from '../../failure';
import { branchOption } from '../../options';
import { fallbackFailureState } from '../../renderer/engine';
import { clackTaskLogRenderer } from '../../renderer/engine/clack/taskLogRenderer';
import { step } from '../../renderer/steps';
import { AnnouncedBuild, Context, Deps, RuntimeMetadata, TaskResult } from '../../types';
import turboSnapNotAvailableForReactNative from '../../ui/messages/errors/turboSnapNotAvailableForReactNative';
import noAncestorBuild from '../../ui/messages/warnings/noAncestorBuild';
import { initial, pending, success } from '../../ui/tasks/initialize';
import { announceBuild, AnnounceBuildInput } from './announceBuild';
import { gatherEnvironment } from './gatherEnvironment';
import { getRuntimeMetadata } from './getRuntimeMetadata';

type InitializeDeps = Pick<Deps, 'log' | 'env' | 'client' | 'options' | 'pkg'>;

interface InitializeInput {
  partialAnnounceBuildInput: Omit<AnnounceBuildInput, 'environment' | 'runtimeMetadata'>; // omitted fields come from subtasks
}

interface InitializeOutput {
  runtimeMetadata: RuntimeMetadata;
  announcedBuild: AnnouncedBuild;
}

/**
 * Announces a new build on Chromatic and gathers resulting build data and metadata.
 *
 * @param deps Narrow set of cross-cutting dependencies the task needs.
 * @param input Per-pipeline-run input extracted from Context at the seam.
 *
 * @returns A TaskResult conveying the produced announced build and runtime metadata.
 */
async function initialize(
  deps: InitializeDeps,
  input: InitializeInput
): Promise<TaskResult<InitializeOutput>> {
  const environment = gatherEnvironment(deps);
  const runtimeMetadata = await getRuntimeMetadata(deps);
  const announcedBuild = await announceBuild(deps, {
    ...input.partialAnnounceBuildInput,
    environment,
    runtimeMetadata,
  });
  const { rootPath } = input.partialAnnounceBuildInput.git;
  // rootPath is always set at this point. Context god object techdebt just
  // prevents TS from knowing that here. The if check just narrows the type.
  if (rootPath) {
    await trySetComponentOwnersIfPresent(deps, rootPath, announcedBuild.id);
  } else {
    deps.log.warn(
      'git.rootPath unexpectedly undefined. Should have been set in the gitInfo task upstream.'
    );
  }
  return { kind: 'continue', output: { runtimeMetadata, announcedBuild } };
}

const extractInitializeInput = (ctx: Context): InitializeInput => {
  const partialAnnounceBuildInput: InitializeInput['partialAnnounceBuildInput'] = {
    git: ctx.git,
    autoAcceptChanges: branchOption(ctx, 'autoAcceptChanges'),
    turboSnap: ctx.turboSnap,
    rebuildForBuildId: ctx.rebuildForBuildId,
    storybook: ctx.storybook,
    projectMetadata: ctx.projectMetadata,
  };
  return { partialAnnounceBuildInput };
};

// eslint-disable-next-line complexity
const applyInitializeOutput = async (ctx: Context, output: InitializeOutput) => {
  ctx.runtimeMetadata = output.runtimeMetadata;
  ctx.announcedBuild = output.announcedBuild;
  // possibly set from LastBuildQuery in gatherGitInfo
  ctx.isOnboarding = ctx.isOnboarding || output.announcedBuild.app.isOnboarding;

  ctx.isReactNativeApp = output.announcedBuild.features?.isReactNativeApp ?? false;

  // TurboSnap that is on by default turns off quietly where it can't run, rather than warning or
  // failing a build that didn't ask for it.
  if (
    ctx.turboSnap?.byDefault &&
    (ctx.isReactNativeApp || output.announcedBuild.app.turboSnapAvailability === 'UNAVAILABLE')
  ) {
    ctx.log.debug('TurboSnap is unavailable for this build, so it is off');
    ctx.turboSnap = undefined;
  }
  if (ctx.turboSnap && output.announcedBuild.app.turboSnapAvailability === 'UNAVAILABLE') {
    ctx.turboSnap.unavailable = true;
  }
  ctx.analytics = createAnalyticsClient(ctx);

  if (ctx.isReactNativeApp) {
    // A user's failure prints no debug box, and the failed step shows only its title in a terminal,
    // so its message is logged here. Not in the check, whose subcommand prints the error itself.
    await validateStorybookReactNativeVersion(ctx).catch((err) => {
      if (faultOf(err) === 'user') ctx.log.error(err.message);
      throw err;
    });
  }

  if (ctx.turboSnap && ctx.isReactNativeApp) {
    const message = turboSnapNotAvailableForReactNative();
    // A user error prints no fatal-error block, and the interactive renderer shows only the failed
    // step's title, so log the fix at error level, which every log level but silent shows. The
    // failed step leaves it out (see initializeStep below), and the error keeps it for Node API callers.
    ctx.log.error(message);
    throw userFailure('UNKNOWN_ERROR', message);
  }

  if (!ctx.isOnboarding && (!ctx.git.parentCommits || ctx.git.parentCommits.length === 0)) {
    ctx.log.warn(noAncestorBuild(ctx));
  }
};

export const initializeStep = step({
  name: 'initialize',
  title: initial.title,
  renderer: clackTaskLogRenderer,
  transitions: {
    pending,
    success,
    // A user error logs its own message, so the failed step shows only its title.
    failure: (_ctx: Context, error: Error) =>
      faultOf(error) === 'user'
        ? { status: 'error', title: `${pending().title} failed` }
        : fallbackFailureState(pending().title, error),
  },
  extractInput: extractInitializeInput,
  run: initialize,
  applyOutput: applyInitializeOutput,
});
