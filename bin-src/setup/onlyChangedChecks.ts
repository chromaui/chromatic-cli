import { resolveOnlyChanged } from '../../node-src/lib/turbosnap/onlyChanged';
import { decideBranchOptions } from '../../node-src/options';
import { findBuildScriptName } from '../../node-src/storybook';
import type { Check } from './checks';
import { configFix, DoctorInput, optionName } from './doctorInput';
import { reactNativeOnlyChangedChecks } from './reactNativeChecks';
import { onlyChangedOffScript, scriptTurnsOnTurboSnap } from './scriptTurboSnap';
import { vitestOffCheck, vitestPluginNote } from './vitestChecks';

// Whether the build script passes --stats-json, so the Storybook it builds has the stats file
// TurboSnap reads.
const scriptWritesStats = (input: DoctorInput) => {
  const scripts: Record<string, string> = input.packageJson?.scripts ?? {};
  const script = scripts[findBuildScriptName(scripts, input.options.buildScriptName)] ?? '';
  return /--(?:webpack-)?stats-json\b/.test(script);
};

// Whether a build with TurboSnap turned on stops for lack of a stats file: one that uploads a
// prebuilt folder where the build finds none, built by a script that doesn't write one.
const stopsWithoutStats = (input: DoctorInput) =>
  !!input.options.storybookBuildDir && !input.buildStatsFile && !scriptWritesStats(input);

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

/**
 * The TurboSnap check: whether the build runs it, and whether its settings are what the build
 * reads them as.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The check, or none for E2E tests that don't set onlyChanged.
 */
export function onlyChangedChecks(input: DoctorInput): Check[] {
  const { onlyChanged, playwright, cypress } = input.options;
  if (input.reactNative) return reactNativeOnlyChangedChecks(input);
  // TurboSnap can't trace a built app's E2E tests, so it doesn't apply to them.
  if (playwright || cypress) return e2eOnlyChangedChecks(input);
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
  return [turboSnapSettingCheck(input)];
}

// The first that applies: a script that turns TurboSnap on or off, onlyChanged as text, a branch
// TurboSnap is off on, and otherwise TurboSnap on.
const turboSnapSettingCheck = (input: DoctorInput) =>
  onScriptCheck(input) ??
  offCheck(input) ??
  booleanTextCheck(input) ??
  offOnThisBranchCheck(input) ??
  onCheck(input);

function e2eOnlyChangedChecks(input: DoctorInput): Check[] {
  const { onlyChanged, playwright } = input.options;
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

/**
 * The check for onlyChanged set to the text "true" or "false", which Chromatic reads as a branch
 * name.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The check, or undefined when onlyChanged isn't such text.
 */
function booleanTextCheck(input: DoctorInput): Check | undefined {
  const { onlyChanged } = input.options;
  if (typeof onlyChanged !== 'string') return undefined;
  const trimmed = onlyChanged.trim().replace(/,$/, '');
  if (!['true', 'false'].includes(trimmed)) return undefined;
  return {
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
  };
}

/**
 * The check for TurboSnap that's off on the branch the build runs on: an onlyChanged glob that
 * doesn't match it, or a --no-only-changed glob that does.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The check, or undefined when TurboSnap runs on this branch.
 */
function offOnThisBranchCheck(input: DoctorInput): Check | undefined {
  const { onlyChanged, noOnlyChanged } = input.options;
  const branch = buildBranch(input);
  if (!branch) return undefined;
  if (
    typeof onlyChanged === 'string' &&
    !decideBranchOptions({ onlyChanged }, branch).onlyChanged
  ) {
    return {
      group: 'Values',
      status: 'warn',
      title: `TurboSnap is off on this branch`,
      detail: `${optionName(input, 'onlyChanged')} is "${onlyChanged}", which doesn't match the branch "${branch}".`,
    };
  }
  if (
    noOnlyChanged &&
    !decideBranchOptions({ onlyChanged: true, noOnlyChanged }, branch).onlyChanged
  ) {
    return {
      group: 'Values',
      status: 'warn',
      title: `TurboSnap is off on this branch`,
      detail: `${input.sources.noOnlyChanged === 'packageScript' ? optionName(input, 'noOnlyChanged') : '--no-only-changed'} is "${noOnlyChanged}", which matches the branch "${branch}".`,
    };
  }
  return undefined;
}

/**
 * The check for TurboSnap that's on, by default or turned on: whether the build has what TurboSnap
 * reads.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The check.
 */
function onCheck(input: DoctorInput): Check {
  const byDefault = input.options.onlyChanged === undefined;
  const missing = vitestPluginNote(input);
  if (missing) {
    return {
      group: 'Values',
      status: 'fail',
      title: "TurboSnap is on, but Vitest doesn't write what it reads",
      detail: missing,
      inPlace: ['onlyChanged.enable', 'onlyChanged.setBoolean'],
    };
  }
  const on = byDefault ? 'TurboSnap is on by default' : turnedOn(input);
  // Without the stats file, a prebuilt Storybook warns and captures every story when TurboSnap is
  // on by default, and stops the build when TurboSnap is turned on. The warning also counts any
  // package script that uploads a prebuilt Storybook, since CI may run it instead.
  if (byDefault ? input.prebuilt && !scriptWritesStats(input) : stopsWithoutStats(input)) {
    return {
      group: 'Values',
      status: byDefault ? 'warn' : 'fail',
      title: `${on}, but may have no stats file to read`,
      detail: `Builds upload a prebuilt Storybook (--storybook-build-dir). Build it with --stats-json, or each build ${byDefault ? 'warns and captures every story' : 'stops, because TurboSnap requires a stats file'}.`,
      inPlace: ['onlyChanged.enable', 'onlyChanged.setBoolean'],
    };
  }
  return {
    group: 'Values',
    status: 'pass',
    title: on,
    // onlyChanged.enable stays a no-op, so a command that names it keeps working.
    inPlace: ['onlyChanged.enable', 'onlyChanged.setBoolean'],
  };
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
