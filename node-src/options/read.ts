import { Command, Option } from 'commander';

import {
  ArgumentError,
  collect,
  matchAnySpelling,
  negationName,
  parseCommand,
  takeValueAfterNegation,
} from '../lib/parseCommand';
import { hasFlag, type Row } from './rows';
import { SECTIONS } from './sections';

const OFF = '--no-only-changed';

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
 * @returns What `parseCommand` returns, with the branch, or `''`, in `flags.noOnlyChanged`.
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
  const { onlyChangedOff, ...flags } = parsed.flags;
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
