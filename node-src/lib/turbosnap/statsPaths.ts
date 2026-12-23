import path from 'path';

import { AbsolutePath, Context, Module } from '../../types';
import { posix } from '../posix';

// Helpers that read module paths from a Storybook's stats file, shared by TurboSnap v1 and v2.

// For any path in node_modules, return the package name, including scope prefix if any. A name
// can hold dots (`chart.js`) but can't start with one, which skips `.pnpm` and `.vite`.
export const getPackageName = (modulePath: string) => {
  const [, scopedName] = modulePath.match(/\/node_modules\/(@[^/]+\/[^/.][^/]*)\//) || [];
  if (scopedName) return scopedName;
  const [, unscopedName] = modulePath.match(/\/node_modules\/([^/.@][^/]*)\//) || [];
  return unscopedName;
};

/**
 * Converts a module path found in the webpack stats to be relative to the (git) root path. Module
 * paths can be relative (`./module.js`) or absolute (`/path/to/project/module.js`). The webpack
 * stats may have been generated in a subdirectory, so relative paths are anchored to the Storybook
 * project root. The result is a relative POSIX path compatible with `git diff --name-only`.
 * Names that start with `/virtual:` (Vite) are returned as-is.
 */
function normalizePath(
  filePath: string,
  rootPath: AbsolutePath,
  projectRoot: AbsolutePath = rootPath
) {
  if (!filePath || filePath.startsWith('/virtual:')) return filePath;

  const relativePath = path.isAbsolute(filePath)
    ? path.relative(rootPath, filePath)
    : path.join(path.relative(rootPath, projectRoot), filePath);
  return posix(relativePath);
}

/**
 * Converts a module name found in the stats to the repository-relative path of the file it names,
 * comparable to `git diff --name-only` output. Strips the NUL that marks proxies of a relative path
 * and query params such as `?ngResource`, except from webpack `sync` and `lazy` context names,
 * whose regexes can hold a `?`. Opaque NUL ids (`\0commonjsHelpers.js`) name no file, so they keep
 * the NUL and can never match a changed file. Relative names are relative to `projectRoot`.
 */
export function normalizeStatsName(
  name: string,
  rootPath: AbsolutePath,
  projectRoot: AbsolutePath
) {
  const CSF_REGEX = /\s+(sync|lazy)\s+/g;
  const URL_PARAM_REGEX = /(\?.*)/g;
  const unproxied = /^\0\.\.?\//.test(name) ? name.slice(1) : name;
  const newPath = normalizePath(unproxied, rootPath, projectRoot);
  return URL_PARAM_REGEX.test(newPath) && !CSF_REGEX.test(newPath)
    ? newPath.replaceAll(URL_PARAM_REGEX, '')
    : newPath;
}

/**
 * The Storybook project root that relative stats paths are relative to, or the working directory
 * when the Storybook metadata has none.
 */
export const getStatsProjectRoot = (ctx: Pick<Context, 'storybook'>): AbsolutePath =>
  ctx.storybook?.projectRoot ?? process.cwd();

/**
 * The source file names a stats module stands for, root first. Webpack/rspack concatenate modules
 * and expose the combined files in `module.modules`; a plain module names only itself.
 *
 * The root comes from the module's own `nameForCondition` or `name`, not from `modules[0]`, unless
 * both are empty:
 * `storybook-builder-rsbuild` 3.3.0 and 3.3.1 fill `modules` with the record's require-contexts
 * (globs) instead of its concatenated files. webpack and rspack carry the absolute source path in
 * `nameForCondition`, so it wins over `name`. Every name loses its ` + N modules` suffix, and
 * duplicates and empty names are dropped, so a record whose own name is empty reads its first
 * member as the root.
 */
export function moduleFileNames(
  module: Pick<Module, 'name' | 'nameForCondition' | 'modules'>
): string[] {
  const root = module.nameForCondition ?? module.name;
  const names = [
    root,
    ...(module.modules ?? []).map((inner) => inner.nameForCondition ?? inner.name),
  ];
  return [...new Set(names.filter(Boolean).map((name) => stripConcatenatedModuleSuffix(name)))];
}

// A `node_modules` segment anywhere in a path. Matched segment-wise rather than by substring so a
// file merely named `node_modules` is not mistaken for one inside the directory. Tolerant of both
// separators and of the segment being terminal, so it reads raw stats names (Windows backslashes)
// and canonical keys alike.
const NODE_MODULES_SEGMENT = /(?:^|[\\/])node_modules(?:[\\/]|$)/;

export function isNodeModulesPath(filePath: string): boolean {
  return NODE_MODULES_SEGMENT.test(filePath);
}

/** Strips the ` + N modules` suffix webpack and rspack add to a concatenated module's name. */
export function stripConcatenatedModuleSuffix(statsPath: string): string {
  return statsPath.replace(/ \+ \d+ modules?$/, '');
}
