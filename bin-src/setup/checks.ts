import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { isDirectory, isFile } from '../../node-src/lib/pathKind';
import { findBuildScriptName, findMainConfig } from '../../node-src/storybook';
import pkg from '../../package.json';
import { cliVersionChecks } from './cliVersion';
import { E2E_CONFIG, Framework, FRAMEWORK_NAMES } from './detect';
import { configFix, DoctorInput, optionName } from './doctorInput';
import { packageJsonEdit } from './fixes';
import { projectIdCheck } from './projectId';
import {
  reactNativeNoStorybookCheck,
  reactNativeProjectCheck,
  reactNativeVersionCheck,
} from './reactNativeChecks';
import { relativeOrDot } from './shared';
import type { StorybookBuildTarget } from './storybookBuild';
import { testConfigChecks } from './testConfigChecks';
import { valueChecks } from './valueChecks';

// An info line reports something without judging it, and isn't counted.
type Status = 'pass' | 'warn' | 'fail' | 'info';
export type Group = 'Loading' | 'Values' | 'Environment';

export interface Fix {
  /**
   * Names the fix for --apply, such as "buildScript.add". Stable across releases and unique
   * within a project; a fix that can repeat adds the value it's about.
   */
  id: string;
  /**
   * Another ID --apply takes for this fix, such as chromatic.update for whichever update --yes
   * would pick, so a script can name it without knowing which versions are newer.
   */
  alias?: string;
  /** What --fix will do, in one line. */
  summary: string;
  /** The file it changes and its new content. */
  edits: { file: string; content: string }[];
  /** Values the preview must never show, such as a token the fix moves. */
  secrets?: string[];
  /**
   * Asked in place of "Apply this fix?" when the fix is only right if the answer is yes, such as
   * how CI runs Chromatic, which doctor can't see. --yes can't answer it, so it skips the fix.
   */
  question?: string;
  /**
   * Whether the fix changes dependencies in package.json. After the fixes, doctor runs the
   * project's install once, so a CI that installs with a frozen lockfile doesn't fail on them.
   */
  install?: boolean;
  /**
   * Other versions of this fix, such as updates to different chromatic versions. In a terminal,
   * doctor shows their warnings and asks which one to apply, if any. --yes applies this fix.
   */
  choices?: FixChoice[];
  /**
   * Files to pick from, by folder, for a fix whose files doctor can't choose for the user. In a
   * terminal, doctor asks for folders, starting with the ticked ones, then optionally files, and
   * applies `fixFor` the picked files. The fix's own edits are for the folders that start ticked.
   */
  pick?: FilePick;
}

/** The folders a fix's files are in, and the fix for the files the user picks. */
export interface FilePick {
  /** Asked above the folders, such as which ones Storybook reads. */
  message: string;
  folders: { folder: string; files: string[]; ticked: boolean }[];
  fixFor: (files: string[]) => Fix | undefined;
}

/** One version of a fix the user can pick. */
export interface FixChoice {
  /** Names the choice for scripts, such as major. */
  key: string;
  /** What picking it does, such as "Major update to 19.0.0". */
  label: string;
  /** Shown before the choice, such as a link to release notes. */
  warning?: string;
  fix: Fix;
}

/**
 * The IDs --apply takes for a fix: its alias, its own, and its choices'.
 *
 * @param fix The fix.
 *
 * @returns The IDs, without repeats.
 */
export const fixIds = (fix: Fix) => [
  ...new Set([
    ...(fix.alias ? [fix.alias] : []),
    fix.id,
    ...(fix.choices ?? []).map((choice) => choice.fix.id),
  ]),
];

export interface Check {
  group: Group;
  status: Status;
  title: string;
  detail?: string;
  fix?: Fix;
  /**
   * IDs of fixes whose change is already in place here, such as buildScript.add once the build
   * script exists. --apply naming one again applies nothing and doesn't fail.
   */
  inPlace?: string[];
  /** How to make the stats file this check needs, which the unseen-file fix needs too. */
  statsHint?: string;
  /** How doctor can build the missing stats file itself; see `withStorybookBuild`. */
  storybookBuild?: StorybookBuildTarget;
}

function loadingChecks(input: DoctorInput, configError?: string): Check[] {
  const { cwd, packageJson, packageJsonPath } = input;
  const checks: Check[] = [];
  const at = (file: string) => relativeOrDot(cwd, file);

  if (configError) {
    checks.push({
      group: 'Loading',
      status: 'fail',
      title: 'Config file has errors',
      detail: configError,
    });
  } else if (input.configFile) {
    const outside = path.dirname(input.configFile) !== cwd;
    checks.push({ group: 'Loading', status: 'pass', title: `Read ${at(input.configFile)}` });
    if (outside) {
      checks.push({
        group: 'Loading',
        status: 'warn',
        title: 'Config file is in another directory',
        detail: `Only its options are read from there. The build script, Storybook and paths still resolve from ${at(cwd) === '.' ? 'this directory' : at(cwd)}.\nRun Chromatic from ${relativeOrDot(cwd, path.dirname(input.configFile))} instead (workingDir in the GitHub Action).`,
      });
    }
  } else {
    checks.push({
      group: 'Loading',
      status: 'pass',
      title: 'No config file; using flags and defaults',
    });
  }

  if (!packageJson || !packageJsonPath) {
    checks.push({ group: 'Loading', status: 'fail', title: 'No package.json found' });
    return checks;
  }

  const deps = { ...packageJson.dependencies, ...packageJson.devDependencies };
  checks.push(
    deps.chromatic
      ? {
          group: 'Loading',
          status: 'pass',
          title: `chromatic ${deps.chromatic} is a dependency`,
          inPlace: ['chromatic.addDependency'],
        }
      : {
          group: 'Loading',
          status: 'warn',
          title: 'chromatic is not a dependency',
          detail: `npx downloads the latest release on every run. Pin it with your package manager.${
            input.chromaticVersion === pkg.version
              ? ''
              : ` ${pkg.version} is newer than your package manager's minimum release age allows, so the fix adds ${input.chromaticVersion}.`
          }`,
          fix: {
            id: 'chromatic.addDependency',
            summary: `Add chromatic ^${input.chromaticVersion} to devDependencies and install it`,
            install: true,
            edits: [
              packageJsonEdit(packageJsonPath, (json) => {
                json.devDependencies = {
                  ...json.devDependencies,
                  chromatic: `^${input.chromaticVersion}`,
                };
              }),
            ],
          },
        },
    ...cliVersionChecks(input.cliVersions, deps.chromatic, packageJsonPath)
  );

  return [...checks, ...storybookChecks(input, deps), ...testConfigChecks(input)];
}

/**
 * The Storybook a build would read: the prebuilt directory, or the config directory, version and
 * build script. E2E builds read none of these.
 *
 * @param input What loadDoctorInput read.
 * @param deps The project's dependencies, for the Storybook version.
 *
 * @returns One result per check.
 */
function storybookChecks(input: DoctorInput, deps: Record<string, string>): Check[] {
  const { cwd, options, packageJson, packageJsonPath } = input;
  if (options.playwright || options.cypress || options.vitest || !packageJson || !packageJsonPath)
    return [];
  const checks: Check[] = [...reactNativeProjectCheck(input)];
  // A React Native build checks the installed version even when it uploads a prebuilt app.
  if (input.reactNative) checks.push(reactNativeVersionCheck(input, deps));
  // A prebuilt Storybook is uploaded as it is, so the build reads no Storybook source. A React
  // Native one without manifest.json is the exception: the build generates it from the config.
  // No fix either way: CI may build the folder before it runs Chromatic.
  const prebuilt = options.storybookBuildDir;
  if (prebuilt) {
    checks.push(prebuiltCheck(input, prebuilt));
    const manifest = path.resolve(cwd, prebuilt, 'manifest.json');
    // eslint-disable-next-line no-restricted-syntax -- Matches the build, which skips generating manifest.json when anything is there (node-src/tasks/build/index.ts).
    if (!input.reactNative || existsSync(manifest)) return checks;
  }
  return [...checks, ...storybookSourceChecks(input, deps, packageJsonPath, packageJson)];
}

/**
 * The Storybook source a build reads: the config directory, and unless it's React Native, which
 * runs the app's own build, the Storybook version and the build script.
 *
 * @param input What loadDoctorInput read.
 * @param deps The project's dependencies, for the Storybook version.
 * @param packageJsonPath The project's package.json.
 * @param packageJson What it holds.
 *
 * @returns One result per check.
 */
function storybookSourceChecks(
  input: DoctorInput,
  deps: Record<string, string>,
  packageJsonPath: string,
  packageJson: Record<string, any>
): Check[] {
  const { cwd, options } = input;
  const checks: Check[] = [];
  const at = (file: string) => relativeOrDot(cwd, file);
  const configDirectory = input.storybookConfigDirectory;
  const main = findMainConfig(configDirectory);
  if (main) {
    checks.push({
      group: 'Loading',
      status: 'pass',
      title: `Found Storybook at ${at(path.join(configDirectory, main))}`,
    });
  } else if (options.storybookConfigDir === undefined || isDirectory(configDirectory)) {
    checks.push(input.reactNative ? reactNativeNoStorybookCheck(input) : noStorybookCheck(input));
  }
  // A storybookConfigDir that's missing or a file is reported once, with the other option values.

  // A React Native build runs the app's own build, not a Storybook build script.
  if (input.reactNative) return checks;

  const storybookVersion = deps.storybook;
  if (main) {
    checks.push(
      storybookVersion
        ? { group: 'Loading', status: 'pass', title: `Storybook ${storybookVersion}` }
        : {
            group: 'Loading',
            status: 'warn',
            title: 'Storybook version not found',
            detail: `"storybook" is not a dependency in ${at(packageJsonPath)}.`,
          }
    );
  }

  if (!options.buildCommand) {
    checks.push(buildScriptCheck(input, packageJsonPath, packageJson, !!main));
  }

  return checks;
}

function prebuiltCheck(input: DoctorInput, folder: string): Check {
  const what = input.reactNative ? 'app' : 'Storybook';
  const absolute = path.resolve(input.cwd, folder);
  if (!input.buildDirectoryError) {
    return { group: 'Loading', status: 'pass', title: `Uploads the ${what} built in ${folder}` };
  }
  // eslint-disable-next-line no-restricted-syntax -- isDirectory() reads a file and nothing alike, and doctor reports a file at the build folder as "isn't a folder", not missing.
  if (existsSync(absolute)) {
    const isFolder = isDirectory(absolute);
    return {
      group: 'Loading',
      status: 'fail',
      title: `${optionName(input, 'storybookBuildDir')} ${folder} isn't ${isFolder ? `${input.reactNative ? 'an' : 'a'} ${what} build` : 'a folder'}`,
      detail: isFolder
        ? input.buildDirectoryError
        : `Point it at ${input.reactNative ? 'the app' : 'Storybook'}'s build folder.`,
    };
  }
  return {
    group: 'Loading',
    status: 'warn',
    title: `${optionName(input, 'storybookBuildDir')} ${folder} hasn't been built here`,
    detail: input.reactNative
      ? 'Build the app into it with chromatic react-native-build before Chromatic runs, as CI must.'
      : 'Build Storybook into it before Chromatic runs, as CI must.',
  };
}

function noStorybookCheck(input: DoctorInput): Check {
  const missing = {
    group: 'Loading' as const,
    status: 'fail' as const,
    title: `No Storybook found at ${relativeOrDot(input.cwd, input.storybookConfigDirectory)}`,
  };
  // An E2E project that doesn't say so in its options gets built as a Storybook, and fails.
  const found = [
    ...new Set(
      readdirSync(input.cwd)
        .map((file) => file.match(E2E_CONFIG)?.[2] as Framework | undefined)
        .filter((framework) => framework !== undefined)
    ),
  ];
  // With two test configs here, which one Chromatic should run is the user's call.
  const e2e = found.length === 1 ? found[0] : undefined;
  if (found.length > 1) {
    return {
      ...missing,
      detail: `This folder has ${found.map((f) => FRAMEWORK_NAMES[f]).join(' and ')} configs, but nothing sets which one Chromatic runs, so it tries to build a Storybook. Set one of ${found.map((f) => `"${f}": true`).join(', ')}.`,
    };
  }
  if (!e2e) {
    return {
      ...missing,
      detail: 'Run Chromatic from the package that contains .storybook, or set storybookConfigDir.',
    };
  }
  return {
    ...missing,
    detail: `This looks like a ${FRAMEWORK_NAMES[e2e]} project, but nothing sets "${e2e}": true, so Chromatic tries to build a Storybook.`,
    fix: configFix(
      input,
      e2e,
      `${e2e}.enable`,
      `Set "${e2e}": true in the config file`,
      (json) => {
        json[e2e] = true;
      },
      { adds: true }
    ),
  };
}

function buildScriptCheck(
  input: DoctorInput,
  packageJsonPath: string,
  packageJson: Record<string, any>,
  hasStorybook: boolean
): Check {
  const scripts: Record<string, string> = packageJson.scripts ?? {};
  const scriptName = findBuildScriptName(scripts, input.options.buildScriptName);
  if (scripts[scriptName]) {
    return {
      group: 'Loading',
      status: 'pass',
      title: `Builds Storybook with the "${scriptName}" script`,
      inPlace: ['buildScript.add', 'buildScriptName.set'],
    };
  }
  // A script under another name may already build Storybook, such as "build:storybook".
  const other = Object.keys(scripts).find(
    (name) => name !== 'chromatic' && /\b(storybook build|build-storybook)\b/.test(scripts[name])
  );
  const missing = {
    group: 'Loading' as const,
    status: 'fail' as const,
    title: `No "${scriptName}" script in ${relativeOrDot(input.cwd, packageJsonPath)}`,
  };
  const fromScript = input.sources.buildScriptName === 'packageScript';
  const namedBy = fromScript ? `${optionName(input, 'buildScriptName')} names it. ` : '';
  if (other) {
    return {
      ...missing,
      detail: `${namedBy}The "${other}" script builds Storybook. Point ${fromScript ? '--build-script-name' : 'buildScriptName'} at it.`,
      fix: configFix(
        input,
        'buildScriptName',
        'buildScriptName.set',
        `Set buildScriptName to "${other}"`,
        (json) => {
          json.buildScriptName = other;
        },
        { adds: true }
      ),
    };
  }
  return {
    ...missing,
    detail: `${namedBy}Chromatic runs this script to build Storybook.`,
    // storybook init adds the same script.
    fix: hasStorybook
      ? {
          id: 'buildScript.add',
          summary: `Add "${scriptName}": "storybook build" to package.json`,
          edits: [
            packageJsonEdit(packageJsonPath, (json) => {
              json.scripts = { ...json.scripts, [scriptName]: 'storybook build' };
            }),
          ],
        }
      : undefined,
  };
}

function environmentChecks(input: DoctorInput): Check[] {
  const { gitRoot } = input;
  const checks: Check[] = [];
  if (!gitRoot) {
    return [
      {
        group: 'Environment',
        status: 'fail',
        title: 'Not a git repository',
        detail: 'Chromatic needs git history to pick baselines.',
      },
    ];
  }

  const shallow = isFile(path.join(gitRoot, '.git', 'shallow'));
  checks.push(
    shallow
      ? {
          group: 'Environment',
          status: 'warn',
          title: 'This clone is shallow',
          detail: 'TurboSnap and baselines need full history. Fetch it with git fetch --unshallow.',
        }
      : { group: 'Environment', status: 'pass', title: 'Full git history' }
  );

  const inPlace = input.configKeys.has('projectToken') ? [] : ['projectToken.moveToEnv'];
  // Options are empty when the config or the options don't load, so also read the environment.
  if (input.options.projectToken || input.environment.CHROMATIC_PROJECT_TOKEN) {
    checks.push({ group: 'Environment', status: 'pass', title: 'Project token is set', inPlace });
  } else {
    checks.push({
      group: 'Environment',
      status: 'warn',
      title: 'No project token in this environment',
      inPlace,
      // Doctor doesn't read CI, so it can't tell whether CI sets the token.
      detail:
        "Doctor doesn't read your CI. If CI sets CHROMATIC_PROJECT_TOKEN or passes --project-token, builds there are fine. To run Chromatic here, set CHROMATIC_PROJECT_TOKEN, or put it in a gitignored .env.",
    });
  }

  return checks;
}

/**
 * Runs every check doctor knows, in Storybook doctor's order: can the config load, are its values
 * right, then the environment around it.
 *
 * @param input What loadDoctorInput read.
 * @param configError The config file error, if it failed to load.
 * @param optionsError Why the options don't work together, if they don't.
 *
 * @returns One result per check.
 */
export async function runChecks(
  input: DoctorInput,
  configError?: string,
  optionsError?: string
): Promise<Check[]> {
  const checks = [
    ...loadingChecks(input, configError),
    ...(optionsError
      ? [
          {
            group: 'Values' as const,
            status: 'fail' as const,
            title: "These options don't work together",
            detail: optionsError,
          },
        ]
      : []),
    ...(configError || optionsError ? [] : await valueChecks(input)),
    ...environmentChecks(input),
    // Without the config, or with options that don't load, there's no projectId to check.
    ...(configError || optionsError ? [] : [projectIdCheck(input)]),
  ];
  // A fix would rewrite a config file that failed to load and lose what's in it.
  return configError ? checks.map(({ fix: _fix, ...check }) => check) : checks;
}
