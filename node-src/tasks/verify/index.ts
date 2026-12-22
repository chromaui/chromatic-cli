import { exitCodes, setExitCode } from '../../lib/setExitCode';
import { branchOption } from '../../options';
import { clackSpinnerRenderer } from '../../renderer/engine/clack/spinnerRenderer';
import { step } from '../../renderer/steps';
import { Context, Deps, TaskResult } from '../../types';
import { dryRun, initial, pending, success } from '../../ui/tasks/verify';
import { publishBuild } from './publishBuild';
import { verifyBuild, VerifyBuildInput } from './verifyBuild';

// `publishBuild` returns the Storybook URL that `verifyBuild` takes, so it isn't an input here.
type VerifyInput = Omit<VerifyBuildInput, 'storybookUrl'> & {
  replacementBuildIds?: Context['git']['replacementBuildIds'];
};

interface VerifyOutput {
  announcedBuild: Context['announcedBuild'];
  storybookUrl: string;
  build: Context['build'];
  // TECHDEBT: if we add a third flag here, we should refactor to something more extensible
  isPublishOnly: boolean;
  skipSnapshots: boolean;
  limitExitCode?: { code: number; userError: boolean };
}

/**
 * Publish the uploaded build and wait for Chromatic to verify it has started, surfacing build
 * metadata (component/spec counts, TurboSnap status, limits) for the snapshot task that follows.
 *
 * @param deps Narrow set of cross-cutting dependencies the task needs.
 * @param input Per-pipeline-run input extracted from Context at the seam.
 *
 * @returns A TaskResult conveying the verified build, or a self-skip for `--dry-run`.
 */
async function verifyProject(deps: Deps, input: VerifyInput): Promise<TaskResult<VerifyOutput>> {
  if (deps.options.dryRun) {
    return { kind: 'skip-self' };
  }

  const { announcedBuild, storybookUrl } = await publishBuild(deps, {
    announcedBuild: input.announcedBuild,
    options: input.options,
    replacementBuildIds: input.replacementBuildIds,
    onlyStoryFiles: input.onlyStoryFiles,
    turboSnap: input.turboSnap,
  });

  const { build, isPublishOnly, skipSnapshots, limitExitCode } = await verifyBuild(deps, {
    announcedBuild,
    build: input.build,
    storybookUrl,
    options: input.options,
    onlyStoryFiles: input.onlyStoryFiles,
    exitOnceUploaded: input.exitOnceUploaded,
    turboSnap: input.turboSnap,
    turboSnapOutcome: input.turboSnapOutcome,
    isReactNativeApp: input.isReactNativeApp,
  });

  return {
    kind: 'continue',
    output: { announcedBuild, storybookUrl, build, isPublishOnly, skipSnapshots, limitExitCode },
  };
}

const extractVerifyInput = (ctx: Context): VerifyInput => ({
  announcedBuild: ctx.announcedBuild,
  build: ctx.build,
  replacementBuildIds: ctx.git.replacementBuildIds,
  options: ctx.options,
  onlyStoryFiles: ctx.onlyStoryFiles,
  exitOnceUploaded: branchOption(ctx, 'exitOnceUploaded'),
  turboSnap: ctx.turboSnap,
  turboSnapOutcome: ctx.turboSnapOutcome,
  isReactNativeApp: ctx.isReactNativeApp,
});

const applyVerifyOutput = (ctx: Context, output: VerifyOutput) => {
  ctx.announcedBuild = output.announcedBuild;
  ctx.storybookUrl = output.storybookUrl;
  ctx.build = output.build;
  ctx.isPublishOnly = output.isPublishOnly;

  // Ordering on the setExitCode calls matters: a limit code first, then OK overrides it when the
  // build is publish-only / listed / exiting once uploaded. If we add a third case, refactor.
  if (output.limitExitCode) {
    setExitCode(ctx, output.limitExitCode.code, output.limitExitCode.userError);
  }
  if (output.skipSnapshots) {
    setExitCode(ctx, exitCodes.OK);
    ctx.skipSnapshots = true;
  }
};

export const verifyStep = step({
  name: 'verify',
  title: (ctx) => initial(ctx).title,
  renderer: clackSpinnerRenderer,
  transitions: { pending, success, skipped: dryRun },
  extractInput: extractVerifyInput,
  run: verifyProject,
  applyOutput: applyVerifyOutput,
});
