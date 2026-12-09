import { createRequire } from 'node:module';
import path from 'node:path';

import { getCliCommand, resolveCommand, Runner, serializeCommand } from '@antfu/ni';

import { Deps } from '../types';
import missingDependency from '../ui/messages/errors/missingDependency';
import { exitCodes, TaskFailure } from './setExitCode';

export const buildBinName = 'build-archive-storybook';

// Runs a binary installed in the project. ni's own `execute-local` command uses `npx`, `yarn exec`
// and `bun x`, so the package managers we've always supported keep the commands they had.
const EXEC_PREFIX: Partial<Record<Parameters<Runner>[0], string[]>> = {
  npm: ['npm', 'exec', '--'],
  yarn: ['yarn'],
  'yarn@berry': ['yarn'],
  pnpm: ['pnpm', 'exec'],
  'pnpm@6': ['pnpm', 'exec'],
  bun: ['bun', 'run'],
};

const parseNexec: Runner = (agent, args) => {
  const prefix = EXEC_PREFIX[agent];
  if (!prefix) return resolveCommand(agent, 'execute-local', args) ?? undefined;

  const [command, ...prefixArguments] = prefix;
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
    return serializeCommand(
      await getCliCommand(parseNexec, [buildBinName, ...buildCommandOptions], {
        programmatic: true,
      })
    );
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
