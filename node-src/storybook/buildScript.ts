import type { InitialContext, Options } from '..';
import { isE2EBuild } from '../lib/e2eUtils';
import invalidPackageJson from '../ui/messages/errors/invalidPackageJson';

/**
 * Fills in the package.json script that builds the user's Storybook, for a build that runs one.
 * A prebuilt Storybook (`--storybook-build-dir`), a `--build-command` and an E2E build run no
 * script, so they get the options back as they are.
 *
 * This only finds the script. The `storybookInfo` step fails the build when the script doesn't
 * exist, because only auth knows whether the project is a React Native app, which runs none.
 * `getStorybookMetadata` reads `buildScriptName` during that step, so it's filled in before.
 *
 * @param ctx The context set when executing the CLI.
 * @param ctx.packageJson The project's package.json.
 * @param ctx.packagePath Where the project's package.json is, for the error.
 * @param options The resolved options.
 *
 * @returns The options, with `buildScriptName` filled in when the build runs a script.
 *
 * @throws {TypeError} When the build runs a script and package.json has no `scripts` block.
 */
export function withBuildScriptName(
  { packageJson, packagePath }: Pick<InitialContext, 'packageJson' | 'packagePath'>,
  options: Options
): Options {
  if (options.storybookBuildDir || options.buildCommand || isE2EBuild(options)) {
    return options;
  }

  if (typeof packageJson !== 'object' || typeof packageJson.scripts !== 'object') {
    throw new TypeError(invalidPackageJson(packagePath));
  }

  return {
    ...options,
    buildScriptName: findBuildScriptName(packageJson.scripts, options.buildScriptName),
  };
}

/**
 * Resolves the package.json script that builds Storybook.
 *
 * @param scripts The project's package.json scripts.
 * @param buildScriptName The script name the user asked for, if any.
 *
 * @returns The user's script name, or the one that looks like a Storybook build.
 */
export function findBuildScriptName(
  scripts: Record<string, string> = {},
  buildScriptName?: string
) {
  if (buildScriptName) {
    return buildScriptName;
  }

  if (scripts['build-storybook']) {
    return 'build-storybook';
  }

  const [key] =
    Object.entries(scripts).find(([, command]) => command.startsWith('build-storybook')) || [];
  return key ?? 'build-storybook';
}
