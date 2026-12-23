import { readdirSync, readFileSync, statSync } from 'fs';
import path from 'path';
import { stripVTControlCharacters } from 'util';

import { userFailure } from '../../failure';
import { posix } from '../../lib/posix';
import { Context, Deps, Options } from '../../types';
import deviatingOutputDirectory from '../../ui/messages/warnings/deviatingOutputDirectory';
import { invalid, invalidReactNative } from '../../ui/tasks/prepare';

/** What validating a build reads. Options may be partial, because doctor validates without a build. */
export type ValidateFilesDeps = Pick<Deps, 'log' | 'packageJson'> & { options: Partial<Options> };

export interface ValidateFilesInput {
  isReactNativeApp: boolean;
  sourceDir: string;
  buildLogFile?: string;
  browsers?: string[];
}

export interface ValidateFilesOutput {
  fileInfo: NonNullable<Context['fileInfo']>;
  sourceDir: string;
}

interface PathSpec {
  pathname: string;
  contentLength: number;
}

/**
 * List every file under `rootDirectory`, except in a `.chromatic` folder at its root, with its size,
 * by its path relative to `rootDirectory` (`iframe.html`, not `storybook-static/iframe.html`). Any
 * read error throws the `invalid` message.
 */
function getPathSpecsInDirectory(
  deps: Pick<ValidateFilesDeps, 'log' | 'options'>,
  rootDirectory: string,
  buildLogFile: string | undefined,
  dirname = '.'
): PathSpec[] {
  // .chromatic is a special directory reserved for internal use and should not be uploaded
  if (dirname === '.chromatic') {
    return [];
  }

  try {
    return readdirSync(path.join(rootDirectory, dirname)).flatMap((p: string) => {
      const pathname = path.join(dirname, p);
      const stats = statSync(path.join(rootDirectory, pathname));
      return stats.isDirectory()
        ? getPathSpecsInDirectory(deps, rootDirectory, buildLogFile, pathname)
        : [{ pathname, contentLength: stats.size }];
    });
  } catch (err) {
    deps.log.debug(err);
    throw userFailure(
      'UNKNOWN_ERROR',
      invalid({ sourceDir: rootDirectory, buildLogFile, options: deps.options }, err).output
    );
  }
}

/**
 * The directory after the last `Output directory:` marker in a Storybook build log: the rest of its
 * line, or else the next nonblank line without leading box-drawing characters. A marker with
 * neither falls back to the marker before it.
 */
function getOutputDirectory(buildLog: string) {
  const cleanLog = stripVTControlCharacters(buildLog);
  const lines = cleanLog.split('\n');

  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const outputIndex = lines[index].lastIndexOf('Output directory:');
    if (outputIndex === -1) continue;

    const sameLineOutput = lines[index].slice(outputIndex + 'Output directory:'.length).trim();
    if (sameLineOutput) return sameLineOutput;

    for (let index_ = index + 1; index_ < lines.length; index_ += 1) {
      // Remove Box Drawing glyphs (U+2500–U+257F)
      const candidate = lines[index_].replace(/^[\s\u2500-\u257F]+/u, '').trim();
      if (!candidate) continue;
      return candidate;
    }
  }

  return undefined;
}

/**
 * The files in `sourceDirectory` and their total size. `paths`, the files to upload, leaves out
 * `preview-stats.json`, which becomes `statsPath`, and `manager-stats.json`.
 */
export function getFileInfo(
  deps: Pick<ValidateFilesDeps, 'log' | 'options'>,
  sourceDirectory: string,
  buildLogFile: string | undefined
) {
  const lengths = getPathSpecsInDirectory(deps, sourceDirectory, buildLogFile).map((o) => ({
    ...o,
    knownAs: posix(o.pathname),
  }));
  const total = lengths.map(({ contentLength }) => contentLength).reduce((a, b) => a + b, 0);
  const paths: string[] = [];
  let statsPath = '';
  for (const { knownAs } of lengths) {
    if (knownAs.endsWith('preview-stats.json')) statsPath = path.join(sourceDirectory, knownAs);
    else if (!knownAs.endsWith('manager-stats.json')) paths.push(knownAs);
  }
  return { lengths, paths, statsPath, total };
}

/** A Storybook build needs `iframe.html` and `index.html` at its root and a nonzero size. */
const isValidStorybook = ({ paths, total }) => {
  const missingFiles = ['iframe.html', 'index.html'].filter((f) => !paths.includes(f));
  return { valid: total > 0 && missingFiles.length === 0, missingFiles };
};

/**
 * A React Native build needs `manifest.json`, `storybook.apk` when Android is enabled, a
 * `storybook.app` directory when iOS is, and a nonzero size. A build with neither browser enabled
 * is invalid.
 */
const isValidReactNativeStorybook = (
  { paths, total },
  browsers: string[] = []
): { valid: boolean; missingFiles: string[] } => {
  const hasAndroid = browsers.includes('android');
  const hasIOS = browsers.includes('ios');
  const missingFiles: string[] = [];

  if (!hasAndroid && !hasIOS) {
    return { valid: false, missingFiles };
  }

  if (!paths.includes('manifest.json')) {
    missingFiles.push('manifest.json');
  }

  if (hasAndroid && !paths.includes('storybook.apk')) {
    missingFiles.push('storybook.apk');
  }

  if (hasIOS && !paths.some((path: string) => path.startsWith('storybook.app/'))) {
    missingFiles.push('storybook.app');
  }

  return { valid: total > 0 && missingFiles.length === 0, missingFiles };
};

/**
 * Validates that the source directory contains a valid Storybook build.
 * If validation fails and a build log is available, attempts to find the
 * correct output directory from the log and retries validation.
 *
 * @returns The validated file info and the (possibly corrected) source directory
 *
 * @throws {Error} if no valid Storybook build is found
 */
export async function validateFiles(
  deps: ValidateFilesDeps,
  input: ValidateFilesInput
): Promise<ValidateFilesOutput> {
  const validator = input.isReactNativeApp ? isValidReactNativeStorybook : isValidStorybook;
  const { browsers, buildLogFile } = input;
  let { sourceDir } = input;

  let fileInfo = getFileInfo(deps, sourceDir, buildLogFile);

  if (!validator(fileInfo, browsers).valid && buildLogFile) {
    try {
      const buildLog = readFileSync(buildLogFile, 'utf8');
      const outputDirectory = getOutputDirectory(buildLog);
      if (outputDirectory && outputDirectory !== sourceDir) {
        deps.log.warn(
          deviatingOutputDirectory(
            { sourceDir, options: deps.options, packageJson: deps.packageJson },
            outputDirectory
          )
        );
        sourceDir = outputDirectory;
        fileInfo = getFileInfo(deps, sourceDir, buildLogFile);
      }
    } catch (err) {
      deps.log.debug(err);
    }
  }

  const validatorResult = validator(fileInfo, browsers);
  if (!validatorResult.valid) {
    throw userFailure(
      'UNKNOWN_ERROR',
      input.isReactNativeApp
        ? invalidReactNative({ sourceDir }, validatorResult.missingFiles).output
        : invalid({ sourceDir, buildLogFile, options: deps.options }).output
    );
  }

  return { fileInfo, sourceDir };
}
