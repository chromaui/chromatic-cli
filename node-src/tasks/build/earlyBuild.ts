import { isE2EBuild } from '../../lib/e2eUtils';
import { Context, Deps, TaskResult } from '../../types';
import { BuildInput, BuildOutput } from '.';
import { buildStorybook, RunningBuildCommand, startBuildCommand } from './buildStorybook';
import { setBuildCommand } from './setBuildCommand';
import { setSourceDirectory } from './setSourceDirectory';

export interface EarlyBuild {
  sourceDir: string;
  buildCommand?: string;
  startedAt: number;
  running: RunningBuildCommand;
  // Kills the build if it is still running. A no-op once it has exited.
  cancel: () => Promise<void>;
}

/**
 * Whether to start the Storybook build right after auth, behind
 * `CHROMATIC_EXPERIMENTAL_EARLY_BUILD`. React Native and E2E builds need values from announceBuild
 * (`browsers`, the project ID), and `--storybook-base-dir` needs the git root from gitInfo, so
 * those keep the normal order.
 *
 * @param ctx The CLI context, after auth.
 *
 * @returns True when the build can start before gitInfo and initialize.
 */
export const canStartEarlyBuild = (ctx: Context) =>
  ctx.env.CHROMATIC_EXPERIMENTAL_EARLY_BUILD &&
  !ctx.skip &&
  !ctx.isReactNativeApp &&
  !ctx.options.storybookBuildDir &&
  !ctx.options.storybookBaseDir &&
  !isE2EBuild(ctx.options);

/**
 * Spawn the Storybook build in the background. Call after storybookInfo, which supplies the
 * Storybook version the build command depends on.
 *
 * @param ctx The CLI context, after auth and storybookInfo.
 *
 * @returns The running build, to hand to `renderBuild` and to cancel if the pipeline stops first.
 */
export async function startEarlyBuild(ctx: Context): Promise<EarlyBuild> {
  const deps = { options: ctx.options, log: ctx.log, env: ctx.env };
  const sourceDirectory = await setSourceDirectory(deps, { storybook: ctx.storybook });
  const buildCommand = await setBuildCommand(deps, {
    sourceDir: sourceDirectory,
    flags: ctx.flags,
    storybook: ctx.storybook,
    // gitInfo and initialize decide whether TurboSnap is on. Assume it is whenever the user asked,
    // so the build writes the stats file TurboSnap needs. An unused stats file does no harm.
    turboSnap: ctx.options.onlyChanged ? {} : undefined,
  });

  const controller = new AbortController();
  const userSignal = ctx.options.experimental_abortSignal;
  const signal = userSignal ? AbortSignal.any([userSignal, controller.signal]) : controller.signal;
  const startedAt = Date.now();
  ctx.log.debug('Starting the Storybook build early');
  const running = await startBuildCommand(deps, { buildCommand }, signal);

  return {
    sourceDir: sourceDirectory,
    buildCommand,
    startedAt,
    running,
    cancel: async () => {
      controller.abort();
      await running.completion.catch(() => {});
    },
  };
}

/**
 * The build task's `run` when the build started early: wait for it and report the result exactly
 * as `buildProject` would.
 *
 * @param earlyBuild The build started by `startEarlyBuild`.
 *
 * @returns A task `run` function.
 */
export const awaitEarlyBuild =
  (earlyBuild: EarlyBuild) =>
  async (deps: Deps, input: BuildInput): Promise<TaskResult<BuildOutput>> => {
    const { buildCommand, sourceDir } = earlyBuild;
    deps.report({ output: `Running command: ${buildCommand}` });
    const { buildLogFile } = await buildStorybook(
      deps,
      {
        buildCommand,
        runtimeMetadata: input.runtimeMetadata,
        storybook: input.storybook,
        git: input.git,
      },
      earlyBuild.running
    );
    return {
      kind: 'continue',
      output: { sourceDir, skippedWithPrebuilt: false, buildCommand, buildLogFile },
    };
  };
