import { Command, Option } from 'commander';

import { ArgumentError } from '../failure';
import {
  collect,
  matchAnySpelling,
  negationName,
  parseCommand,
  takeValueAfterNegation,
} from '../lib/parseCommand';
import { hasActionInput, hasConfig, hasFlag, type Row } from './rows';
import { SECTIONS } from './sections';
import type { Flags } from './types.generated';

const OFF = '--no-only-changed';

const CONFIG_KEYS = new Set(
  SECTIONS.flatMap(({ rows }) =>
    Object.entries<Row>(rows)
      .filter(([, row]) => hasConfig(row))
      .map(([key]) => key)
  )
);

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
  for (const { heading, rows } of SECTIONS) {
    const flagged = Object.values<Row>(rows).filter((row) => hasFlag(row));
    if (flagged.length === 0) continue;
    if (!hidden) command.optionsGroup(heading);
    for (const row of flagged) {
      const option = new Option(row.flag, row.help).hideHelp(hidden);
      if (row.repeatable) option.argParser(collect);
      if (row.choices) option.choices(row.choices);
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
 * @returns What `parseCommand` returns, with the branch, or `''`, in `flags.noOnlyChanged`, and
 * without the defaults commander fills in for options the config file sets.
 */
export function parseMainCommand(command: Command, argv: string[]) {
  const end = argv.includes('--') ? argv.indexOf('--') : argv.length;
  // The bare flag and a branch form are different options to commander, so count them together,
  // in each spelling commander accepts, such as --no-onlyChanged or --no-ONLY-CHANGED.
  const offFlags = argv
    .slice(0, end)
    .filter((argument) => negationName(argument.split('=')[0]) === OFF);
  if (offFlags.length > 1) throw new ArgumentError(`The flag ${OFF} can only be set once.`);
  const parsed = parseCommand(command, argv);
  // commander fills in true for a --no- flag the user didn't pass, such as --no-file-hashing. An
  // option the config file sets takes its default from resolveOptions' fallbacks instead, below the
  // config file, so it stays unset here.
  const filledIn = [...parsed.parserDefaults].filter((key) => CONFIG_KEYS.has(key));
  for (const key of filledIn) parsed.parserDefaults.delete(key);
  const { onlyChangedOff, ...flags } = Object.fromEntries(
    Object.entries(parsed.flags).filter(([key]) => !filledIn.includes(key))
  );
  if (onlyChangedOff === 'true' || onlyChangedOff === 'false') {
    // As the bare flag is, these are --only-changed set a second time.
    if (flags.onlyChanged !== undefined) {
      throw new ArgumentError('The flag --only-changed can only be set once.');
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

// An input that parses as JSON is that value, so `true` is a boolean and `2024` a number
// (CAP-6293 pins the number); anything else is the text.
function parseInput(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * Reads the GitHub Action's inputs as flags, one for each row with an `action` column. A multi-line
 * input is a list, one value per line, and an empty list when unset, as the Action has always passed
 * it; the diagnostics file shows it in `flags`.
 *
 * @param read Reads one input by name: with `getMultilineInput` when `multiline`, else `getInput`.
 *
 * @returns The flags for the inputs the user set, and empty lists for unset multi-line inputs.
 */
export function readActionInputs(
  read: (name: string, multiline: boolean) => string | string[]
): Flags {
  const flags: Record<string, unknown> = {};
  for (const { rows } of SECTIONS) {
    for (const [name, row] of Object.entries<Row>(rows)) {
      if (!hasActionInput(row)) continue;
      const value = read(name, row.action.multiline ?? false);
      if (value === '') continue;
      flags[name] = Array.isArray(value) ? value : parseInput(value);
    }
  }
  return flags;
}

/**
 * The order `action-src/main.ts` listed the Action's flags in before the option rows. The error
 * output's support block and the diagnostics file print `flags` in this order. Flags added since
 * follow in the order they're given; don't add them here.
 */
const ACTION_FLAG_ORDER_BEFORE_ROWS = [
  'autoAcceptChanges',
  'branchName',
  'buildScriptName',
  'buildCommand',
  'configFile',
  'cypress',
  'debug',
  'diagnosticsFile',
  'dryRun',
  'exitOnceUploaded',
  'exitZeroOnChanges',
  'externals',
  'fileHashing',
  'forceRebuild',
  'ignoreLastBuildOnBranch',
  'interactive',
  'logFile',
  'logLevel',
  'logPrefix',
  'onlyChanged',
  'onlyStoryFiles',
  'onlyStoryNames',
  'outputDir',
  'playwright',
  'projectToken',
  'repositorySlug',
  'skip',
  'skipUpdateCheck',
  'storybookBaseDir',
  'storybookBuildDir',
  'storybookConfigDir',
  'storybookLogFile',
  'traceChanged',
  'untraced',
  'uploadMetadata',
  'vitest',
  'zip',
  'junitReport',
] as const satisfies readonly (keyof Flags)[];

const actionFlagPosition = (key: string) => {
  const index = (ACTION_FLAG_ORDER_BEFORE_ROWS as readonly string[]).indexOf(key);
  return index === -1 ? ACTION_FLAG_ORDER_BEFORE_ROWS.length : index;
};

/**
 * The Action's flags in the order it has always passed them to `run()`.
 *
 * @param flags The flags the Action passes: the inputs the user set, and its own.
 *
 * @returns The same flags, in that order.
 */
export function inActionFlagOrder(flags: Flags): Flags {
  return Object.fromEntries(
    Object.entries(flags).sort(([a], [b]) => actionFlagPosition(a) - actionFlagPosition(b))
  );
}
