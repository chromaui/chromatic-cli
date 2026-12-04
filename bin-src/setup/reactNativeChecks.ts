import path from 'node:path';

import semver from 'semver';

import { MINIMUM_STORYBOOK_REACT_NATIVE_VERSION } from '../../node-src/lib/react-native/constants';
import type { Check } from './checks';
import { findMainFile } from './checks';
import { configFix, DoctorInput } from './doctorInput';
import { relativeOrDot } from './shared';

/**
 * The declared `@storybook/react-native` against the oldest version a build accepts.
 *
 * @param deps The project's dependencies.
 * @param packageJson The package.json, as shown to the user.
 *
 * @returns The check.
 */
export function reactNativeVersionCheck(deps: Record<string, string>, packageJson: string): Check {
  const declared = deps['@storybook/react-native'];
  if (!declared) {
    return {
      group: 'Loading',
      status: 'warn',
      title: 'React Native Storybook version not found',
      detail: `"@storybook/react-native" is not a dependency in ${packageJson}.`,
    };
  }
  // A range the build can't compare, such as a tag or workspace:*, passes as the build lets it.
  const lowest = semver.validRange(declared) ? semver.minVersion(declared) : undefined;
  if (lowest && semver.lt(lowest, MINIMUM_STORYBOOK_REACT_NATIVE_VERSION)) {
    return {
      group: 'Loading',
      status: 'fail',
      title: `@storybook/react-native ${declared} is older than ${MINIMUM_STORYBOOK_REACT_NATIVE_VERSION}`,
      detail: `Chromatic builds React Native Storybook ${MINIMUM_STORYBOOK_REACT_NATIVE_VERSION} and later, and fails on older versions.`,
    };
  }
  return { group: 'Loading', status: 'pass', title: `React Native Storybook ${declared}` };
}

/**
 * A React Native Storybook with no main config where the build reads it. Without
 * storybookConfigDir that's .rnstorybook, so one in .storybook, from before Storybook 9, is
 * pointed at.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The check.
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
  if (!findMainFile(path.join(input.cwd, '.storybook'))) return { ...missing, detail };
  return {
    ...missing,
    detail: `${detail} This project's is in .storybook.`,
    fix: configFix(
      input,
      'storybookConfigDir',
      'storybookConfigDir.set',
      'Set storybookConfigDir to .storybook',
      (json) => {
        json.storybookConfigDir = '.storybook';
      },
      { adds: true }
    ),
  };
}
