import { Command, Option } from 'commander';

import pkg from '../../package.json';
import { Flags } from '../types';
import {
  collect,
  matchAnySpelling,
  negationName,
  parseCommand,
  takeValueAfterNegation,
} from './parseCommand';

const OFF = '--no-only-changed';

type OptionSpec = [
  flags: string,
  description: string,
  extra?: { repeatable?: true; choices?: string[] },
];

// The main command's options, by the heading help lists them under.
const MAIN_OPTIONS: [heading: string, options: OptionSpec[]][] = [
  [
    'Project:',
    [
      [
        '-t, --project-token <token>',
        'The unique code for your project. Alternatively, set CHROMATIC_PROJECT_TOKEN.',
        { repeatable: true },
      ],
      [
        '-c, --config-file <path>',
        'Path to a configuration file containing the options listed in JSON format. Uses "chromatic.config.json" by default.',
      ],
    ],
  ],
  [
    'Building Storybook:',
    [
      [
        '-b, --build-script-name [name]',
        'The npm script Chromatic uses to build your Storybook before capturing snapshots. Use this if your Storybook build script is named differently. [build-storybook]',
      ],
      [
        '--build-command <command>',
        'The command Chromatic uses to build your Storybook before capturing snapshots. Use this if your Storybook build command does not exist in "scripts" of your package.json (like using NX). Requires --output-dir.',
      ],
      [
        '-o, --output-dir <dirname>',
        'Relative path to target directory for building your Storybook, in case you want to preserve it. Otherwise a temporary directory is used if possible.',
        { repeatable: true },
      ],
      [
        '-d, --storybook-build-dir <dirname>',
        'If you have already built your Storybook, provide the path to the static build directory.',
        { repeatable: true },
      ],
    ],
  ],
  [
    'Vitest, Playwright and Cypress:',
    [
      ['--vitest', 'Upload Vitest test archives instead of a Storybook.'],
      ['--playwright', 'Upload Playwright test archives instead of a Storybook.'],
      ['--cypress', 'Upload Cypress test archives instead of a Storybook.'],
    ],
  ],
  [
    'TurboSnap:',
    [
      [
        '--only-changed [branch]',
        'TurboSnap, on by default: Only run stories potentially affected by files changed since the baseline build. Only for [branch], if specified. Globs are supported via picomatch. For all other snapshots, TurboSnap will copy the baselines from the previous commit. Turn it off with --no-only-changed, or only for [branch] with --no-only-changed <branch>. Off by default with --vitest, --playwright, --cypress, --only-story-files or --only-story-names, and when CHROMATIC_TURBOSNAP_DISABLE_HASHES is true.',
      ],
      [
        '--externals <filepath>',
        'Disable TurboSnap when any of these files have changed since the baseline build. Globs are supported via picomatch. This flag can be specified multiple times. Not with --no-only-changed unless it names a branch.',
        { repeatable: true },
      ],
      [
        '--untraced <filepath>',
        'Disregard these files and their dependencies when tracing dependent stories for TurboSnap. Globs are supported via picomatch. This flag can be specified multiple times. Not with --no-only-changed unless it names a branch.',
        { repeatable: true },
      ],
      [
        '--storybook-base-dir <dirname>',
        'Relative path from repository root to Storybook project root. Use with --storybook-build-dir when running Chromatic from a different directory than your Storybook.',
      ],
      [
        '--storybook-config-dir <dirname>',
        "Relative path from where you run Chromatic to your Storybook config directory ('.storybook'). Use with --storybook-build-dir when using a custom --config-dir (-c) flag for Storybook. [.storybook]",
      ],
      [
        '--trace-changed [mode]',
        'Print dependency trace for changed files to potentially affected story files. Set to "expanded" to list individual modules. Not with --no-only-changed unless it names a branch.',
      ],
    ],
  ],
  [
    'Branches and CI:',
    [
      [
        '--auto-accept-changes [branch]',
        'If there are any changes to the build, automatically accept them. Only for [branch], if specified. Globs are supported via picomatch.',
      ],
      [
        '--exit-zero-on-changes [branch]',
        'If all tests render successfully but visual changes are found, exit with code 0 rather than the usual exit code 1. Only for [branch], if specified. Globs are supported via picomatch.',
      ],
      [
        '--exit-once-uploaded [branch]',
        'Exit with 0 once the built version has been published to Chromatic. Only for [branch], if specified. Globs are supported via picomatch.',
      ],
      [
        '--skip [branch]',
        'Skip Chromatic tests, but mark the commit as passing. Avoids blocking PRs due to required merge checks. Only for [branch], if specified. Globs are supported via picomatch.',
      ],
      [
        '--ci',
        "Mark this build as a CI build. Alternatively, set the 'CI' environment variable (present in most CI systems). This option implies --no-interactive.",
      ],
      [
        '--branch-name <branch>',
        'Override the branch name. Only meant to be used for unsupported CI integrations and fixing cross-fork PR comparisons. Also accepts <owner>:<branch> format.',
      ],
      [
        '--repository-slug <slug>',
        'Override the repository slug. Only meant to be used for unsupported CI integrations and fixing cross-fork PR comparisons. Format: <ownerName>/<repoName>.',
      ],
      [
        '--patch-build <headbranch...basebranch>',
        'Create a patch build to fix a missing PR comparison.',
      ],
      [
        '--ignore-last-build-on-branch <branch>',
        'Do not use the last build on this branch as a baseline if it is no longer in history (i.e. branch was rebased). Globs are supported via picomatch.',
      ],
      [
        '--force-rebuild [branch]',
        'Do not skip build when a rebuild is detected. Only for [branch], if specified. Globs are supported via picomatch.',
      ],
    ],
  ],
  [
    'Selecting stories:',
    [
      [
        '--only-story-files <filepath>',
        'Only run a single story or a subset of stories by their filename(s). Specify the full path to the story file relative to the root of your Storybook project. Globs are supported via picomatch. This flag can be specified multiple times.',
        { repeatable: true },
      ],
      [
        '--only-story-names <storypath>',
        'Only run a single story or a subset of stories. Story paths typically look like "Path/To/Story". Globs are supported via picomatch. This flag can be specified multiple times.',
        { repeatable: true },
      ],
      ['--list', 'List available stories. This requires running a full build.'],
    ],
  ],
  [
    'Upload:',
    [
      [
        '--zip',
        'Publish your Storybook to Chromatic as a single zip file instead of individual content files.',
      ],
      [
        '--no-file-hashing',
        'Disable file hashing. This will cause all files to be uploaded on every build.',
      ],
      [
        '--upload-metadata',
        "Upload Chromatic metadata files as part of the published Storybook. Includes diagnostics and log files, among others. This option enables --diagnostics-file, --log-file and --storybook-log-file, unless explicitly disabled via the 'no-' prefix. Defaults to enabled when running with TurboSnap.",
      ],
      ['--skip-update-check', 'Skip checking for available Chromatic package update.'],
    ],
  ],
  [
    'Output and debugging:',
    [
      ['--dry-run', 'Run without actually publishing to Chromatic.'],
      [
        '--debug',
        'Output verbose debugging information. This option implies --no-interactive, --diagnostics-file, --log-file.',
      ],
      [
        '--log-level <level>',
        'Defaults to "info".',
        { choices: ['silent', 'error', 'warn', 'info', 'debug'] },
      ],
      [
        '--log-file [filepath]',
        'Write log output to a file. Disable via --no-log-file. [chromatic.log]',
      ],
      [
        '--log-prefix <prefix>',
        'Prefix for each log line. Defaults to current timestamp except in interactive mode. Set to "" to disable.',
      ],
      [
        '--diagnostics-file [filepath]',
        'Write process context information to a JSON file. Disable via --no-diagnostics-file. [chromatic-diagnostics.json]',
      ],
      [
        '--storybook-log-file [filepath]',
        'Write Storybook build output to a file. Disable via --no-storybook-log-file. [storybook-build.log]',
      ],
      [
        '--junit-report [filepath]',
        'Write build results to a JUnit XML file. {buildNumber} will be replaced with the actual build number. [chromatic-build-{buildNumber}.xml]',
      ],
      [
        '--no-interactive',
        "Don't ask interactive questions about your setup and don't overwrite output. Always true in non-TTY environments.",
      ],
    ],
  ],
  [
    'Deprecated:',
    [
      [
        '--preserve-missing',
        'Treat missing stories as unchanged rather than deleted when comparing to the baseline.',
      ],
    ],
  ],
];

/**
 * Declares the main command's options on a command, grouped under headings in help.
 *
 * @param command The command to declare them on.
 * @param options How to declare them.
 * @param options.hidden Leave them out of help, as doctor does: it reads them as a build does.
 *
 * @returns The command.
 */
export function addMainOptions(command: Command, { hidden = false } = {}) {
  for (const [heading, specs] of MAIN_OPTIONS) {
    if (!hidden) command.optionsGroup(heading);
    for (const [flags, description, extra = {}] of specs) {
      const option = new Option(flags, description).hideHelp(hidden);
      if (extra.repeatable) option.argParser(collect);
      if (extra.choices) option.choices(extra.choices);
      matchAnySpelling(option);
      command.addOption(option);
    }
  }
  // Holds the branch of --no-only-changed <branch>; see parseMainCommand.
  const off = new Option('--only-changed-off <branch>').hideHelp();
  takeValueAfterNegation(off, OFF);
  command.addOption(off);
  return command;
}

/**
 * Parses arguments with a command that has the main command's options, as a build and doctor read
 * them. `--no-only-changed <branch>` and `--no-only-changed=<branch>` keep TurboSnap off only on
 * matching branches, and the empty `--no-only-changed=` turns it off like the bare flag; each
 * reaches `flags.noOnlyChanged`. `true` and `false` aren't branches: `--no-only-changed=true` turns
 * TurboSnap off like the bare flag, and `=false` turns it on like `--only-changed=true`. Only
 * arguments before `--` are flags.
 *
 * @param command The command whose options are declared.
 * @param argv The arguments.
 *
 * @returns What `parseCommand` returns, with the branch, or `''`, in `flags.noOnlyChanged`.
 */
export function parseMainCommand(command: Command, argv: string[]) {
  const end = argv.includes('--') ? argv.indexOf('--') : argv.length;
  // The bare flag and a branch form are different options to commander, so count them together,
  // in each spelling commander accepts, such as --no-onlyChanged or --no-ONLY-CHANGED.
  const offFlags = argv
    .slice(0, end)
    .filter((argument) => negationName(argument.split('=')[0]) === OFF);
  if (offFlags.length > 1) throw new Error(`The flag ${OFF} can only be set once.`);
  const parsed = parseCommand(command, argv);
  const { onlyChangedOff, ...flags } = parsed.flags;
  if (onlyChangedOff === 'true' || onlyChangedOff === 'false') {
    // As the bare flag is, these are --only-changed set a second time.
    if (flags.onlyChanged !== undefined) {
      throw new Error('The flag --only-changed can only be set once.');
    }
    return {
      ...parsed,
      flags: { ...flags, onlyChanged: onlyChangedOff === 'true' ? false : 'true' },
    };
  }
  return {
    ...parsed,
    flags: onlyChangedOff === undefined ? flags : { ...flags, noOnlyChanged: onlyChangedOff },
  };
}

/**
 * Parse arguments passed to the CLI.
 *
 * @param argv An array of arguments passed from the user.
 *
 * @returns An object containing the parsed arguments.
 */
export default function parseArguments(argv: string[]) {
  const command = addMainOptions(new Command('chromatic').helpOption(false));
  const { flags, input } = parseMainCommand(command, argv);
  return { argv, input, flags: flags as Flags, help: command.helpInformation(), pkg };
}
