import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import { isE2EBuild } from '../../node-src/lib/e2eUtils';
import { isDirectory, isFile } from '../../node-src/lib/pathKind';
import { getInstalledStorybookReactNativeVersion } from '../../node-src/lib/react-native/validateStorybookVersion';
import {
  getFileInfo,
  validateFiles,
  type ValidateFilesDeps,
  ValidateFilesInput,
} from '../../node-src/tasks/prepare/validateFiles';
import type { Options } from '../../node-src/types';
import { isReactNativeStorybook, RN_STORYBOOK_DIRECTORY } from './detect';

// A build command builds a web Storybook, and a prebuilt folder with iframe.html is one, even in a
// package that also has React Native Storybook. So is a prebuilt folder uploaded with TurboSnap,
// which a React Native build rejects, unless it already holds an app.
const webBuildOptions = (cwd: string, options: Partial<Options>) => {
  const { buildCommand, storybookBuildDir } = options;
  if (buildCommand) return true;
  if (!storybookBuildDir) return false;
  const folder = path.resolve(cwd, storybookBuildDir);
  if (isFile(path.join(folder, 'iframe.html'))) return true;
  // externals, untraced and traceChanged need onlyChanged.
  return !!options.onlyChanged && appPlatforms(folder).length === 0;
};

/**
 * Whether a build here is a React Native one. The build decides by the project's setting, so
 * doctor does too when Chromatic told it, and otherwise guesses from the config a build reads.
 *
 * @param cwd Working directory Chromatic runs from.
 * @param options The options a build would see.
 * @param webConfigDirectory The config folder a web build reads.
 * @param isReactNativeApp The project's setting, when Chromatic told it.
 *
 * @returns Whether it is, and what doctor would guess from the files and options alone.
 */
export function decideReactNative(
  cwd: string,
  options: Partial<Options>,
  webConfigDirectory: string,
  isReactNativeApp?: boolean
) {
  // E2E builds upload test archives, whatever the project.
  if (isE2EBuild(options)) return { reactNative: false, reactNativeGuess: false };
  const reactNativeGuess =
    isReactNativeStorybook(cwd, webConfigDirectory) && !webBuildOptions(cwd, options);
  return { reactNative: isReactNativeApp ?? reactNativeGuess, reactNativeGuess };
}

/**
 * A React Native Storybook's config directory, installed version and prebuilt folder, as the
 * build reads them.
 *
 * @param deps What validateFiles reads, with the options.
 *
 * @returns What resolveStorybook returns for it.
 */
export async function reactNativeDetails(deps: ValidateFilesDeps) {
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
async function reactNativeBuildError(deps: ValidateFilesDeps, buildDirectory: string) {
  const browsers = appPlatforms(buildDirectory);
  if (browsers.length === 0) return 'It has neither storybook.apk nor storybook.app.';
  // eslint-disable-next-line no-restricted-syntax -- Matches the build, which skips generating manifest.json when anything is there (node-src/tasks/build/index.ts).
  if (!existsSync(path.resolve(buildDirectory, 'manifest.json'))) return undefined;
  return validationError(deps, { isReactNativeApp: true, sourceDir: buildDirectory, browsers });
}

/**
 * The platforms a prebuilt folder holds a React Native app for.
 *
 * @param buildDirectory The prebuilt folder.
 *
 * @returns 'android' for a storybook.apk file and 'ios' for a storybook.app with files in it.
 */
function appPlatforms(buildDirectory: string) {
  // The upload needs the files inside storybook.app, not just the folder, and storybook.apk itself.
  const app = path.resolve(buildDirectory, 'storybook.app');
  const hasApp = isDirectory(app) && readdirSync(app).length > 0;
  const hasApk = isFile(path.resolve(buildDirectory, 'storybook.apk'));
  return [hasApk && 'android', hasApp && 'ios'].filter((platform) => typeof platform === 'string');
}

/**
 * Why a prebuilt folder fails the upload's own validation.
 *
 * @param deps What validateFiles reads.
 * @param input What to validate.
 *
 * @returns The error, or undefined when it's valid.
 */
async function validationError(deps: ValidateFilesDeps, input: ValidateFilesInput) {
  try {
    await validateFiles(deps, input);
    return undefined;
  } catch (err) {
    return stripVTControlCharacters(err instanceof Error ? err.message : String(err));
  }
}

/**
 * What the build's own checks say about a prebuilt Storybook.
 *
 * @param deps What validateFiles reads.
 * @param directory The prebuilt folder.
 *
 * @returns Why it isn't usable, if it isn't, and the stats file the build finds in it, if any.
 */
export async function prebuiltDetails(deps: ValidateFilesDeps, directory: string) {
  let buildStatsFile: string | undefined;
  try {
    buildStatsFile = getFileInfo(deps, directory, undefined).statsPath || undefined;
  } catch {
    // A folder the build can't read has no stats file it can use; validationError says why.
  }
  return {
    buildDirectoryError: await validationError(deps, {
      isReactNativeApp: false,
      sourceDir: directory,
    }),
    buildStatsFile,
  };
}
