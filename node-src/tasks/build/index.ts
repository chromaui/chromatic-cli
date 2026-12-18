import { existsSync } from 'fs';
import path from 'path';

import { clackSpinnerRenderer } from '../../renderer/engine/clack/spinnerRenderer';
import { step } from '../../renderer/steps';
import { Context, Deps, TaskResult } from '../../types';
import { initial, pending, skipped, success } from '../../ui/tasks/build';
import {
  pending as reactNativePending,
  pendingManifest,
  skipped as reactNativeSkipped,
  success as reactNativeSuccess,
} from '../../ui/tasks/buildReactNative';
import { buildArtifacts, generateManifestStep } from './buildReactNative';
import { buildStorybook } from './buildStorybook';
import { setBuildCommand } from './setBuildCommand';
import { setSourceDirectory } from './setSourceDirectory';

interface BuildInput {
  isReactNativeApp: boolean;
  sourceDir?: string;
  storybook?: Context['storybook'];
  flags: Context['flags'];
  browsers?: string[];
  projectId?: string;
  runtimeMetadata?: Context['runtimeMetadata'];
  git: Context['git'];
  turboSnap?: Context['turboSnap'];
}

interface BuildOutput {
  sourceDir: string;
  // The user provided prebuilt artifacts (and, for React Native, a manifest), so no build ran.
  skippedWithPrebuilt: boolean;
  buildCommand?: string;
  buildLogFile?: string;
  reactNativeBuildLogFile?: string;
}

async function buildReactNativeProject(
  deps: Deps,
  input: BuildInput
): Promise<TaskResult<BuildOutput>> {
  const { storybookBuildDir } = deps.options;

  if (storybookBuildDir && existsSync(path.resolve(storybookBuildDir, 'manifest.json'))) {
    return {
      kind: 'continue',
      output: { sourceDir: storybookBuildDir, skippedWithPrebuilt: true },
    };
  }

  const sourceDirectory = await setSourceDirectory(
    { options: deps.options },
    { sourceDir: storybookBuildDir ?? input.sourceDir, storybook: input.storybook }
  );

  let reactNativeBuildLogFile: string | undefined;
  // If the user has not provided build artifacts, we need to build them ourselves.
  if (!storybookBuildDir) {
    const artifacts = await buildArtifacts(
      { options: deps.options, log: deps.log, report: deps.report },
      {
        sourceDir: sourceDirectory,
        browsers: input.browsers,
        runtimeMetadata: input.runtimeMetadata,
      }
    );
    reactNativeBuildLogFile = artifacts.reactNativeBuildLogFile;
  }

  const { title, output } = pendingManifest();
  deps.report({ title, output });
  await generateManifestStep(
    { options: deps.options, log: deps.log },
    { sourceDir: sourceDirectory }
  );

  return {
    kind: 'continue',
    output: { sourceDir: sourceDirectory, skippedWithPrebuilt: false, reactNativeBuildLogFile },
  };
}

async function buildWebProject(deps: Deps, input: BuildInput): Promise<TaskResult<BuildOutput>> {
  const { storybookBuildDir } = deps.options;

  // The user has already built their Storybook and provided the output directory.
  if (storybookBuildDir) {
    return {
      kind: 'continue',
      output: { sourceDir: storybookBuildDir, skippedWithPrebuilt: true },
    };
  }

  const sourceDirectory = await setSourceDirectory(
    { options: deps.options },
    { sourceDir: input.sourceDir, storybook: input.storybook }
  );

  const buildCommand = await setBuildCommand(
    { options: deps.options, log: deps.log, env: deps.env },
    {
      sourceDir: sourceDirectory,
      flags: input.flags,
      storybook: input.storybook,
      turboSnap: input.turboSnap,
    }
  );

  deps.report({ output: `Running command: ${buildCommand}` });

  const { buildLogFile } = await buildStorybook(
    {
      options: deps.options,
      log: deps.log,
      env: deps.env,
      analytics: deps.analytics,
      pkg: deps.pkg,
    },
    {
      buildCommand,
      projectId: input.projectId,
      runtimeMetadata: input.runtimeMetadata,
      storybook: input.storybook,
      git: input.git,
    }
  );

  return {
    kind: 'continue',
    output: { sourceDir: sourceDirectory, skippedWithPrebuilt: false, buildCommand, buildLogFile },
  };
}

/**
 * Build the user's Storybook, E2E, or React Native project, or skip when prebuilt artifacts were
 * provided.
 *
 * @param deps Narrow set of cross-cutting dependencies the task needs.
 * @param input Per-pipeline-run input extracted from Context at the seam.
 *
 * @returns A TaskResult conveying the build artifacts (or the prebuilt skip).
 */
async function buildProject(deps: Deps, input: BuildInput): Promise<TaskResult<BuildOutput>> {
  return input.isReactNativeApp
    ? buildReactNativeProject(deps, input)
    : buildWebProject(deps, input);
}

const extractBuildInput = (ctx: Context): BuildInput => ({
  isReactNativeApp: !!ctx.isReactNativeApp,
  sourceDir: ctx.sourceDir,
  storybook: ctx.storybook,
  flags: ctx.flags,
  browsers: ctx.announcedBuild?.browsers,
  projectId: ctx.announcedBuild?.app?.id,
  runtimeMetadata: ctx.runtimeMetadata,
  git: ctx.git,
  turboSnap: ctx.turboSnap,
});

const applyBuildOutput = (ctx: Context, output: BuildOutput) => {
  ctx.sourceDir = output.sourceDir;
  if (output.buildCommand) ctx.buildCommand = output.buildCommand;
  if (output.buildLogFile) ctx.buildLogFile = output.buildLogFile;
  if (output.reactNativeBuildLogFile) {
    ctx.reactNativeBuildLogFile = output.reactNativeBuildLogFile;
  }
};

export const buildStep = step({
  name: 'build',
  // Generic until the task starts; the fork-specific copy comes from the transitions below.
  title: (ctx) => initial(ctx).title,
  renderer: clackSpinnerRenderer,
  transitions: {
    pending: (ctx: Context) => (ctx.isReactNativeApp ? reactNativePending() : pending(ctx)),
    success: (ctx: Context, output?: BuildOutput) => {
      if (ctx.isReactNativeApp) {
        return output?.skippedWithPrebuilt ? reactNativeSkipped() : reactNativeSuccess(ctx);
      }
      return output?.skippedWithPrebuilt ? skipped(ctx) : success(ctx);
    },
  },
  extractInput: extractBuildInput,
  run: buildProject,
  applyOutput: applyBuildOutput,
});
