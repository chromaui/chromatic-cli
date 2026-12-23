import { getDuration } from '../../lib/tasks';
import { Context } from '../../types';

export const pending = () => ({
  status: 'pending',
  title: 'Building your React Native Storybook',
  output: 'Building',
});

export const pendingManifest = () => ({
  status: 'updating',
  title: 'Generating story manifest',
  output: 'Generating manifest.json file for React Native build',
});

export const pendingAndroid = (reactNative?: Context['options']['reactNative']) => ({
  status: 'updating',
  title: 'Building your React Native Storybook',
  output: reactNative?.androidBuildCommand
    ? `Running command: ${reactNative.androidBuildCommand}`
    : 'Building Android',
});

export const pendingIOS = (reactNative?: Context['options']['reactNative']) => ({
  status: 'updating',
  title: 'Building your React Native Storybook',
  output: reactNative?.iosBuildCommand
    ? `Running command: ${reactNative.iosBuildCommand}`
    : 'Building iOS',
});

export const success = (ctx: Context) => ({
  status: 'success',
  title: `React Native Storybook built in ${getDuration(ctx)}`,
  // With --storybook-build-dir but no manifest.json there, the task only generates manifest.json,
  // so there is no build log to show.
  output: ctx.options.storybookBuildDir
    ? `Using prebuilt React Native assets at ${ctx.options.storybookBuildDir}`
    : `View build log at ${ctx.reactNativeBuildLogFile}`,
});

export const skipped = () => ({
  status: 'skipped',
  title: 'Build React Native Storybook [skipped]',
  output: 'Using prebuilt React Native assets',
});

export const failedNoValidPlatforms = () => ({
  status: 'error',
  title: 'Building your React Native Storybook',
  output: 'Unable to build for React Native, your project does not include any supported platforms',
});
