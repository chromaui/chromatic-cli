import path from 'node:path';

import { isE2EBuild } from '../../node-src/lib/e2eUtils';
import { findConfigFlags } from '../../node-src/lib/getStorybookMetadata';
import { getStorybookProjectRoot } from '../../node-src/lib/getStorybookProjectRoot';
import { findBuildScriptName } from '../../node-src/storybook';
import type { Check } from './checks';
import { findMainFile } from './checks';
import { configFix, DoctorInput } from './doctorInput';
import { relativeOrDot } from './shared';
import { withQuestion } from './valueChecks';

/**
 * The config folder a prebuilt Storybook's build script names with -c, which a build ignores
 * because it doesn't run the script.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The script's name and its -c, or undefined when there's no prebuilt Storybook, a
 * storybookConfigDir decides the folder, or the script has no -c.
 */
function ignoredScriptConfig(input: DoctorInput) {
  const { options, packageJson } = input;
  if (!options.storybookBuildDir || options.storybookConfigDir !== undefined) return undefined;
  if (input.buildDirectoryError || input.reactNative || isE2EBuild(options)) return undefined;
  const scriptName = findBuildScriptName(packageJson?.scripts, options.buildScriptName);
  const { configDir } = findConfigFlags({
    buildScriptName: scriptName,
    packageJson: packageJson ?? {},
  });
  return configDir ? { scriptName, configDir } : undefined;
}

/**
 * A prebuilt Storybook whose build script names its config folder with -c. Chromatic doesn't run
 * the script then, so without storybookConfigDir a build reads the default folder instead.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns A warning, with a fix that sets storybookConfigDir, when the script's folder holds a
 * main config the build won't read.
 */
export function scriptConfigChecks(input: DoctorInput): Check[] {
  const script = ignoredScriptConfig(input);
  if (!script) return [];
  const { scriptName, configDir } = script;
  // The -c resolves as findConfigDirectory resolves a storybookConfigDir, so the fix's value is the
  // script's own.
  const projectRoot = getStorybookProjectRoot({
    storybookBaseDir: input.options.storybookBaseDir,
    gitRootPath: input.gitRoot,
  });
  const scriptFolder = path.resolve(projectRoot, configDir);
  const read = input.uploadConfigDirectory ?? input.storybookConfigDirectory;
  if (scriptFolder === path.resolve(read) || !findMainFile(scriptFolder)) return [];
  const shown = relativeOrDot(input.cwd, read);
  const outcome = findMainFile(read)
    ? `it reads the Storybook config in ${shown} instead`
    : "TurboSnap 2.0 can't find your Storybook config and skips the build";
  return [
    {
      group: 'Values',
      status: 'warn',
      title: `The build reads ${shown}, but the "${scriptName}" script uses -c ${configDir}`,
      detail: `With storybookBuildDir, Chromatic doesn't run the script, so ${outcome}.`,
      // The script may not be what built the folder, which would point TurboSnap at the wrong config.
      fix: withQuestion(
        configFix(
          input,
          'storybookConfigDir',
          'storybookConfigDir.fromScript',
          `Set storybookConfigDir to ${configDir}`,
          (json) => {
            json.storybookConfigDir = configDir;
          },
          { adds: true }
        ),
        `Does the "${scriptName}" script build the Storybook in ${input.options.storybookBuildDir}?`
      ),
    },
  ];
}
