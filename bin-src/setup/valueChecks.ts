import { existsSync } from 'node:fs';
import path from 'node:path';

import { isDirectory } from '../../node-src/lib/pathKind';
import { findBuildScriptName } from '../../node-src/storybook';
import { buildCommandChecks } from './buildCommandChecks';
import type { Check, Fix } from './checks';
import { configFix, DoctorInput, optionName } from './doctorInput';
import { globChecks } from './globChecks';
import { onlyChangedChecks } from './onlyChangedChecks';
import { scriptConfigChecks } from './scriptConfigChecks';
import { relativeOrDot, tokenEnvironmentEdits } from './shared';

/**
 * The question for fixes that are only right when CI runs Chromatic from this project, which
 * doctor can't see.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The question.
 */
function runsHereQuestion(input: DoctorInput) {
  const here = input.gitRoot ? relativeOrDot(input.gitRoot, input.cwd) : '.';
  return here === '.'
    ? 'Does CI run Chromatic from the repository root?'
    : `Does CI run Chromatic from ${here}?`;
}

function configDirectoryChecks(input: DoctorInput): Check[] {
  const { cwd, gitRoot, options } = input;
  const value = options.storybookConfigDir;
  if (value === undefined) return [];
  if (isDirectory(input.storybookConfigDirectory)) {
    return [
      {
        group: 'Values',
        status: 'pass',
        title: `${optionName(input, 'storybookConfigDir')} ${value} exists`,
        inPlace: [
          'storybookConfigDir.rebase',
          'storybookConfigDir.set',
          'storybookConfigDir.fromScript',
        ],
      },
    ];
  }
  // eslint-disable-next-line no-restricted-syntax -- isDirectory() is false here for a file and for nothing, and doctor reports a file as "isn't a folder", not missing.
  if (existsSync(input.storybookConfigDirectory)) {
    return [
      {
        group: 'Values',
        status: 'fail',
        title: `${optionName(input, 'storybookConfigDir')} ${value} isn't a folder`,
        detail: "Point it at the folder with Storybook's main config, such as .storybook.",
      },
    ];
  }

  // A repo-root path used from a subdirectory doubles up, like packages/ui/packages/ui/.storybook.
  // The fix sets the right path rather than removing the option, because without it the build
  // script's -c would decide instead.
  const normalized = value.replace(/^\.\//, '').replace(/\/$/, '');
  const prefix = gitRoot ? relativeOrDot(gitRoot, cwd) : '.';
  const rebased =
    prefix !== '.' && normalized.startsWith(`${prefix}/`)
      ? normalized.slice(prefix.length + 1)
      : undefined;
  const rebasedExists = rebased !== undefined && isDirectory(path.join(cwd, rebased));
  return [
    {
      group: 'Values',
      status: 'fail',
      title: `${optionName(input, 'storybookConfigDir')} ${value} doesn't exist`,
      detail: rebasedExists
        ? `It's relative to the repository root, but Chromatic reads it from ${prefix}. Here it's ${rebased}. If CI runs Chromatic from the root with --config-file, it reads the path as written.`
        : `Chromatic looks for it at ${relativeOrDot(cwd, input.storybookConfigDirectory)}.`,
      // A CI that runs Chromatic from the root, with --config-file, reads the path as it is.
      fix: rebasedExists
        ? withQuestion(
            configFix(
              input,
              'storybookConfigDir',
              'storybookConfigDir.rebase',
              `Set storybookConfigDir to ${rebased}`,
              (json) => {
                json.storybookConfigDir = rebased;
              }
            ),
            runsHereQuestion(input)
          )
        : undefined,
    },
  ];
}

function baseDirectoryChecks(input: DoctorInput): Check[] {
  const { gitRoot, options } = input;
  const value = options.storybookBaseDir;
  if (value === undefined || !gitRoot) return [];
  const folder = path.resolve(gitRoot, value);
  if (!isDirectory(folder)) {
    return [
      {
        group: 'Values',
        status: 'fail',
        // eslint-disable-next-line no-restricted-syntax -- isDirectory() is false here for a file and for nothing, and doctor reports a file as "isn't a folder", not missing.
        title: `${optionName(input, 'storybookBaseDir')} ${value} ${existsSync(folder) ? "isn't a folder" : "doesn't exist"}`,
        detail: 'It is relative to the repository root.',
      },
    ];
  }
  // Naming this project's own package is correct: redundant when CI runs Chromatic from here,
  // and the only thing that points TurboSnap at the package when CI runs it from the root.
  return [
    {
      group: 'Values',
      status: 'pass',
      title: `${optionName(input, 'storybookBaseDir')} ${value} exists`,
    },
  ];
}

function buildDirectoryChecks(input: DoctorInput): Check[] {
  const { options, packageJson } = input;
  // An invalid folder is reported with the other Storybook checks, and a React Native build never
  // runs a Storybook build script.
  if (!options.storybookBuildDir || input.buildDirectoryError || input.reactNative) return [];
  const scriptName = findBuildScriptName(packageJson?.scripts, options.buildScriptName);
  const canBuild = !!packageJson?.scripts?.[scriptName];
  if (!options.onlyChanged || !canBuild) return [];
  // No fix: the script may not build the Storybook that's in the folder, and a working prebuilt
  // upload would turn into a failing build.
  return [
    {
      group: 'Values',
      status: 'warn',
      title: `${optionName(input, 'storybookBuildDir')} stops Chromatic building Storybook`,
      detail: `With TurboSnap on, a stale or stats-less build can hide changes. If the "${scriptName}" script builds this Storybook, remove ${input.sources.storybookBuildDir === 'packageScript' ? `--storybook-build-dir from the "${input.chromaticScript}" script` : 'storybookBuildDir'}.`,
    },
  ];
}

/**
 * The fix that moves the token out of the config file, or why there's none.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The fix, or the reason doctor can't make it.
 */
async function moveTokenFix(input: DoctorInput) {
  const token = input.configJson?.projectToken;
  if (!input.gitRoot || typeof token !== 'string') return {};
  const fromEnvironment = input.environment.CHROMATIC_PROJECT_TOKEN;
  // One from the shell or CI wins over .env, so moving this one there would switch projects. Doctor
  // reads the shell's and the project's .env together, as a build does, and holds back for either.
  if (fromEnvironment && fromEnvironment !== token) {
    return {
      reason:
        "doctor can't move it to .env: CHROMATIC_PROJECT_TOKEN is set to another token here, which would win over .env.",
    };
  }
  const saved = await tokenEnvironmentEdits(input.gitRoot, input.cwd, token, input.options);
  if (!saved.edits) return { reason: `doctor can't move it to .env: ${saved.reason}.` };
  const removal = configFix(
    input,
    'projectToken',
    'projectToken.moveToEnv',
    'Move the token to a gitignored .env and remove it from the config file',
    (json) => {
      delete json.projectToken;
    }
  );
  // CI may read the token from this file; removing it before CI has its own would fail its builds.
  return {
    fix: withQuestion(
      removal && { ...removal, edits: [...removal.edits, ...saved.edits], secrets: [token] },
      'Does CI already pass the token as CHROMATIC_PROJECT_TOKEN?'
    ),
  };
}

async function tokenInConfigChecks(input: DoctorInput): Promise<Check[]> {
  if (!input.configKeys.has('projectToken')) return [];
  const { fix, reason } = await moveTokenFix(input);
  return [
    {
      group: 'Values',
      status: 'warn',
      title: 'The project token is in the config file',
      detail: `Anyone who can read the repository can publish builds. Give CI the token as CHROMATIC_PROJECT_TOKEN, then remove it here.${reason ? ` ${reason}` : ''}`,
      fix,
    },
  ];
}

/**
 * Adds the question a fix needs answered, which doctor can't answer from the files it reads.
 *
 * @param fix The fix, if there is one.
 * @param question What the user must confirm for the fix to be right.
 *
 * @returns The fix with its question.
 */
export function withQuestion(fix: Fix | undefined, question: string): Fix | undefined {
  return fix && { ...fix, question };
}

/**
 * Checks each option's value against what's on disk and in git.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns One result per checked value.
 */
export async function valueChecks(input: DoctorInput): Promise<Check[]> {
  return [
    ...onlyChangedChecks(input),
    ...buildCommandChecks(input),
    ...configDirectoryChecks(input),
    ...baseDirectoryChecks(input),
    ...buildDirectoryChecks(input),
    ...scriptConfigChecks(input),
    ...globChecks(input),
    ...(await tokenInConfigChecks(input)),
  ];
}
