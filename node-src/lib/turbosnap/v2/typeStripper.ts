import { createRequire } from 'module';
import path from 'path';

import { AbsolutePath } from '../../../types';
import { readInstalledPackage } from '../../installedPackages/readInstalledVersion';
import { Logger } from '../../log';

/**
 * Removes what TypeScript adds to JavaScript, so an edit to types alone leaves the hash of a file
 * unchanged. See `withTypesStripped`.
 */
export interface TypeStripper {
  /** The version of the esbuild that strips, recorded in the manifest. */
  version: string;
  /**
   * The code with its types, comments and formatting removed.
   *
   * @throws {Error} When the code does not parse, by rejecting.
   */
  strip(code: string, absolutePath: AbsolutePath): Promise<string>;
}

/**
 * The part of esbuild's API the stripper uses. Only the async `transform`, never `transformSync`:
 * esbuild runs its sync API on a worker thread and waits for it with no timeout, and under Yarn PnP
 * without its loader that worker can't load esbuild out of its zip, so the CLI would hang. The async
 * API talks to one esbuild process instead, and is faster with several files in flight.
 */
interface Esbuild {
  version: string;
  transform(
    code: string,
    options: Record<string, unknown>
  ): Promise<{
    code: string;
  }>;
}

/**
 * Packages that depend on esbuild in a Storybook install, newest first: Storybook 8 and later ship
 * `storybook`, Storybook 7 `@storybook/core-common`. Under a strict package manager, the project
 * itself can resolve esbuild only through them.
 */
const PACKAGES_WITH_ESBUILD = ['storybook', '@storybook/core', '@storybook/core-common'];

/**
 * The options every strip runs with, fixed so that the hash of a file depends on the file and the
 * esbuild version alone, never on the project's tsconfig.
 *
 * - `jsx: 'preserve'` keeps JSX as JSX, so a JSX runtime setting cannot move a hash.
 * - `legalComments: 'none'` drops license comments too, which never affect rendering.
 * - `experimentalDecorators` makes every esbuild version emit `__decorate` helpers for a decorator,
 *   which is how `withTypesStripped` tells that a file has one; see there.
 * - `useDefineForClassFields` keeps a class field that only declares a type, as `x;`, because
 *   TypeScript's define semantics make that a runtime property; only a `declare` field goes.
 */
const STRIP_OPTIONS = {
  jsx: 'preserve',
  legalComments: 'none',
  tsconfigRaw: { compilerOptions: { experimentalDecorators: true, useDefineForClassFields: true } },
};

/**
 * Loads the project's own esbuild as a type stripper. The CLI does not ship esbuild, whose binary is
 * per platform, so it uses the one the project already installed: its own, or its Storybook's.
 *
 * @param log The logger to record a resolution failure with.
 * @param fromDirectories The absolute directories to resolve from, in order.
 *
 * @returns The stripper, or undefined when no directory resolves an esbuild that loads.
 */
export function loadTypeStripper(
  log: Logger,
  fromDirectories: AbsolutePath[]
): TypeStripper | undefined {
  for (const directory of fromDirectories) {
    const packageJsonPath = findEsbuild(log, directory);
    if (!packageJsonPath) continue;

    let esbuild: Esbuild;
    try {
      esbuild = createRequire(packageJsonPath)(path.dirname(packageJsonPath));
    } catch (error) {
      log.debug(`Could not load esbuild from ${packageJsonPath}`, error);
      continue;
    }

    return {
      version: esbuild.version,
      strip: async (code, absolutePath) => {
        const result = await esbuild.transform(code, {
          ...STRIP_OPTIONS,
          loader: absolutePath.endsWith('x') ? 'tsx' : 'ts',
          sourcefile: absolutePath,
        });
        return result.code;
      },
    };
  }
  return undefined;
}

/**
 * Finds the esbuild a directory resolves: its own, or the one a Storybook package depends on.
 *
 * @param log The logger to record a resolution failure with.
 * @param directory The absolute directory to resolve from.
 *
 * @returns The path of esbuild's `package.json`, or undefined when none resolves.
 */
function findEsbuild(log: Logger, directory: AbsolutePath): string | undefined {
  const direct = readInstalledPackage(log, directory, 'esbuild');
  if (direct) return direct.packageJsonPath;

  for (const packageName of PACKAGES_WITH_ESBUILD) {
    const dependent = readInstalledPackage(log, directory, packageName);
    if (!dependent) continue;
    const esbuild = readInstalledPackage(log, path.dirname(dependent.packageJsonPath), 'esbuild');
    if (esbuild) return esbuild.packageJsonPath;
  }
  return undefined;
}
