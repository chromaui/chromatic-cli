import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { findBuildScriptName } from '../../node-src/lib/getOptions';
import { resolveOnlyChanged } from '../../node-src/lib/turbosnap/onlyChanged';
import type { Check, Fix } from './checks';
import { matchesBranch } from './checks';
import { findTestConfig, isDirectory } from './detect';
import { configFix, DoctorInput } from './doctorInput';
import { globChecks } from './globChecks';
import { relativeOrDot, tokenEnvironmentEdits } from './shared';

/**
 * Finds a package script that turns TurboSnap off outside the config file.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The script's name, or undefined.
 */
function onlyChangedOffScript(input: DoctorInput) {
  const scripts: Record<string, string> = input.packageJson?.scripts ?? {};
  return Object.keys(scripts).find(
    (name) =>
      /\bchromatic\b/.test(scripts[name]) &&
      // `--no-only-changed <branch>` only turns it off on that branch.
      /--(?:no-only-changed(?!\s+[^\s&|;-])|only-changed=false)(?=\s|$)/.test(scripts[name])
  );
}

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

const VITEST_CONFIG = /^vite(?:st)?\.config\.[cm]?[jt]s$/;

/**
 * Whether the Vitest config sets chromaticPlugin's turboSnap option, without which the tests write
 * nothing for TurboSnap to read and a build with onlyChanged fails.
 *
 * @param cwd The project's directory.
 *
 * @returns The config file that calls chromaticPlugin, and true or false when its options say.
 * Only the file when doctor can't tell, such as when the options are in a variable; no file when
 * there's no Vitest config.
 */
function vitestTurboSnap(cwd: string) {
  const files = readdirSync(cwd)
    .filter((name) => VITEST_CONFIG.test(name))
    .sort()
    .reverse();
  for (const file of files) {
    const text = readFileSync(path.join(cwd, file), 'utf8');
    // Only options written out in full say; chromaticPlugin(options) is read on the next file.
    const call = /chromaticPlugin\(\s*(\{[^{}]*\})?\s*\)/.exec(text);
    if (!call) continue;
    const [, options = '{}'] = call;
    // A comment or a spread can hide or override turboSnap.
    if (/\/\/|\/\*|\.\.\./.test(options)) return { file };
    const value = /\bturboSnap\b\s*(?::([^,}]*))?/.exec(options);
    if (!value) return { file, turboSnap: false };
    // Shorthand, a variable or an expression, such as isCI, which only CI knows.
    const literal = (value[1] || '').trim();
    if (literal !== 'true' && literal !== 'false') return { file };
    return { file, turboSnap: literal === 'true' };
  }
  return { file: files[0] };
}

// The folder Vitest runs from, which may be above the project, such as a repo-root config with
// test.projects.
const vitestFolder = (input: DoctorInput) =>
  path.dirname(findTestConfig('vitest', input.cwd, input.gitRoot) ?? path.join(input.cwd, '-'));

/**
 * The fix that turns TurboSnap on for Vitest, which stays off until onlyChanged is set. It's
 * offered only when the tests write what TurboSnap reads.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The fix, with a question when doctor can't tell; undefined when chromaticPlugin doesn't
 * set turboSnap: true or there's no Vitest config.
 */
function vitestTurnOnFix(input: DoctorInput) {
  const { file, turboSnap } = vitestTurboSnap(vitestFolder(input));
  if (!file || turboSnap === false) return undefined;
  const fix = configFix(
    input,
    'onlyChanged',
    'onlyChanged.enable',
    'Turn on TurboSnap with "onlyChanged": true',
    (json) => {
      json.onlyChanged = true;
    },
    { adds: true }
  );
  return turboSnap
    ? fix
    : withQuestion(fix, 'Does chromaticPlugin in your Vitest config set turboSnap: true?');
}

/**
 * Whether the Storybook a build reads will have the stats file TurboSnap reads.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns True when Chromatic builds Storybook itself, or the build script passes --stats-json.
 */
function hasStatsFile(input: DoctorInput) {
  if (!input.prebuilt) return true;
  const scripts: Record<string, string> = input.packageJson?.scripts ?? {};
  const script = scripts[findBuildScriptName(scripts, input.options.buildScriptName)] ?? '';
  return /--(?:webpack-)?stats-json\b/.test(script);
}

/**
 * What a Vitest project needs before TurboSnap can work, when its config says it's missing.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The sentence for the check's detail, or an empty string.
 */
function vitestPluginNote(input: DoctorInput) {
  if (!input.options.vitest) return '';
  const { file, turboSnap } = vitestTurboSnap(vitestFolder(input));
  return turboSnap === false
    ? `chromaticPlugin in ${file} doesn't set turboSnap: true, so the tests write nothing for TurboSnap to read and a build with onlyChanged fails. Add turboSnap: true to it.`
    : '';
}

// externals, untraced and traceChanged need onlyChanged, so a fix that turns it off would break
// the options.
// As getOptions does: an empty list counts as set.
const needsOnlyChanged = ({ options }: DoctorInput) =>
  !!(options.externals || options.untraced || options.traceChanged);

// eslint-disable-next-line complexity -- prototype; split into smaller steps if this ships
function onlyChangedChecks(input: DoctorInput): Check[] {
  const { onlyChanged, playwright, cypress } = input.options;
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
  if (input.options.vitest && onlyChanged === undefined) {
    const note = vitestPluginNote(input);
    return [
      {
        group: 'Values',
        status: 'warn',
        title: 'TurboSnap is off for Vitest until you turn it on',
        detail: `Set "onlyChanged": true to test only what your changes affect.${note ? ` ${note}` : ''}`,
        fix: vitestTurnOnFix(input),
      },
    ];
  }
  // Named stories or a custom build command leave TurboSnap off, as a build does.
  if (resolveOnlyChanged(input.options) === false && onlyChanged === undefined) {
    return [
      input.options.onlyStoryFiles || input.options.onlyStoryNames
        ? {
            group: 'Values',
            status: 'pass',
            title: 'TurboSnap is off, because the build names its stories',
            detail: 'onlyStoryFiles or onlyStoryNames picks the stories to test instead.',
          }
        : {
            group: 'Values',
            status: 'pass',
            title: 'TurboSnap is off, because a custom build command builds the Storybook',
            detail:
              'Set "onlyChanged": true to turn it on; Chromatic then adds the stats flag to your build command.',
            fix: configFix(
              input,
              'onlyChanged',
              'onlyChanged.enable',
              'Turn on TurboSnap with "onlyChanged": true',
              (json) => {
                json.onlyChanged = true;
              },
              { adds: true }
            ),
          },
    ];
  }
  // The config file and flags don't say; a script may still turn it off.
  const script = onlyChanged === undefined ? onlyChangedOffScript(input) : undefined;
  if (onlyChanged === false || script) {
    return [
      {
        group: 'Values',
        status: 'warn',
        title: script ? `The "${script}" script turns TurboSnap off` : 'TurboSnap is off',
        // Leave an explicit false alone; that's a choice, not a gap.
        ...(onlyChanged === false && { inPlace: ['onlyChanged.setBoolean'] }),
        detail: `${script ? 'It passes --no-only-changed' : '"onlyChanged" is false'}, so every build captures every ${input.options.vitest ? 'test' : 'story'}.`,
      },
    ];
  }
  if (typeof onlyChanged === 'string') {
    const trimmed = onlyChanged.trim().replace(/,$/, '');
    if (['true', 'false'].includes(trimmed)) {
      return [
        {
          group: 'Values',
          status: 'fail',
          title: `onlyChanged is the text "${onlyChanged}", not ${trimmed}`,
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
    if (input.branch && !matchesBranch(input.branch, onlyChanged)) {
      return [
        {
          group: 'Values',
          status: 'warn',
          title: `TurboSnap is off on this branch`,
          detail: `onlyChanged is "${onlyChanged}", which doesn't match the branch "${input.branch}".`,
        },
      ];
    }
  }
  const { noOnlyChanged } = input.options;
  if (noOnlyChanged && input.branch && matchesBranch(input.branch, noOnlyChanged)) {
    return [
      {
        group: 'Values',
        status: 'warn',
        title: `TurboSnap is off on this branch`,
        detail: `--no-only-changed is "${noOnlyChanged}", which matches the branch "${input.branch}".`,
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
  // On by default, a prebuilt Storybook without the stats file warns and captures every story.
  if (byDefault && !hasStatsFile(input)) {
    return [
      {
        group: 'Values',
        status: 'warn',
        title: 'TurboSnap is on by default, but may have no stats file to read',
        detail:
          'Builds upload a prebuilt Storybook (--storybook-build-dir). Build it with --stats-json, or each build warns and captures every story.',
        inPlace: ['onlyChanged.enable', 'onlyChanged.setBoolean'],
      },
    ];
  }
  return [
    {
      group: 'Values',
      status: 'pass',
      title: byDefault ? 'TurboSnap is on by default' : 'TurboSnap is on',
      // onlyChanged.enable stays a no-op, so a command that names it keeps working.
      inPlace: ['onlyChanged.enable', 'onlyChanged.setBoolean'],
    },
  ];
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
        title: `storybookConfigDir ${value} exists`,
        inPlace: ['storybookConfigDir.rebase'],
      },
    ];
  }
  if (existsSync(input.storybookConfigDirectory)) {
    return [
      {
        group: 'Values',
        status: 'fail',
        title: `storybookConfigDir ${value} isn't a folder`,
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
      title: `storybookConfigDir ${value} doesn't exist`,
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
        title: `storybookBaseDir ${value} ${existsSync(folder) ? "isn't a folder" : "doesn't exist"}`,
        detail: 'It is relative to the repository root.',
      },
    ];
  }
  // Naming this project's own package is correct: redundant when CI runs Chromatic from here,
  // and the only thing that points TurboSnap at the package when CI runs it from the root.
  return [{ group: 'Values', status: 'pass', title: `storybookBaseDir ${value} exists` }];
}

function buildDirectoryChecks(input: DoctorInput): Check[] {
  const { options, packageJson } = input;
  // An invalid folder is reported with the other Storybook checks.
  if (!options.storybookBuildDir || input.buildDirectoryError) return [];
  const scriptName = findBuildScriptName(packageJson?.scripts, options.buildScriptName);
  const canBuild = !!packageJson?.scripts?.[scriptName];
  if (!options.onlyChanged || !canBuild) return [];
  // No fix: the script may not build the Storybook that's in the folder, and a working prebuilt
  // upload would turn into a failing build.
  return [
    {
      group: 'Values',
      status: 'warn',
      title: 'storybookBuildDir stops Chromatic building Storybook',
      detail: `With TurboSnap on, a stale or stats-less build can hide changes. If the "${scriptName}" script builds this Storybook, remove storybookBuildDir.`,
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
function moveTokenFix(input: DoctorInput) {
  const token = input.configJson?.projectToken;
  if (!input.gitRoot || typeof token !== 'string') return {};
  const fromEnvironment = process.env.CHROMATIC_PROJECT_TOKEN;
  // One from the shell or CI wins over .env, so moving this one there would switch projects. The CLI
  // has already loaded .env, so doctor can't tell the two apart and holds back for either.
  if (fromEnvironment && fromEnvironment !== token) {
    return {
      reason:
        "doctor can't move it to .env: CHROMATIC_PROJECT_TOKEN is set to another token here, which would win over .env.",
    };
  }
  const saved = tokenEnvironmentEdits(input.gitRoot, input.cwd, token);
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

function tokenInConfigChecks(input: DoctorInput): Check[] {
  if (!input.configKeys.has('projectToken')) return [];
  const { fix, reason } = moveTokenFix(input);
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
function withQuestion(fix: Fix | undefined, question: string): Fix | undefined {
  return fix && { ...fix, question };
}

/**
 * Checks each option's value against what's on disk and in git.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns One result per checked value.
 */
export function valueChecks(input: DoctorInput): Check[] {
  return [
    ...onlyChangedChecks(input),
    ...configDirectoryChecks(input),
    ...baseDirectoryChecks(input),
    ...buildDirectoryChecks(input),
    ...globChecks(input),
    ...tokenInConfigChecks(input),
  ];
}
