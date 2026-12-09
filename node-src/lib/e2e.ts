import { createRequire } from 'node:module';
import path from 'node:path';

import { Runner } from '@antfu/ni';

import { Deps } from '../types';
import missingDependency from '../ui/messages/errors/missingDependency';
import { getPackageManagerCommand } from './getPackageManager';
import { exitCodes, TaskFailure } from './setExitCode';

export const buildBinName = 'build-archive-storybook';

// Runs a binary installed in the project. ni's own `execute-local` command uses `npx`, `yarn exec`
// and `bun x`, so each package manager keeps the command it had. `getPackageManagerCommand` only
// passes these package managers.
const EXEC_PREFIX: Record<string, string[]> = {
  npm: ['npm', 'exec', '--'],
  yarn: ['yarn'],
  'yarn@berry': ['yarn'],
  pnpm: ['pnpm', 'exec'],
  'pnpm@6': ['pnpm', 'exec'],
  bun: ['bun', 'run'],
};

const parseNexec: Runner = (agent, args) => {
  const [command, ...prefixArguments] = EXEC_PREFIX[agent];
  return { command, args: [...prefixArguments, ...args] };
};

/**
 *
 * @param deps The cross-cutting dependencies the build command resolution needs.
 * @param flag The E2E testing tool used for the build.
 * @param buildCommandOptions Options to pass to the build command (such as --output-dir).
 *
 * @returns The command for building the E2E project.
 */
export async function getE2EBuildCommand(
  deps: Pick<Deps, 'options' | 'log'>,
  flag: 'playwright' | 'cypress' | 'vitest',
  buildCommandOptions: string[]
) {
  const dependencyName = `@chromatic-com/${flag}`;

  if (deps.options.inAction) {
    // Try resolving the binary from working directory first, then fallback to package manager.
    // Under an active Yarn Plug'n'Play runtime it resolves into a zip archive, which a plain `node`
    // child process can't read, so it runs through the package manager instead.
    if (!process.versions.pnp) {
      try {
        const projectRequire = createRequire(path.join(process.cwd(), 'package.json'));
        return [
          'node',
          projectRequire.resolve(`${dependencyName}/bin/${buildBinName}`),
          ...buildCommandOptions,
        ].join(' ');
      } catch {
        // Ignore error and fallback to package manager
      }
    }

    // The action cannot "peer depend" on or import anything. So instead, we must attempt to exec the binary directly.
    // This will fail if user has multiple packages that define identically named `build-archive-storybook` bin.
    return getPackageManagerCommand(parseNexec, [buildBinName, ...buildCommandOptions]);
  }

  try {
    return [
      'node',
      // eslint-disable-next-line unicorn/prefer-module
      require.resolve(`${dependencyName}/bin/${buildBinName}`),
      ...buildCommandOptions,
    ].join(' ');
  } catch (err) {
    if (err.code === 'MODULE_NOT_FOUND') {
      deps.log.error(missingDependency({ dependencyName, flag }));
      throw new TaskFailure(missingDependency({ dependencyName, flag }), {
        exitCode: exitCodes.MISSING_DEPENDENCY,
        userError: true,
      });
    }

    throw err;
  }
}
