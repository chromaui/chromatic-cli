import { Command, Help, Option } from 'commander';

import { addMainOptions } from '../node-src/lib/parseArguments';
import { collect } from '../node-src/lib/parseCommand';
import pkg from '../package.json';

// Help wraps at the terminal's width, or at 100 columns when output isn't a terminal.
const HELP_WIDTH = 100;

const subcommand = (name: string, summary: string) =>
  new Command(name)
    .summary(summary)
    .helpOption('-h, --help', 'Show help.')
    .configureOutput({
      getOutHelpWidth: () => process.stdout.columns || HELP_WIDTH,
      getErrHelpWidth: () => process.stderr.columns || HELP_WIDTH,
    });

/**
 * `chromatic doctor`: its own flags, plus every option of the main command, which it reads the way
 * a build does. Help lists only doctor's own.
 *
 * @returns The command.
 */
export const createDoctorCommand = () =>
  addMainOptions(
    subcommand('doctor', 'Check your Chromatic setup without starting a Chromatic build.')
      .usage('[--fix] [--apply <id>] [options]')
      .description(
        "Checks your Chromatic setup without starting a Chromatic build: that the config loads, that each option's value matches what's on disk and in git, and the git history and token around it. Run it from a project to check that project. From anywhere else in a monorepo, it asks which project with Chromatic set up to check. Without a terminal (in CI) or with --yes, pass --project instead: doctor lists the projects and exits 2 without checking any. With --ci, --debug or --no-interactive, doctor asks no questions, as without a terminal. In a folder with no Storybook, no Vitest, Playwright or Cypress config and no Chromatic setup, it points to the folder above where they run, or else to init, and exits 2."
      )
      .option('--project <dir>', 'Check only this project.')
      .option(
        '--fix',
        'Offer to fix what can be fixed, one change at a time. Without a terminal (in CI), fixes are listed, not applied.'
      )
      .option(
        '-y, --yes',
        "With --fix, apply every fix without asking, except fixes that ask a question doctor can't answer from your files, such as how CI runs Chromatic or whether to update chromatic to a new major. When chromatic is behind, it updates within the installed major."
      )
      .addOption(
        new Option(
          '--apply <id>',
          "Apply the fix with this ID from the report, answering yes to its question. Implies --fix; repeatable. Exits 2 if it isn't offered. With --apply but not --yes, doctor applies no other fixes."
        ).argParser(collect)
      )
      .option(
        '--build-storybook',
        'With TurboSnap on and no stats file, build Storybook into a temporary folder without asking, to show what preview imports. Without it, doctor asks first when it can ask questions, unless --yes or --apply is set.'
      )
      .addHelpText(
        'after',
        `
Doctor also asks your npm registry for the latest chromatic release, to show how far behind the
installed one is; --skip-update-check skips that. With a project token, it also asks Chromatic which
project the token is for, to check projectId in the config file, or to add it when it's missing.

Every option chromatic takes, such as --config-file, --only-changed or --build-command, is read the
same way as in a build, and flags win over the config file.`
      ),
    { hidden: true }
  );

/**
 * `chromatic init`.
 *
 * @returns The command.
 */
export const createInitCommand = () =>
  subcommand('init', 'Set up Chromatic in this repository.')
    .description(
      "Sets up Chromatic in this repository: finds your Storybook or E2E tests, checks your project token, writes chromatic.config.json, adds the chromatic package and script, and checks the result with chromatic doctor. It doesn't set up CI; it links to the steps for yours. In a terminal it offers doctor's fixes; in CI or with --yes, it lists their commands."
    )
    .option('--project <dir>', 'Package to set up, when the repository has several.')
    .addOption(
      new Option('-f, --framework <name>', 'When detection is wrong.').choices([
        'storybook',
        'playwright',
        'cypress',
        'vitest',
      ])
    )
    .option(
      '-t, --project-token <token>',
      'Use this token instead of asking. Or set projectToken in the config file, or CHROMATIC_PROJECT_TOKEN.'
    )
    .option('--skip-install', "Edit package.json but don't run the install.")
    .option('--dry-run', 'Show what would change without writing anything.')
    .option(
      '-y, --yes',
      "Accept every default and change without asking. Doctor's fixes are only reported."
    );

/**
 * `chromatic trace`. Its defaults come from the environment when the command is built.
 *
 * @returns The command.
 */
export const createTraceCommand = () => {
  const { STORYBOOK_BASE_DIR, STORYBOOK_CONFIG_DIR, WEBPACK_STATS_FILE } = process.env;
  return subcommand('trace', 'Trace utility for TurboSnap')
    .description('Trace utility for TurboSnap')
    .argument(
      '[changed-files...]',
      'List of changed files, either relative to repository root or absolute.'
    )
    .addOption(
      new Option(
        '-s, --stats-file <filepath>',
        'Path to preview-stats.json. Alternatively, set WEBPACK_STATS_FILE.'
      ).default(WEBPACK_STATS_FILE || 'storybook-static/preview-stats.json')
    )
    .addOption(
      new Option(
        '-b, --storybook-base-dir <dirname>',
        'Relative path from repository root to Storybook project root. Alternatively, set STORYBOOK_BASE_DIR. Use when your Storybook is located in a subdirectory of your repository.'
      ).default(STORYBOOK_BASE_DIR || '.')
    )
    .addOption(
      new Option(
        '-c, --storybook-config-dir <dirname>',
        'Directory where to load Storybook configurations from. Alternatively, set STORYBOOK_CONFIG_DIR.'
      ).default(STORYBOOK_CONFIG_DIR || '.storybook')
    )
    .addOption(
      new Option(
        '-u, --untraced <filepath>',
        'Disregard these files and their dependencies. Globs are supported via picomatch. This flag can be specified multiple times.'
      ).argParser(collect)
    )
    .option(
      '-m, --mode <mode>',
      "Set to 'expanded' to reveal the underlying list of files for each bundle, or set to 'compact' to only show a flat list of potentially affected story files."
    )
    .configureHelp({ showGlobalOptions: false });
};

/**
 * `chromatic turbosnap-manifest`. Its defaults come from the environment when the command is built.
 *
 * @returns The command.
 */
export const createTurbosnapManifestCommand = () => {
  const { STORYBOOK_BASE_DIR } = process.env;
  // An unset base directory means the current directory, which the command resolves.
  const baseDirectory = new Option(
    '-b, --storybook-base-dir <dirname>',
    `Relative path from repository root to Storybook project root. Alternatively, set STORYBOOK_BASE_DIR. Use when your Storybook is located in a subdirectory of your repository.${STORYBOOK_BASE_DIR ? '' : ' (default: the current directory)'}`
  );
  if (STORYBOOK_BASE_DIR) baseDirectory.default(STORYBOOK_BASE_DIR);
  return subcommand('turbosnap-manifest', 'Build the TurboSnap 2.0 manifest from a stats file')
    .description('Build the TurboSnap 2.0 manifest from a stats file')
    .addOption(
      new Option(
        '-s, --stats-file <filepath>',
        'Path to preview-stats.json, relative to the Storybook project root.'
      ).default('storybook-static/preview-stats.json')
    )
    .addOption(baseDirectory)
    .addOption(
      new Option(
        '-c, --config-dir <dirname>',
        'Storybook config directory, relative to the Storybook project root.'
      ).default('.storybook')
    )
    .option(
      '--static-dir <dirnames>',
      'Comma-separated static directories, relative to the Storybook project root. (default: none)'
    )
    .addOption(
      new Option(
        '--externals <glob>',
        'Glob of files that disable TurboSnap when changed, relative to the repository root. Can be specified multiple times. (default: none)'
      ).argParser(collect)
    )
    .addOption(
      new Option(
        '-u, --untraced <glob>',
        'Glob of files to disregard, with their dependencies, when tracing dependent stories, relative to the repository root. Can be specified multiple times. (default: none)'
      ).argParser(collect)
    )
    .addOption(
      new Option(
        '--vitest',
        "Build the manifest of a 'chromatic --vitest' build, whose Storybook ships inside @chromatic-com/vitest. Does not sweep --config-dir, but still counts files under it in the graph as preview. Run 'build-archive-storybook --stats-json=storybook-static --output-dir=storybook-static' first: the stories the stats leave out are found through the index.json beside the stats file, and the stats Vitest writes to .vitest/chromatic have none."
      ).default(false)
    );
};

/**
 * `chromatic trim-stats-file`.
 *
 * @returns The command.
 */
export const createTrimStatsFileCommand = () =>
  subcommand('trim-stats-file', 'Trim a stats file down to user code, for debugging TurboSnap')
    .description('Trim a stats file down to user code, for debugging TurboSnap')
    .argument(
      '[stats-file]',
      "Path to preview-stats.json. (default: './storybook-static/preview-stats.json')"
    )
    .addHelpText(
      'after',
      '\nWrites <stats file> with a .trimmed.json extension next to the input.'
    );

/**
 * `chromatic react-native-build`.
 *
 * @returns The command.
 */
export const createReactNativeBuildCommand = () =>
  subcommand('react-native-build', 'Build React Native Storybook for Chromatic')
    .description('Build React Native Storybook for Chromatic')
    .addOption(
      new Option(
        '--platform <platform>',
        'Platform to build (android, ios). Can be specified multiple times. Defaults to all platforms in Expo config.'
      ).argParser(collect)
    )
    .option('--output-dir <dirname>', 'Directory to write build artifacts and log file to.')
    .addOption(
      new Option('--overwrite', 'Overwrite existing output directory if it exists.').default(false)
    );

/**
 * `chromatic generate-manifest`.
 *
 * @returns The command.
 */
export const createGenerateManifestCommand = () =>
  subcommand('generate-manifest', 'Generate manifest.json for React Native Storybook')
    .description('Generate manifest.json for React Native Storybook')
    .option(
      '-o, --output-dir <dirname>',
      'Directory where manifest.json will be written (required)'
    )
    .addOption(
      new Option(
        '-c, --storybook-config-dir <dirname>',
        'Directory where to load Storybook configurations from.'
      ).default('.rnstorybook')
    )
    .addHelpText(
      'after',
      `
Examples:
  $ chromatic generate-manifest -o ./storybook-static
  $ chromatic generate-manifest -o ./.storybook-static -c ./custom-config`
    );

// Every subcommand, in the order help lists them, with the module that runs it.
export const SUBCOMMANDS = {
  doctor: createDoctorCommand,
  init: createInitCommand,
  trace: createTraceCommand,
  'turbosnap-manifest': createTurbosnapManifestCommand,
  'trim-stats-file': createTrimStatsFileCommand,
  'react-native-build': createReactNativeBuildCommand,
  'generate-manifest': createGenerateManifestCommand,
} as const;

export type SubcommandName = keyof typeof SUBCOMMANDS;

// Commander lists commands after the options; ours come right after the description.
const helpConfiguration = {
  formatHelp(this: Help, command: Command, helper: Help) {
    const sections = Help.prototype.formatHelp.call(this, command, helper).trimEnd().split('\n\n');
    const commands = sections.findIndex((s) => s.startsWith('Commands:'));
    const options = sections.findIndex((s) => s.startsWith('Options:'));
    if (commands > options && options > 0) {
      sections.splice(options, 0, ...sections.splice(commands, 1));
    }
    return `${sections.join('\n\n')}\n`;
  },
};

/**
 * The `chromatic` program: the main command's options and every subcommand, for help and routing.
 * Each subcommand's action loads its module only when it runs.
 *
 * @param run Runs a command by name (`main` for the main command).
 *
 * @returns The program.
 */
export function createProgram(run: (name: SubcommandName | 'main') => Promise<void>) {
  const program = new Command('chromatic')
    .usage('[command] [options]')
    .description(
      'Chromatic CLI: publish your Storybook, or your Vitest, Playwright or Cypress tests, to Chromatic and run visual tests. With no command, chromatic publishes a build.'
    )
    .version(pkg.version, '-V, --version', 'Show the version.')
    .helpOption('-h, --help', 'Show help. Add it to any command, such as chromatic trace --help.')
    .helpCommand('help [command]', 'Show help for a command.')
    .helpCommand(true)
    .enablePositionalOptions()
    .exitOverride()
    .configureHelp(helpConfiguration)
    .configureOutput({
      getOutHelpWidth: () => process.stdout.columns || HELP_WIDTH,
      getErrHelpWidth: () => process.stderr.columns || HELP_WIDTH,
    })
    .action(() => run('main'));
  for (const [name, create] of Object.entries(SUBCOMMANDS)) {
    program.addCommand(
      create()
        .exitOverride()
        .action(() => run(name as SubcommandName))
    );
  }
  addMainOptions(program);
  program.addHelpText(
    'after',
    `
Examples:
  npx chromatic --project-token <token>        Build Storybook and run visual tests
  npx chromatic --only-changed                 Test only stories affected by changes (TurboSnap)
  npx chromatic --vitest                       Upload Vitest archives instead of Storybook
  npx chromatic --storybook-build-dir dist     Upload a Storybook you already built
  npx chromatic doctor                         Check the setup before a build

Options can also go in chromatic.config.json, using camelCase names (onlyChanged).
Docs and exit codes: https://www.chromatic.com/docs/cli`
  );
  return program;
}
