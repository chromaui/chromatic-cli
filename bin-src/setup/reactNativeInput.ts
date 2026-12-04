import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import { getInstalledStorybookReactNativeVersion } from '../../node-src/lib/react-native/validateStorybookVersion';
import { validateFiles, ValidateFilesInput } from '../../node-src/tasks/prepare/validateFiles';
import type { StorybookInfoDeps } from '../../node-src/tasks/storybookInfo';
import { isDirectory, RN_STORYBOOK_DIRECTORY } from './detect';

/**
 * A React Native Storybook's config directory, installed version and prebuilt folder, as the
 * build reads them.
 *
 * @param deps What validateFiles reads, with the options.
 *
 * @returns What resolveStorybook returns for it.
 */
export async function reactNativeDetails(deps: StorybookInfoDeps) {
  const { options } = deps;
  const buildDirectory = options.storybookBuildDir;
  return {
    // As generate-manifest reads it: joined onto where Chromatic runs, even when absolute, with no
    // build script to name it.
    storybookConfigDirectory: path.join(
      process.cwd(),
      options.storybookConfigDir ?? RN_STORYBOOK_DIRECTORY
    ),
    // The build checks the installed version, as initialize does.
    reactNativeVersion: await getInstalledStorybookReactNativeVersion({ log: deps.log }),
    ...(buildDirectory && {
      buildDirectoryError: await reactNativeBuildError(deps, buildDirectory),
    }),
  };
}

/**
 * Why a prebuilt React Native folder fails the build. Without manifest.json the build generates it
 * from the Storybook config, which the config checks cover, then uploads the app files as they are.
 * The platforms the Chromatic project builds aren't visible here, so it's checked for the ones the
 * folder has.
 *
 * @param deps What validateFiles reads.
 * @param buildDirectory The prebuilt folder.
 *
 * @returns The error, or undefined when it's valid.
 */
async function reactNativeBuildError(deps: StorybookInfoDeps, buildDirectory: string) {
  const browsers = appPlatforms(buildDirectory);
  if (browsers.length === 0) return 'It has neither storybook.apk nor storybook.app.';
  if (!existsSync(path.resolve(buildDirectory, 'manifest.json'))) return undefined;
  return validationError(deps, { isReactNativeApp: true, sourceDir: buildDirectory, browsers });
}

/**
 * The platforms a prebuilt folder holds a React Native app for.
 *
 * @param buildDirectory The prebuilt folder.
 *
 * @returns 'android' for storybook.apk and 'ios' for a storybook.app with files in it.
 */
export function appPlatforms(buildDirectory: string) {
  // The upload needs the files inside storybook.app, not just the folder.
  const app = path.resolve(buildDirectory, 'storybook.app');
  const hasApp = isDirectory(app) && readdirSync(app).length > 0;
  return [
    existsSync(path.resolve(buildDirectory, 'storybook.apk')) && 'android',
    hasApp && 'ios',
  ].filter((platform) => typeof platform === 'string');
}

/**
 * Why a prebuilt folder fails the upload's own validation.
 *
 * @param deps What validateFiles reads.
 * @param input What to validate.
 *
 * @returns The error, or undefined when it's valid.
 */
export async function validationError(deps: StorybookInfoDeps, input: ValidateFilesInput) {
  try {
    await validateFiles(deps, input);
    return undefined;
  } catch (err) {
    return stripVTControlCharacters(err instanceof Error ? err.message : String(err));
  }
}
