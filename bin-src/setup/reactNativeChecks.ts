import path from 'node:path';

import semver from 'semver';

import { MINIMUM_STORYBOOK_REACT_NATIVE_VERSION } from '../../node-src/lib/react-native/constants';
import { decideBranchOptions } from '../../node-src/options';
import { findMainConfig } from '../../node-src/storybook';
import type { Check, Fix } from './checks';
import { chromaticFlags } from './chromaticScript';
import { configFix, DoctorInput } from './doctorInput';
import { needsOnlyChanged } from './onlyChangedChecks';
import { onlyChangedScript } from './scriptTurboSnap';
import { relativeOrDot } from './shared';
import { withQuestion } from './valueChecks';

/**
 * The installed `@storybook/react-native` against the oldest version a build accepts, read the way
 * the build reads it. When nothing is installed here, the build will check what CI installs, so
 * only a declared range that allows no supported version fails.
 */
export function reactNativeVersionCheck(input: DoctorInput, deps: Record<string, string>): Check {
  const minimum = MINIMUM_STORYBOOK_REACT_NATIVE_VERSION;
  const installed = input.reactNativeVersion;
  const declared = deps['@storybook/react-native'];
  const tooOld = (version: string): Check => ({
    group: 'Loading',
    status: 'fail',
    title: `@storybook/react-native ${version} is older than ${minimum}`,
    detail: `Chromatic builds React Native Storybook ${minimum} and later, and fails on older versions.`,
  });
  // As in the build, a version that isn't semver passes.
  if (installed) {
    return semver.valid(installed) && semver.lt(installed, minimum)
      ? tooOld(installed)
      : { group: 'Loading', status: 'pass', title: `React Native Storybook ${installed}` };
  }
  // A prerelease of a later version passes, as semver.lt passes it in the build.
  const allowsSupported =
    !semver.validRange(declared) ||
    semver.intersects(declared, `>=${minimum}`, { includePrerelease: true });
  if (declared && !allowsSupported) {
    return tooOld(declared);
  }
  const packageJson = relativeOrDot(input.cwd, input.packageJsonPath ?? 'package.json');
  return {
    group: 'Loading',
    status: 'info',
    title: "@storybook/react-native isn't installed here",
    detail: declared
      ? `Run your install to get ${declared}. Chromatic checks the installed version.`
      : `"@storybook/react-native" is not a dependency in ${packageJson}.`,
  };
}

/**
 * TurboSnap on a React Native Storybook, where a build with it fails before it starts. A package
 * script's --only-changed wins over the config file, as a flag does in a build.
 *
 * @returns One check: whether a build here turns it on.
 */
export function reactNativeOnlyChangedChecks(input: DoctorInput): Check[] {
  const { script, onlyChanged } = turboSnapSetting(input);
  if (onlyChanged === undefined || onlyChanged === false) {
    return [
      {
        group: 'Values',
        status: 'pass',
        title: 'TurboSnap is off, as React Native builds need',
        inPlace: ['onlyChanged.remove'],
      },
    ];
  }
  // A branch name or glob only turns it on, and fails the build, on matching branches.
  const branches = typeof onlyChanged === 'string' ? onlyChanged : undefined;
  const where = branches ? ` on branches matching "${branches}"` : '';
  return [
    {
      group: 'Values',
      // As in a build, --branch-name names the branch over the checkout's.
      status: offBranch(input.options.branchName || input.branch, branches) ? 'warn' : 'fail',
      ...(script
        ? {
            title: `The "${script}" script turns on TurboSnap`,
            detail: `A React Native build fails with TurboSnap${where}. Remove --only-changed from the "${script}" script.`,
          }
        : {
            title: "TurboSnap doesn't work with React Native Storybook",
            detail: `A React Native build fails with TurboSnap${where}. Remove onlyChanged${needsOnlyChanged(input) ? ', with externals, untraced and traceChanged, which need it' : ''}.`,
            fix: removeFix(input),
          }),
    },
  ];
}

// Whether a build here turns TurboSnap on, and from which package script if one does. When the
// script runs several builds, the one that fails here decides: one with no branch glob, else one
// whose glob matches this branch.
const turboSnapSetting = (input: DoctorInput) => {
  const script = input.flagKeys.has('onlyChanged') ? undefined : onlyChangedScript(input);
  if (!script) return { script, onlyChanged: input.options.onlyChanged };
  const scripts = input.packageJson?.scripts;
  const globs = chromaticFlags(scripts?.[script], scripts, input.packageManager)
    .filter((flags) => /--only-changed(?!=false)(?=[\s=]|$)/.test(flags))
    .map((flags) => scriptBranches(flags));
  const branch = input.options.branchName || input.branch;
  return {
    script,
    onlyChanged: globs.includes(undefined)
      ? true
      : (globs.find((glob) => !offBranch(branch, glob)) ?? globs[0]),
  };
};

// The branch name or glob a script passes to --only-changed, such as release/* in
// `chromatic --only-changed=release/*`, or none when it turns TurboSnap on everywhere.
const scriptBranches = (command = '') => {
  const value = /--only-changed(?:=|\s+(?![-&|;]))(["']?)([^\s"']+)\1/.exec(command)?.[2];
  return value === 'true' ? undefined : value;
};

// Whether TurboSnap is only on for other branches than this one.
const offBranch = (branch?: string, branches?: string) =>
  !!branch && !!branches && !decideBranchOptions({ onlyChanged: branches }, branch).onlyChanged;

// When Chromatic says the project is React Native, its build is one, so a fix that only a React
// Native build needs applies. Otherwise React Native is a guess from local files, which can't tell
// which Chromatic project a package publishes to, so the fix asks first and --yes and init never
// rewrite a web Storybook's config on a wrong guess.
const askingReactNative = (input: DoctorInput, fix: Fix | undefined, change: string) =>
  input.projectLookup?.isReactNativeApp
    ? fix
    : withQuestion(
        fix,
        `Does Chromatic build this package as React Native Storybook? If so, ${change}. A web Storybook build doesn't need this.`
      );

// Removing it would break externals, untraced and traceChanged, which need it.
const removeFix = (input: DoctorInput) =>
  needsOnlyChanged(input)
    ? undefined
    : askingReactNative(
        input,
        configFix(
          input,
          'onlyChanged',
          'onlyChanged.remove',
          'Remove onlyChanged from the config file',
          (json) => {
            delete json.onlyChanged;
          }
        ),
        'its build fails with TurboSnap'
      );

/**
 * A React Native Storybook with no main config where the build reads it. Without
 * storybookConfigDir that's .rnstorybook, so one in .storybook, from before Storybook 9, is
 * pointed at.
 */
export function reactNativeNoStorybookCheck(input: DoctorInput): Check {
  const missing = {
    group: 'Loading' as const,
    status: 'fail' as const,
    title: `No Storybook found at ${relativeOrDot(input.cwd, input.storybookConfigDirectory)}`,
  };
  if (input.options.storybookConfigDir !== undefined) {
    return { ...missing, detail: 'Point storybookConfigDir at the folder with main.ts.' };
  }
  const detail = 'React Native builds read .rnstorybook unless storybookConfigDir names another.';
  if (!findMainConfig(path.join(input.cwd, '.storybook'))) return { ...missing, detail };
  return {
    ...missing,
    detail: `${detail} This project's is in .storybook.`,
    fix: askingReactNative(
      input,
      configFix(
        input,
        'storybookConfigDir',
        'storybookConfigDir.set',
        'Set storybookConfigDir to .storybook',
        (json) => {
          json.storybookConfigDir = '.storybook';
        },
        { adds: true }
      ),
      'it reads .rnstorybook unless storybookConfigDir names another folder'
    ),
  };
}

/**
 * Whether Chromatic's setting for the project and the local files and options agree on React
 * Native, such as an Expo app whose project token is for a web Storybook project.
 *
 * @param input What loadDoctorInput read, with the token's lookup when doctor made one.
 *
 * @returns A warning when they don't, else nothing.
 */
export function reactNativeProjectCheck(input: DoctorInput): Check[] {
  const fromProject = input.projectLookup?.isReactNativeApp;
  if (fromProject === undefined || fromProject === input.reactNativeGuess) return [];
  return [
    {
      group: 'Loading',
      status: 'warn',
      title: fromProject
        ? 'Chromatic builds this project as a React Native app'
        : "Chromatic builds this project as a web Storybook, but it's set up for React Native",
      detail: fromProject
        ? "The Storybook config or build options here are a web Storybook's. Doctor checks it as the React Native build reads it, and its fixes apply. If this package is a web Storybook, use its own project's token."
        : "Doctor checks it as the web build reads it. If this package is a React Native app, use its own project's token, or ask Chromatic to set the project up for React Native.",
    },
  ];
}
