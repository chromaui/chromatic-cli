import { existsSync, readdirSync } from 'fs';
import path from 'path';

import { isDirectory } from '../lib/pathKind';

// The main config files we parse into an AST when `require()` of the config fails. Widening this
// widens what lands on `ctx.storybook`.
export const MAIN_CONFIG_PATTERN = /^main\.[cm]?[jt]sx?$/;

// The preview config filename: `preview` with any JS/TS module extension, same shape as
// MAIN_CONFIG_PATTERN.
export const PREVIEW_CONFIG_PATTERN = /^preview\.[cm]?[jt]sx?$/;

/**
 * Finds the first file in a Storybook config directory whose name matches a pattern, as the build,
 * init and doctor all pick Storybook's main and preview configs.
 *
 * @param configDirectory The Storybook config directory, absolute or relative to the cwd.
 * @param pattern The file name to match, such as `MAIN_CONFIG_PATTERN`.
 * @param options How to look.
 * @param options.skipMissing Skip a name nothing can be read at, such as a dangling symlink, and
 * keep looking, as init does when it decides which folder a package's Storybook is in.
 *
 * @returns The file's name, or undefined when there's none or the path isn't a folder. Throws when
 * the folder can't be listed.
 */
export function findStorybookFile(
  configDirectory: string,
  pattern: RegExp,
  options: { skipMissing?: boolean } = {}
) {
  if (!isDirectory(configDirectory)) return undefined;
  return readdirSync(configDirectory).find(
    (file) =>
      pattern.test(file) &&
      // eslint-disable-next-line no-restricted-syntax -- Anything at the name counts, as the build reads names; this only rules out a name nothing can be read at.
      (!options.skipMissing || existsSync(path.join(configDirectory, file)))
  );
}

/**
 * Finds Storybook's main config in a config directory.
 *
 * @param configDirectory The Storybook config directory, absolute or relative to the cwd.
 * @param options How to look, as `findStorybookFile` takes it.
 * @param options.skipMissing Skip a name nothing can be read at, such as a dangling symlink.
 *
 * @returns The file's name, or undefined when there's none or the path isn't a folder.
 */
export const findMainConfig = (configDirectory: string, options: { skipMissing?: boolean } = {}) =>
  findStorybookFile(configDirectory, MAIN_CONFIG_PATTERN, options);
