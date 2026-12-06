import { Command, CommanderError } from 'commander';

import { adaptArgv, declaredFlags } from '../node-src/lib/parseCommand';

const NEXT_MAJOR = 'will be an error in the next major version.';

/**
 * Commander's "Did you mean …?" for an unknown command or long flag.
 *
 * @param word An unknown command, such as `trce`, or long flag, such as `--onlychanged`.
 * @param candidates The commands, or the long flags.
 *
 * @returns The suggestion, if commander has one.
 */
function suggest(word: string, candidates: string[]) {
  const probe = new Command()
    .exitOverride()
    .configureOutput({ writeOut: () => undefined, writeErr: () => undefined });
  for (const candidate of candidates) {
    if (word.startsWith('-')) probe.option(candidate);
    else probe.command(candidate);
  }
  try {
    probe.parse([word], { from: 'user' });
  } catch (err) {
    if (err instanceof CommanderError) return /\(Did you mean (.+)\?\)/.exec(err.message)?.[1];
  }
  return undefined;
}

/**
 * The command a mistyped command name was meant to be, such as `trace` for `trce`.
 *
 * @param word The first argument, which isn't a flag or a command.
 * @param commands The commands' names.
 *
 * @returns The command, if commander's suggester finds one.
 */
export const suggestCommand = (word: string, commands: string[]) =>
  suggest(word, [...commands, 'help']);

/**
 * Whether two words differ by at most one edit: a letter added, dropped, changed, or two adjacent
 * letters swapped.
 *
 * @param a One word.
 * @param b The other.
 *
 * @returns Whether they're one edit apart.
 */
function withinOneEdit(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let index = 0;
  while (index < a.length && a[index] === b[index]) index++;
  const same = (fromA: number, fromB: number) => a.slice(fromA) === b.slice(fromB);
  return (
    same(index + 1, index + 1) ||
    same(index + 1, index) ||
    same(index, index + 1) ||
    (a[index] === b[index + 1] && a[index + 1] === b[index] && same(index + 2, index + 2))
  );
}

/**
 * Whether a first word is close enough to a command to stop instead of building: at least three
 * letters and one edit away, such as `trce` or `int`. Looser matches, such as `docs` or `in`,
 * could be stray words a script passes, so they only warn.
 *
 * @param word The first argument.
 * @param suggestion The command commander suggests for it.
 *
 * @returns Whether to stop.
 */
export const isMistypedCommand = (word: string, suggestion: string) =>
  word.length >= 3 && withinOneEdit(word, suggestion);

/**
 * What to say when the first argument is a mistyped command: the build doesn't run.
 *
 * @param word The first argument.
 * @param suggestion The command it was likely meant to be.
 *
 * @returns The message.
 */
export const mistypedCommandMessage = (word: string, suggestion: string) =>
  `✖ "${word}" isn't a chromatic command. Did you mean chromatic ${suggestion}?\n  Run chromatic help to list the commands.`;

/**
 * What to say when the first argument is a word that isn't a command: the build runs as before.
 *
 * @param word The first argument.
 * @param suggestion The command commander suggests for it, if any.
 *
 * @returns The warning.
 */
export const unknownWordWarning = (word: string, suggestion?: string) =>
  // A word is named only when it's close to a command, since a script can pass a project token,
  // old-style ones too, as its first argument.
  `⚠ ${suggestion ? `"${word}"` : 'The first argument'} isn't a chromatic command, so it's ignored and the build runs.${suggestion ? ` Did you mean chromatic ${suggestion}?` : ''}\n  This ${NEXT_MAJOR} Run chromatic help to list the commands.`;

/**
 * The warning for the flags a command doesn't know, with a suggestion for each when there is one.
 * Values are left out, since a mistyped flag can carry a secret, as in --projet-token=….
 *
 * @param command The command whose options are declared.
 * @param argv The command's arguments.
 * @param usage How to run the command, such as `chromatic trace`.
 *
 * @returns The warning, or undefined when every flag is known or a flag is set twice.
 */
export function unknownFlagsWarning(command: Command, argv: string[], usage: string) {
  const { unknown, notBoolean, repeated } = adaptArgv(command, argv);
  // The command fails on a flag set twice, so nothing runs to ignore the unknown ones.
  if (repeated || unknown.length + notBoolean.length === 0) return undefined;
  const candidates = [...declaredFlags(command), '--help'];
  const lines = unknown.map((flag) => {
    const suggestion = flag.startsWith('--') ? suggest(flag, candidates) : undefined;
    return `⚠ Unknown flag ${flag} is ignored.${suggestion ? ` Did you mean ${suggestion}?` : ''}`;
  });
  // The value is left out like an unknown flag's, though the flag is real: say what it takes.
  for (const flag of notBoolean) {
    lines.push(`⚠ ${flag} takes only true or false, so its value is read as false.`);
  }
  const subject = unknown.length > 0 ? 'Unknown flags' : 'Other values';
  return `${lines.join('\n')}\n  ${subject} ${NEXT_MAJOR} Run ${usage} --help to see every option.`;
}

/**
 * The words, not flags or their values, that a command gets before `--`, leaving out empty ones,
 * which `chromatic doctor "$EXTRA_ARGS"` passes when the variable is empty.
 *
 * @param command The command whose options are declared.
 * @param argv The command's arguments.
 *
 * @returns The words.
 */
export function extraWords(command: Command, argv: string[]) {
  // --version takes no value, though subcommands don't declare it, so `init --version help` asks
  // for help.
  const flagsEnd = argv.includes('--') ? argv.indexOf('--') : argv.length;
  const { args } = adaptArgv(command, [
    ...argv.slice(0, flagsEnd).filter((argument) => argument !== '--version'),
    ...argv.slice(flagsEnd),
  ]);
  const end = args.includes('--') ? args.indexOf('--') : args.length;
  return args.slice(0, end).filter((word) => word !== '' && !/^-./.test(word));
}

/**
 * The warning for words a command that takes none ignores. The words are left out, since a script
 * can pass a project token as one.
 *
 * @param count How many words there are.
 * @param usage How to run the command, such as `chromatic doctor`.
 *
 * @returns The warning.
 */
export const extraWordsWarning = (count: number, usage: string) =>
  `⚠ ${usage} takes no arguments, so ${count === 1 ? 'the extra argument is' : `${count} extra arguments are`} ignored.\n  Extra arguments ${NEXT_MAJOR} Run ${usage} --help to see every option.`;
