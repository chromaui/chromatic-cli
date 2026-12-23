import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { isDirectory } from '../../node-src/lib/pathKind';
import { resolveOnlyChanged } from '../../node-src/lib/turbosnap/onlyChanged';
import { decideBranchOptions } from '../../node-src/options';
import { findBuildScriptName } from '../../node-src/storybook';
import { buildCommandChecks } from './buildCommandChecks';
import type { Check, Fix } from './checks';
import { configFix, DoctorInput, optionName } from './doctorInput';
import { globChecks } from './globChecks';
import { reactNativeOnlyChangedChecks } from './reactNativeChecks';
import { scriptConfigChecks } from './scriptConfigChecks';
import { onlyChangedOffScript, scriptTurnsOnTurboSnap } from './scriptTurboSnap';
import { relativeOrDot, tokenEnvironmentEdits } from './shared';
import { vitestOffCheck, vitestPluginNote } from './vitestChecks';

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

// Whether the build script passes --stats-json, so the Storybook it builds has the stats file
// TurboSnap reads.
const scriptWritesStats = (input: DoctorInput) => {
  const scripts: Record<string, string> = input.packageJson?.scripts ?? {};
  const script = scripts[findBuildScriptName(scripts, input.options.buildScriptName)] ?? '';
  return /--(?:webpack-)?stats-json\b/.test(script);
};

// Whether a build with TurboSnap turned on stops for lack of a stats file. Only one that uploads a
// prebuilt Storybook can: it reads any file under the folder that ends in preview-stats.json, as
// validateFiles finds it, and the build script writes one when it passes --stats-json.
function stopsWithoutStats(input: DoctorInput) {
  const folder = input.options.storybookBuildDir;
  if (!folder) return false;
  const directory = path.resolve(input.cwd, folder);
  const hasStats =
    isDirectory(directory) &&
    readdirSync(directory, { recursive: true, encoding: 'utf8' }).some(
      (file) => file.endsWith('preview-stats.json') && !file.startsWith('.chromatic')
    );
  return !hasStats && !scriptWritesStats(input);
}

// externals, untraced and traceChanged need onlyChanged, so a fix that turns it off would break
// the options.
// As validateOptions does: an empty list counts as set.
export const needsOnlyChanged = ({ options }: DoctorInput) =>
  !!(options.externals || options.untraced || options.traceChanged);

/**
 * The check for a chromatic script whose --only-changed wins over "onlyChanged": false in the
 * config file, so TurboSnap stays on, on the branches it names. Doctor's own flags win over the
 * script.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The check, or undefined when the script doesn't turn TurboSnap back on.
 */
function onScriptCheck(input: DoctorInput): Check | undefined {
  const { configJson, flagKeys } = input;
  if (
    configJson?.onlyChanged !== false ||
    flagKeys.has('onlyChanged') ||
    flagKeys.has('noOnlyChanged')
  ) {
    return undefined;
  }
  const on = scriptTurnsOnTurboSnap(input);
  if (!on) return undefined;
  const off = 'Replace its TurboSnap flags with one --no-only-changed to turn TurboSnap off.';
  if ('unknown' in on) {
    return {
      group: 'Values',
      status: 'warn',
      title: `Doctor can't tell whether the "${on.scriptName}" script turns TurboSnap on`,
      detail: `It names --only-changed, which wins over "onlyChanged": false in the config file, but doctor can't read its arguments as the shell passes them. If it turns TurboSnap on, ${off.charAt(0).toLowerCase()}${off.slice(1)}`,
      // Doctor can't tell that false in the config file is enough, so it isn't in place.
      inPlace: ['onlyChanged.setBoolean'],
    };
  }
  const where = [
    on.only && `for branches matching "${on.only}"`,
    on.except && `except for branches matching "${on.except}"`,
  ].filter(Boolean);
  return {
    group: 'Values',
    status: 'warn',
    title: [`The "${on.scriptName}" script turns TurboSnap on`, ...where].join(' '),
    detail: `It passes --only-changed, which wins over "onlyChanged": false in the config file. ${off}`,
    // Setting false again in the config file doesn't turn it off, so onlyChanged.disable isn't
    // in place, even on branches the script leaves off.
    inPlace: ['onlyChanged.setBoolean'],
  };
}

/**
 * The script that turns TurboSnap off, and the flag it passes: a package script's
 * --no-only-changed when the config file and flags don't say, or the chromatic script's
 * --no-only-changed or --only-changed=false when the build takes it from there.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The script and flag, or undefined when no script turns it off.
 */
function offScript(input: DoctorInput) {
  const { onlyChanged } = input.options;
  if (onlyChanged === undefined) {
    const script = onlyChangedOffScript(input);
    return script ? { script, flag: '--no-only-changed' } : undefined;
  }
  if (onlyChanged !== false || input.sources.onlyChanged !== 'packageScript') return undefined;
  // --no-only-changed and --only-changed=false both set false, so the detail names neither.
  return { script: input.chromaticScript, flag: undefined };
}

const offReason = (off: ReturnType<typeof offScript>) => {
  if (!off) return '"onlyChanged" is false';
  return off.flag ? `It passes ${off.flag}` : 'Its flags turn it off';
};

/**
 * The check for TurboSnap that "onlyChanged": false or the chromatic script's flags
 * turns off, or that a package script's --no-only-changed turns off when the config file and flags
 * don't say.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The check, or undefined when TurboSnap isn't turned off either way.
 */
function offCheck(input: DoctorInput): Check | undefined {
  const { onlyChanged, vitest } = input.options;
  const off = offScript(input);
  if (onlyChanged !== false && !off) return undefined;
  return {
    group: 'Values',
    status: 'warn',
    title: off ? `The "${off.script}" script turns TurboSnap off` : 'TurboSnap is off',
    // Leave an explicit false alone; that's a choice, not a gap.
    ...(onlyChanged === false && {
      inPlace: ['onlyChanged.setBoolean', 'onlyChanged.disable'],
    }),
    detail: `${offReason(off)}, so every build captures every ${vitest ? 'test' : 'story'}.`,
  };
}

// eslint-disable-next-line complexity -- prototype; split into smaller steps if this ships
function onlyChangedChecks(input: DoctorInput): Check[] {
  const { onlyChanged, playwright, cypress } = input.options;
  if (input.reactNative) return reactNativeOnlyChangedChecks(input);
  if (playwright || cypress) {
    // TurboSnap can't trace a built app's E2E tests, so it doesn't apply to them.
    if (onlyChanged === undefined || onlyChanged === false) return [];
    return [
      {
        group: 'Values',
        status: 'warn',
        title: `onlyChanged has no effect on ${playwright ? 'Playwright' : 'Cypress'} tests`,
        detail: 'TurboSnap only works with Storybook and Vitest.',
        fix: needsOnlyChanged(input)
          ? undefined
          : configFix(
              input,
              'onlyChanged',
              'onlyChanged.remove',
              'Remove onlyChanged from the config file',
              (json) => {
                delete json.onlyChanged;
              }
            ),
      },
    ];
  }
  // Vitest needs project changes before TurboSnap works, so it stays off until onlyChanged is set.
  if (input.options.vitest && onlyChanged === undefined) return [vitestOffCheck(input)];
  // Tests named with onlyStoryFiles or onlyStoryNames leave TurboSnap off, as a build does.
  if (resolveOnlyChanged(input.options) === false && onlyChanged === undefined) {
    return [
      {
        group: 'Values',
        status: 'pass',
        title: 'TurboSnap is off, because the build names its stories',
        detail: 'onlyStoryFiles or onlyStoryNames picks the stories to test instead.',
      },
    ];
  }
  const explicit = onScriptCheck(input) ?? offCheck(input);
  if (explicit) return [explicit];
  if (typeof onlyChanged === 'string') {
    const trimmed = onlyChanged.trim().replace(/,$/, '');
    if (['true', 'false'].includes(trimmed)) {
      return [
        {
          group: 'Values',
          status: 'fail',
          title: `${optionName(input, 'onlyChanged')} is the text "${onlyChanged}", not ${trimmed}`,
          detail: `Chromatic reads it as a branch name, so TurboSnap only runs on a branch called "${onlyChanged}".`,
          fix:
            trimmed === 'false' && needsOnlyChanged(input)
              ? undefined
              : configFix(
                  input,
                  'onlyChanged',
                  'onlyChanged.setBoolean',
                  `Set "onlyChanged": ${trimmed} in the config file`,
                  (json) => {
                    json.onlyChanged = trimmed === 'true';
                  }
                ),
        },
      ];
    }
    const branch = buildBranch(input);
    if (branch && !decideBranchOptions({ onlyChanged }, branch).onlyChanged) {
      return [
        {
          group: 'Values',
          status: 'warn',
          title: `TurboSnap is off on this branch`,
          detail: `${optionName(input, 'onlyChanged')} is "${onlyChanged}", which doesn't match the branch "${branch}".`,
        },
      ];
    }
  }
  const { noOnlyChanged } = input.options;
  const branch = buildBranch(input);
  if (
    noOnlyChanged &&
    branch &&
    !decideBranchOptions({ onlyChanged: true, noOnlyChanged }, branch).onlyChanged
  ) {
    return [
      {
        group: 'Values',
        status: 'warn',
        title: `TurboSnap is off on this branch`,
        detail: `${input.sources.noOnlyChanged === 'packageScript' ? optionName(input, 'noOnlyChanged') : '--no-only-changed'} is "${noOnlyChanged}", which matches the branch "${branch}".`,
      },
    ];
  }
  const byDefault = onlyChanged === undefined;
  const missing = vitestPluginNote(input);
  if (missing) {
    return [
      {
        group: 'Values',
        status: 'fail',
        title: "TurboSnap is on, but Vitest doesn't write what it reads",
        detail: missing,
        inPlace: ['onlyChanged.enable', 'onlyChanged.setBoolean'],
      },
    ];
  }
  const on = byDefault ? 'TurboSnap is on by default' : turnedOn(input);
  // Without the stats file, a prebuilt Storybook warns and captures every story when TurboSnap is
  // on by default, and stops the build when TurboSnap is turned on. The warning also counts any
  // package script that uploads a prebuilt Storybook, since CI may run it instead.
  if (byDefault ? input.prebuilt && !scriptWritesStats(input) : stopsWithoutStats(input)) {
    return [
      {
        group: 'Values',
        status: byDefault ? 'warn' : 'fail',
        title: `${on}, but may have no stats file to read`,
        detail: `Builds upload a prebuilt Storybook (--storybook-build-dir). Build it with --stats-json, or each build ${byDefault ? 'warns and captures every story' : 'stops, because TurboSnap requires a stats file'}.`,
        inPlace: ['onlyChanged.enable', 'onlyChanged.setBoolean'],
      },
    ];
  }
  return [
    {
      group: 'Values',
      status: 'pass',
      title: on,
      // onlyChanged.enable stays a no-op, so a command that names it keeps working.
      inPlace: ['onlyChanged.enable', 'onlyChanged.setBoolean'],
    },
  ];
}

// As in a build, --branch-name, in the script or not, names the branch over the checkout's, unless
// it's HEAD.
const buildBranch = ({ options, branch }: DoctorInput) =>
  (options.branchName !== 'HEAD' && options.branchName) || branch;

// Where TurboSnap is turned on: the chromatic script's --only-changed, or onlyChanged elsewhere.
const turnedOn = (input: DoctorInput) =>
  input.sources.onlyChanged === 'packageScript'
    ? `TurboSnap is set in the "${input.chromaticScript}" script`
    : 'TurboSnap is on';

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
  // eslint-disable-next-line no-restricted-syntax -- Anything here that isn't a folder is reported as one.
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
        // eslint-disable-next-line no-restricted-syntax -- Anything here that isn't a folder is reported as one.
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
