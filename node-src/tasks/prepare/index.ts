import { faultOf } from '../../failure';
import { fallbackFailureState } from '../../renderer/engine';
import { clackTaskLogRenderer } from '../../renderer/engine/clack/taskLogRenderer';
import { step } from '../../renderer/steps';
import { Context, Deps, TaskResult } from '../../types';
import { initial, success, validating } from '../../ui/tasks/prepare';
import { calculateFileHashes } from './calculateFileHashes';
import { traceChangedFiles, TraceChangedFilesOutput } from './traceChangedFiles';
import { validateAndroidArtifact } from './validateAndroidArtifact';
import { validateFiles } from './validateFiles';
import { validateIosArtifact } from './validateIosArtifact';

interface PrepareInput {
  isReactNativeApp: boolean;
  sourceDir: string;
  buildLogFile?: string;
  // Unset when sharing a Storybook, which announces no build.
  announcedBuild?: Pick<Context['announcedBuild'], 'id' | 'browsers'>;
  git: Context['git'];
  storybook: Context['storybook'];
  turboSnap?: Context['turboSnap'];
}

interface PrepareOutput extends TraceChangedFilesOutput {
  fileInfo: NonNullable<Context['fileInfo']>;
  sourceDir: string;
}

/**
 * Validate the built Storybook (or E2E/React Native) artifacts, trace which specs are affected by
 * recent changes via TurboSnap, and hash the files for deduplicated upload.
 *
 * @param deps Narrow set of cross-cutting dependencies the task needs.
 * @param input Per-pipeline-run input extracted from Context at the seam.
 *
 * @returns A TaskResult conveying the validated file info, source directory, and TurboSnap results.
 */
async function prepareProject(deps: Deps, input: PrepareInput): Promise<TaskResult<PrepareOutput>> {
  const browsers = input.announcedBuild?.browsers;
  const { fileInfo, sourceDir } = await validateFiles(deps, {
    isReactNativeApp: input.isReactNativeApp,
    sourceDir: input.sourceDir,
    buildLogFile: input.buildLogFile,
    browsers,
  });

  await validateAndroidArtifact({ sourceDir, browsers });
  await validateIosArtifact({ sourceDir, browsers });

  // TurboSnap reads the freshly validated paths; validateFiles may have corrected the directory.
  const traceOutput = await traceChangedFiles(deps, {
    buildId: input.announcedBuild?.id,
    git: input.git,
    storybook: input.storybook,
    turboSnap: input.turboSnap,
    sourceDir,
    statsPath: fileInfo.statsPath,
  });

  const { hashes } = await calculateFileHashes(deps, { fileInfo, sourceDir });
  if (hashes) {
    fileInfo.hashes = hashes;
  }

  return { kind: 'continue', output: { ...traceOutput, fileInfo, sourceDir } };
}

const extractPrepareInput = (ctx: Context): PrepareInput => ({
  isReactNativeApp: !!ctx.isReactNativeApp,
  sourceDir: ctx.sourceDir,
  buildLogFile: ctx.buildLogFile,
  announcedBuild: ctx.announcedBuild,
  git: ctx.git,
  storybook: ctx.storybook,
  turboSnap: ctx.turboSnap,
});

const applyPrepareOutput = (ctx: Context, output: PrepareOutput) => {
  ctx.fileInfo = output.fileInfo;
  ctx.sourceDir = output.sourceDir;
  ctx.turboSnapOutcome = output.turboSnapOutcome;
  if (output.turboSnap) {
    ctx.turboSnap = output.turboSnap;
  }
  if (output.turnedOffTurboSnap) {
    ctx.turboSnap = undefined;
  }
  if (output.onlyStoryFiles) {
    ctx.onlyStoryFiles = output.onlyStoryFiles;
  }
  if (output.untracedFiles) {
    ctx.untracedFiles = output.untracedFiles;
  }
  if (output.changedDependencyNames) {
    ctx.git.changedDependencyNames = output.changedDependencyNames;
  }
};

export const prepareStep = step({
  name: 'prepare',
  title: (ctx) => initial(ctx).title,
  renderer: clackTaskLogRenderer,
  transitions: {
    pending: validating,
    success,
    failure: (ctx: Context, error: Error) =>
      fallbackFailureState(
        ctx.isReactNativeApp
          ? 'Preparing your built React Native Storybook'
          : validating(ctx).title,
        error
      ),
  },
  extractInput: extractPrepareInput,
  // A user's failure prints no debug box, and the failed step shows only its title in a terminal, so
  // its message is logged where it ends the step. Not where it's thrown: validateFiles retries a
  // failed read, and TurboSnap only warns about a missing stats file when it is on by default.
  run: (deps, input) =>
    prepareProject(deps, input).catch((err) => {
      if (faultOf(err) === 'user') deps.log.error(err.message);
      throw err;
    }),
  applyOutput: applyPrepareOutput,
});
