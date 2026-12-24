import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';

import { isDirectory } from '../../node-src/lib/pathKind';
import type { Check } from './checks';
import {
  ARCHIVE_DIRECTORIES,
  findTestConfig,
  FRAMEWORK_NAMES,
  TEST_FRAMEWORKS,
  type TestFramework,
} from './detect';
import type { DoctorInput } from './doctorInput';
import { relativeOrDot } from './shared';

// The same folder under another name, such as a test-results symlink, counts too.
const sameFolder = (a: string, b: string) =>
  a === b || (isDirectory(a) && isDirectory(b) && realpathSync(a) === realpathSync(b));

/**
 * Where a Vitest, Playwright or Cypress project's tests run. Each writes its archives next to its
 * config, and `chromatic --<framework>` reads them from the folder it runs in, so a config in a
 * folder above, such as the repository root, only works when Chromatic runs there too, or when
 * CHROMATIC_ARCHIVE_LOCATION points at the archives. Vitest also names files from its own folder,
 * which storybookBaseDir must match for TurboSnap.
 *
 * @returns The check, or none for a Storybook project.
 */
export function testConfigChecks(input: DoctorInput): Check[] {
  const { onlyChanged, playwright, cypress } = input.options;
  // The framework is set, and E2E tests that don't set onlyChanged have none to remove.
  const inPlace = [
    ...TEST_FRAMEWORKS.filter((f) => input.options[f]).map((f) => `${f}.enable`),
    ...((playwright || cypress) && !onlyChanged ? ['onlyChanged.remove'] : []),
  ];
  return archiveChecks(input).map((check) => ({ ...check, inPlace }));
}

function archiveChecks(input: DoctorInput): Check[] {
  const framework = TEST_FRAMEWORKS.find((f) => input.options[f]);
  if (!framework) return [];
  const { cwd, gitRoot } = input;
  const name = FRAMEWORK_NAMES[framework];
  const config = findTestConfig(framework, cwd, gitRoot);
  if (!config) {
    return [
      {
        group: 'Loading',
        status: 'fail',
        title: `No ${name} config found here or above`,
        detail: `Chromatic uploads the archives ${name} captures, so the tests need a config with Chromatic's plugin in this folder or one above it.`,
      },
    ];
  }
  const runsFrom = path.dirname(config);
  const archives = path.join(runsFrom, ARCHIVE_DIRECTORIES[framework]);
  const location = input.environment.CHROMATIC_ARCHIVE_LOCATION;
  // The tests create a missing folder; a file there leaves the build no archives to read.
  const locationPath = location === undefined ? undefined : path.resolve(cwd, location);
  // eslint-disable-next-line no-restricted-syntax -- The tests create a missing folder, so only something else at the path is a problem, which isDirectory() alone can't tell from nothing.
  if (locationPath && existsSync(locationPath) && !isDirectory(locationPath)) {
    return [
      {
        group: 'Loading',
        status: 'fail',
        title: `CHROMATIC_ARCHIVE_LOCATION ${location} isn't a folder`,
        detail: `It must name the folder ${name} writes its test results to, such as ${relativeOrDot(cwd, archives)}. Chromatic reads the archives from inside it.`,
      },
    ];
  }
  if (runsFrom === cwd) {
    return [
      {
        group: 'Loading',
        status: 'pass',
        title: `Found ${name} config at ${path.basename(config)}`,
      },
    ];
  }
  return [runsAboveCheck(input, framework, config)];
}

/**
 * The check for tests whose config is in a folder above, so they write their archives there.
 *
 * @param input What loadDoctorInput read.
 * @param framework The test framework the build runs.
 * @param config The framework's config file.
 *
 * @returns The check.
 */
function runsAboveCheck(input: DoctorInput, framework: TestFramework, config: string): Check {
  const { cwd, gitRoot } = input;
  const name = FRAMEWORK_NAMES[framework];
  const runsFrom = path.dirname(config);
  const where =
    runsFrom === gitRoot ? 'the repository root' : relativeOrDot(gitRoot ?? cwd, runsFrom);
  const needed = settingsForArchivesAbove(input, framework, runsFrom);
  if (needed.length === 0) {
    return {
      group: 'Loading',
      status: 'pass',
      title: `${name} runs from ${where}, and CHROMATIC_ARCHIVE_LOCATION points at its archives`,
    };
  }
  return {
    group: 'Loading',
    status: 'fail',
    title: `${name} runs from ${where}, so its archives are there; run Chromatic from ${where}`,
    detail: `Its config is ${relativeOrDot(cwd, config)}, and a build from here looks for archives in ${ARCHIVE_DIRECTORIES[framework]}. To run Chromatic from here instead, set ${needed.join(' and ')}${input.environment.CHROMATIC_ARCHIVE_LOCATION === undefined ? '; if CI already sets CHROMATIC_ARCHIVE_LOCATION, set it here too to check it' : ''}.`,
  };
}

/**
 * What a build from here needs set to read archives written in a folder above: the archives'
 * location, and for Vitest, storybookBaseDir at the folder it names files from.
 *
 * @param input What loadDoctorInput read.
 * @param framework The test framework the build runs.
 * @param runsFrom The folder the tests run from.
 *
 * @returns Each setting as it would be written, or none when both are set.
 */
function settingsForArchivesAbove(input: DoctorInput, framework: TestFramework, runsFrom: string) {
  const { cwd, gitRoot } = input;
  const archives = path.join(runsFrom, ARCHIVE_DIRECTORIES[framework]);
  const location = input.environment.CHROMATIC_ARCHIVE_LOCATION;
  const found = location !== undefined && sameFolder(path.resolve(cwd, location), archives);
  const { storybookBaseDir } = input.options;
  // Without storybookBaseDir, a build names files from the folder it runs in.
  const baseDirectory =
    storybookBaseDir === undefined ? cwd : path.resolve(gitRoot ?? cwd, storybookBaseDir);
  const baseDirectoryOk = framework !== 'vitest' || baseDirectory === runsFrom;
  return [
    ...(found ? [] : [`CHROMATIC_ARCHIVE_LOCATION=${relativeOrDot(cwd, archives)}`]),
    ...(baseDirectoryOk
      ? []
      : [`"storybookBaseDir": "${relativeOrDot(gitRoot ?? cwd, runsFrom)}"`]),
  ];
}
