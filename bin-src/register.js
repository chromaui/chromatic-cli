#!/usr/bin/env node

import { CommanderError } from 'commander';

import { adaptArgv, ArgumentError } from '../node-src/lib/parseCommand';
import { createProgram, SUBCOMMANDS } from './commands';
import { SubcommandFailure } from './subcommandFailure';
import { extraWords, extraWordsMessage, unknownCommandMessage } from './unknownInput';

// Each command's module loads only when it runs.
const modules = {
  main: () => import('./main'),
  doctor: () => import('./doctor'),
  init: () => import('./setup/init'),
  trace: () => import('./trace'),
  'turbosnap-manifest': () => import('./turbosnapManifest'),
  'trim-stats-file': () => import('./trimStatsFile'),
  'react-native-build': () => import('./reactNativeBuild'),
  'generate-manifest': () => import('./generateManifest'),
};

const args = process.argv.slice(2);
const name = Object.hasOwn(SUBCOMMANDS, args[0]) ? args[0] : 'main';
const commandArguments = name === 'main' ? args : args.slice(1);
// init and doctor take the project token from the .env of the project they set up or check
// (projectEnvironment in node-src/lib/projectToken.ts), which may not be this folder. They still
// load this folder's other settings, such as CHROMATIC_INDEX_URL, where a variable already set wins.
const loadEnvironment = ['init', 'doctor'].includes(name)
  ? () =>
      import('dotenv').then(({ default: dotenv }) => {
        // Load into a copy, so dotenv decides which value wins (DOTENV_CONFIG_OVERRIDE included),
        // then take its result for every variable but the token.
        const settings = { ...process.env };
        dotenv.config({ processEnv: settings, quiet: true });
        for (const [variable, value] of Object.entries(settings)) {
          // dotenv reads its own settings, such as DOTENV_CONFIG_OVERRIDE, before it loads .env, so
          // they don't apply to a build from there; keep them out of projectEnvironment's load too.
          if (variable !== 'CHROMATIC_PROJECT_TOKEN' && !variable.startsWith('DOTENV_')) {
            process.env[variable] = value;
          }
        }
      })
  : () => import('dotenv/config');
// The command to run or show help for, once run() has built the commands.
let command;
// Whether commander runs the command, rather than showing help or the version.
let runsCommand;

/**
 * Whether the command is a subcommand that takes no words, such as doctor or init.
 *
 * @returns Whether it takes none.
 */
function takesNoWords() {
  return name !== 'main' && command.registeredArguments.length === 0;
}

/**
 * Whether `-h` or `--help` comes before `--`, alone or in a group such as `-yh`, or, for a command
 * that takes no words, `help`, as in `chromatic init help`. Help wins over a flag set twice;
 * without help, the command reports that with its own exit code.
 *
 * @returns Whether to show the command's help.
 */
function asksForHelp() {
  return (
    adaptArgv(command, commandArguments).help ||
    (takesNoWords() && extraWords(command, commandArguments).includes('help'))
  );
}

/**
 * What commander parses for `help`: `help <command>`, or the main help for anything else, as in
 * `help --help` or `help foo`.
 *
 * @returns The arguments for commander.
 */
function helpArguments() {
  return Object.hasOwn(SUBCOMMANDS, args[1]) ? args.slice(0, 2) : ['--help'];
}

/**
 * What commander parses: help for `help [command]`, or for `-h` or `--help` anywhere before `--`;
 * the version for `--version` alone (or `-V`, for the main command); otherwise only the command's
 * name, so its action runs with the arguments as given.
 *
 * @returns The arguments for commander.
 */
function programArguments() {
  if (name === 'main' && args[0] === 'help') return helpArguments();
  const prefix = name === 'main' ? [] : [name];
  if (asksForHelp()) return [...prefix, '--help'];
  const [only] = commandArguments;
  if (
    commandArguments.length === 1 &&
    (only === '--version' || (name === 'main' && only === '-V'))
  ) {
    return ['--version'];
  }
  return prefix;
}

/**
 * Stops before anything runs when the main command's first argument is a word that isn't a
 * command, or the main command or another that takes no words gets some, as in --ci foo, where
 * the word would be dropped. Each command's own parse rejects unknown flags. Help and the version
 * skip this.
 *
 * @throws {ArgumentError} For the first word the command can't run with.
 */
function checkWords() {
  if (!runsCommand) return;
  if (name === 'main') {
    const [first, ...rest] = args;
    // `chromatic main` has always run the main command.
    // An empty word is what `chromatic "$EXTRA_ARGS"` passes when the variable is empty.
    if (first && !first.startsWith('-') && first !== 'main') {
      throw new ArgumentError(unknownCommandMessage(first, Object.keys(SUBCOMMANDS)));
    }
    refuseWords(first === 'main' ? rest : args, 'chromatic');
  } else if (takesNoWords()) {
    refuseWords(commandArguments, name);
  }
}

/**
 * Stops when a command that takes no words gets some.
 *
 * @param {string[]} argv The command's arguments.
 * @param {string} usage The command's name in the message, such as `chromatic` or `doctor`.
 *
 * @throws {ArgumentError} When there are words.
 */
function refuseWords(argv, usage) {
  const words = extraWords(command, argv).length;
  if (words > 0) throw new ArgumentError(extraWordsMessage(words, usage));
}

/**
 * Loads the environment, then runs the command, or shows its help or the version. The commands are
 * built after .env loads, since help shows defaults from it, such as WEBPACK_STATS_FILE.
 *
 * @returns The command's run.
 */
async function run() {
  await loadEnvironment();
  // Each command parses its own arguments; commander only picks the command and shows help.
  const program = createProgram((selected) =>
    modules[selected]().then(({ main }) => main(commandArguments))
  );
  command = name === 'main' ? program : program.commands.find((c) => c.name() === name);
  const forCommander = programArguments();
  // Otherwise commander prints help or the version, as for `chromatic trace --version`.
  runsCommand = forCommander.join(' ') === (name === 'main' ? '' : name);
  if (!runsCommand) {
    // Help or the version: stop quietly when the reader closes the pipe early, as in
    // `chromatic --help | head`, instead of crashing on the write. Any other error still surfaces.
    process.stdout.on('error', (err) => {
      if (err.code !== 'EPIPE') throw err;
    });
  }
  checkWords();
  await program.parseAsync(forCommander, { from: 'user' });
}

// The only place a subcommand's own failures are handled: subcommands throw, and lint bans
// `console.error`, `process.exit`, and `process.exitCode` in them. Print only the message: an
// error object can carry environment variables (`envPairs`), response headers, and other details
// that must not end up in CI logs.
// eslint-disable-next-line unicorn/prefer-top-level-await -- tsdown builds this into CJS, which can't use top-level await (INVALID_TLA_FORMAT)
run().catch((err) => {
  // Help and the version, which commander has printed.
  if (err instanceof CommanderError && err.exitCode === 0) return;
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode =
    err instanceof SubcommandFailure || err instanceof ArgumentError ? err.exitCode : 1;
});
