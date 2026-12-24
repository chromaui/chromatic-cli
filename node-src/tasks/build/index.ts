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

  // eslint-disable-next-line no-restricted-syntax -- an output path the build won't overwrite: anything named manifest.json in a prebuilt directory skips generation, and prepare reports it if it isn't a file
  if (storybookBuildDir && existsSync(path.resolve(storybookBuildDir, 'manifest.json'))) {
    return {
      kind: 'continue',
      output: { sourceDir: storybookBuildDir, skippedWithPrebuilt: true },
    };
  }

  const sourceDirectory = await setSourceDirectory(
    { options: deps.options },
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- Options types storybookBuildDir as a string, but it is undefined without --storybook-build-dir
    { sourceDir: storybookBuildDir ?? input.sourceDir, storybook: input.storybook }
  );

  let reactNativeBuildLogFile: string | undefined;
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
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- Context types announcedBuild as set, but share() runs this step without announcing a build
  browsers: ctx.announcedBuild?.browsers,
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- Context types announcedBuild as set, but share() runs this step without announcing a build
  projectId: ctx.announcedBuild?.app.id,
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
