import { Command, CommanderError, Option } from 'commander';

import { ArgumentError } from '../failure';
import {
  BOOLEAN_WORDS,
  declaredFlags,
  exactName,
  findOption,
  isRepeatable,
  looksLikeFlag,
  NEGATED,
  optionAfterNegation,
  readLikeMeow,
  takesValue,
} from './commandFlags';

/**
 * commander's error for an unknown command or flag, with its "Did you mean …?" when it has one.
 *
 * @param word An unknown command, such as `trce`, or flag, such as `--onlychanged`. A flag's value
 * is left out, since a mistyped flag can carry a secret, as in --projet-token=….
 *
 * @returns The message, without commander's `error: ` prefix.
 */
export function unknownError(word: string, candidates: string[]) {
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
    if (err instanceof CommanderError) return err.message.replace(/^error: /, '');
  }
  return `unknown ${word.startsWith('-') ? 'option' : 'command'} '${word}'`;
}

/**
 * Rewrites the arguments for commander so they read the way meow read them, and takes out the
 * flags the command doesn't know. Only arguments before `--` are flags.
 *
 * - `--<boolean>=true|false` becomes `--x` or `--no-x`. `1` and `0` are read as `true` and
 *   `false`, though error messages name only `true` and `false`.
 * - `-t=value` becomes `-t value`, and `-ab` becomes `-a -b` when `-a` takes no value.
 * - A flag that takes a value reads `''` when another known flag follows it. When it's the last
 *   argument, a flag that requires a value is reported in `missing`, and one whose value is
 *   optional reads `''`.
 * - A repeatable flag with no value adds nothing.
 * - A flag that takes one value can only be set once: `repeated` says which was set again, and
 *   help still wins over it.
 * - An unknown flag is taken out, with the word after it, if any, and reported by name only: its
 *   value, inline or attached, can be a secret.
 * - A boolean flag with a value other than true or false, as in --dry-run=yes, is reported in
 *   `notBoolean`.
 * - The help flag is taken out, and reported in `help`.
 *
 * @returns The arguments for commander, the unknown flags' names, the boolean flags given another
 * value, the flags missing their value, whether help was asked for, and the error for a flag set
 * more than once.
 */
export function adaptArgv(command: Command, argv: string[]) {
  readLikeMeow(command);
  const end = argv.includes('--') ? argv.indexOf('--') : argv.length;
  const reading: ArgvReading = {
    command,
    rest: argv.slice(0, end),
    endsArgv: end === argv.length,
    index: 0,
    args: [],
    unknown: [],
    notBoolean: [],
    missing: [],
    help: false,
    spellings: new Map(),
    quietNext: false,
  };
  for (; reading.index < reading.rest.length; reading.index++) readArgument(reading);
  const { args, repeated } = keepWinningSpellings(reading);
  const { unknown, notBoolean, missing, help } = reading;
  return { args: [...args, ...argv.slice(end)], unknown, notBoolean, missing, help, repeated };
}

/** How often a spelling of a flag that takes one value is set, and where its values are in args. */
interface Spelling {
  option: Option;
  count: number;
  at: number[];
}

/** `adaptArgv`'s pass over the arguments before `--`, one argument at a time. */
interface ArgvReading {
  command: Command;
  // The arguments before `--`, with the rest of each group of short flags after the group.
  rest: string[];
  // Whether there's no `--`, so the last of `rest` is the last argument.
  endsArgv: boolean;
  // The argument being read. Reading a flag's value moves it on.
  index: number;
  args: string[];
  unknown: string[];
  notBoolean: string[];
  missing: Option[];
  help: boolean;
  // Flags that take one value, by spelling as meow keyed them: a flag's kebab-case and camelCase
  // names and its short flag are one spelling, and each other spelling, such as
  // --build_script_name, is a flag of its own. --no-x counts as setting --x.
  spellings: Map<string, Spelling>;
  // Letters after an unknown one in a group, as in -Tchpt_…, can be a value. As meow read them,
  // each is a flag of its own, taking no attached value and not asking for help, and unknown ones
  // aren't reported.
  quietNext: boolean;
}

/** A flag argument, as `readArgument` splits it. */
interface FlagArgument {
  flag: string;
  long: boolean;
  inline: string | undefined;
  // Whether it's a letter after an unknown one in a group; see `ArgvReading.quietNext`.
  quiet: boolean;
  // Whether the next argument is the rest of this group, which is never a value.
  groupRest: boolean;
}

function readArgument(reading: ArgvReading) {
  const argument = reading.rest[reading.index];
  const quiet = reading.quietNext;
  reading.quietNext = false;
  if (!looksLikeFlag(argument)) {
    reading.args.push(argument);
    return;
  }
  const flag = splitFlagArgument(argument, quiet);
  if (!flag.long && flag.flag.length > 2 && !readShortFlagGroup(reading, flag)) return;
  if (flag.long && readValueAfterNegation(reading, flag)) return;
  readFlag(reading, flag);
}

function splitFlagArgument(argument: string, quiet: boolean): FlagArgument {
  const long = argument.startsWith('--');
  const [flag, ...value] = long || argument[2] === '=' ? argument.split('=') : [argument];
  const inline = value.length > 0 ? value.join('=') : undefined;
  return { flag, long, inline, quiet, groupRest: false };
}

/**
 * Counts a setting of a flag that takes one value under its spelling, and where its value goes in
 * args. `flag` is the flag as given, when its spelling can differ from the option's.
 */
function countSetting(reading: ArgvReading, option: Option, flag?: string) {
  const name = option.attributeName();
  const key =
    !flag || [option.long, option.short].includes(exactName(flag)) ? name : `${name} ${flag}`;
  const spelling = reading.spellings.get(key) ?? { option, count: 0, at: [] };
  spelling.count++;
  spelling.at.push(reading.args.length);
  reading.spellings.set(key, spelling);
  return spelling;
}

// Whether a group's first letter takes the rest of the group as its value: one that requires a
// value does, as in -tchpt_… or -ddist, and one with an optional value does too, unless the next
// letter is another option.
const takesRestOfGroup = (command: Command, first: Option, letters: string) =>
  takesValue(first) &&
  (first.required || !(findOption(command, `-${letters[2]}`) instanceof Option));

/**
 * A group of short flags, such as -yt: -y, then -t, which reads on as an argument of its own.
 *
 * @returns Whether the group's first letter is still to be read as a flag of its own.
 */
function readShortFlagGroup(reading: ArgvReading, flag: FlagArgument) {
  const { command, rest, index } = reading;
  const letters = flag.flag;
  const first = findOption(command, letters.slice(0, 2));
  // An unknown first letter, as in -zc: -z is unknown, then -c reads on, as meow read it.
  if (!first) {
    if (!flag.quiet) reading.unknown.push(letters.slice(0, 2));
    rest.splice(index + 1, 0, `-${letters.slice(2)}`);
    reading.quietNext = true;
    return false;
  }
  if (first instanceof Option && !flag.quiet && takesRestOfGroup(command, first, letters)) {
    if (!isRepeatable(first)) countSetting(reading, first);
    reading.args.push(`${first.long}=${letters.slice(2)}`);
    return false;
  }
  rest.splice(index + 1, 0, `-${letters.slice(2)}`);
  reading.quietNext = flag.quiet;
  if (first === 'help') {
    reading.help ||= !flag.quiet;
    return false;
  }
  // A letter that takes a value reads on as a flag of its own, with no value.
  flag.flag = letters.slice(0, 2);
  flag.groupRest = true;
  return true;
}

/**
 * A value after a --no- flag that takes one, as in --no-only-changed <branch>.
 *
 * @returns Whether there was one; without one, the --no- flag keeps its meaning.
 */
function readValueAfterNegation(reading: ArgvReading, { flag, inline }: FlagArgument) {
  const { command, rest, index } = reading;
  const routed = optionAfterNegation(command, flag);
  if (!routed) return false;
  const next = rest[index + 1];
  const value = inline ?? (index + 1 < rest.length && !looksLikeFlag(next) ? next : undefined);
  if (value === undefined) return false;
  if (inline === undefined) reading.index++;
  countSetting(reading, routed);
  reading.args.push(`${routed.long}=${value}`);
  return true;
}

function readFlag(reading: ArgvReading, flag: FlagArgument) {
  const option = findOption(reading.command, flag.flag);
  if (option === 'help') {
    reading.help ||= !flag.quiet;
  } else if (!option) {
    readUnknownFlag(reading, flag);
  } else if (option.negate && flag.inline !== undefined) {
    // meow read --no-x=value as an unrelated flag, not as --no-x.
    reading.unknown.push(flag.flag);
  } else if (takesValue(option)) {
    readFlagWithValue(reading, option, flag);
  } else {
    readFlagWithoutValue(reading, option, flag);
  }
}

// meow read --no-x for a flag with choices as the value false, which isn't one of them.
const negatedChoice = (command: Command, flag: string) => {
  const option =
    flag.startsWith('--no-') && !flag.includes('=') && findOption(command, `--${flag.slice(5)}`);
  return option instanceof Option && option.argChoices ? option : undefined;
};

function readUnknownFlag(reading: ArgvReading, { flag, inline, quiet }: FlagArgument) {
  const { command, rest, index } = reading;
  const choices = inline === undefined && negatedChoice(command, flag);
  if (choices) {
    countSetting(reading, choices, `--${flag.slice(5)}`);
    reading.args.push(`${choices.long}=false`);
    return;
  }
  if (!quiet) reading.unknown.push(flag);
  // meow read the word after an unknown flag as its value.
  if (inline === undefined && index + 1 < rest.length && !looksLikeFlag(rest[index + 1])) {
    reading.index++;
  }
}

// The flag a --no- flag negates.
const positive = (command: Command, option: Option) =>
  option.negate ? command.options.find((o) => o.long === `--${option.long?.slice(5)}`) : option;

/**
 * The true or false a flag that takes no value is given, inline or as the next argument: meow read
 * a true or false after a boolean flag as its value, as in --dry-run false; so does a 1 or 0, so
 * --ci 0 doesn't turn --ci on.
 *
 * @returns `true`, `false`, another inline value, or undefined for none.
 */
function booleanValue(reading: ArgvReading, option: Option, inline: string | undefined) {
  if (inline !== undefined) return BOOLEAN_WORDS[inline] ?? inline;
  const next = reading.rest[reading.index + 1];
  if (option.negate || !Object.hasOwn(BOOLEAN_WORDS, next)) return undefined;
  reading.index++;
  return BOOLEAN_WORDS[next];
}

function readFlagWithoutValue(reading: ArgvReading, option: Option, flag: FlagArgument) {
  // --no-x for a flag x that takes a value.
  const target = positive(reading.command, option);
  if (target && takesValue(target)) {
    if (isRepeatable(target)) {
      reading.args.push(`${target.long}=${NEGATED}`);
      return;
    }
    countSetting(reading, target, `--${flag.flag.slice(5)}`);
  }
  // Only a flag that isn't --no- gets a value here: readFlag refuses --no-x=value, and
  // booleanValue reads no word after a --no- flag.
  switch (booleanValue(reading, option, flag.inline)) {
    case undefined: {
      reading.args.push(flag.long ? `${option.long}` : flag.flag);
      break;
    }
    case 'true': {
      reading.args.push(`${option.long}`);
      break;
    }
    case 'false': {
      reading.args.push(`--no-${option.long?.slice(2)}`);
      break;
    }
    default: {
      reading.notBoolean.push(option.long ?? flag.flag);
    }
  }
}

/**
 * The value after a flag that takes one. A required value can start with one dash, as in
 * --log-prefix -x, unless it's a known flag. A long flag is never a value, so a mistyped one after
 * a flag whose variable is unset, as in --branch-name --dryrun, is refused rather than read as the
 * branch.
 */
function valueAfterFlag(reading: ArgvReading, option: Option, groupRest: boolean) {
  const { command, rest, index } = reading;
  if (groupRest || index + 1 >= rest.length) return undefined;
  const next = rest[index + 1];
  // A known short flag, or a group of short flags that starts with one, such as -yh.
  const isKnownShortFlag = looksLikeFlag(next) && !!findOption(command, next.slice(0, 2));
  const isValue = option.required
    ? !next.startsWith('--') && !isKnownShortFlag
    : !looksLikeFlag(next);
  if (!isValue) return undefined;
  reading.index++;
  return next;
}

function readFlagWithValue(reading: ArgvReading, option: Option, flag: FlagArgument) {
  const { long, inline } = flag;
  // meow dropped a repeatable flag's empty value at the very end of argv, as in a trailing
  // --project-token=, and kept it anywhere else; it read -t= as -t with no value.
  const last = reading.endsArgv && reading.index === reading.rest.length - 1;
  if (isRepeatable(option) && inline === '' && (last || !long)) return;
  const spelling = isRepeatable(option) ? undefined : countSetting(reading, option, flag.flag);
  const value = inline ?? valueAfterFlag(reading, option, flag.groupRest);
  if (value === undefined) readMissingValue(reading, option, last, spelling?.at);
  else reading.args.push(`${option.long}=${value}`);
}

// A flag that takes a value, given none. `at` is where its spelling's values are in args, for a
// flag that takes one value.
function readMissingValue(reading: ArgvReading, option: Option, last: boolean, at?: number[]) {
  // Such as `--branch-name $BRANCH` with $BRANCH unset. The project token is exempt: CI on
  // Dependabot and fork PRs runs `--skip <branch> --project-token $SECRET` with an empty secret,
  // which skips without a token, and a build without one already stops with its own error.
  if (option.required && last && option.long !== '--project-token') reading.missing.push(option);
  // A bare flag with a default, as in trace --stats-file, keeps the default, as meow read it.
  else if (!isRepeatable(option) && option.defaultValue === undefined) {
    reading.args.push(`${option.long}=`);
  } else at?.pop();
}

/**
 * Of an option's spellings, the one first used last wins, as meow's keys did: only its values
 * reach commander, which checks them against any choices, and only it can't be set twice.
 *
 * @returns The arguments without the other spellings' values, and the error for a flag set more
 * than once.
 */
function keepWinningSpellings({ args, spellings }: ArgvReading) {
  const winners = new Map<Option, string>();
  for (const [key, { option }] of spellings) winners.set(option, key);
  const dropped = new Set<number>();
  let repeated: string | undefined;
  for (const [key, { option, count, at }] of spellings) {
    if (winners.get(option) !== key) for (const index of at) dropped.add(index);
    else if (count > 1) repeated ??= `The flag ${option.long} can only be set once.`;
  }
  return { args: args.filter((_, at) => !dropped.has(at)), repeated };
}

/**
 * Parses arguments with a commander command, reading them the way meow did (see `adaptArgv`).
 * Prints nothing and ignores help flags: the CLI's program shows help.
 *
 * @returns The flags by camelCase name, the words, and the flags commander filled in with a
 * default, such as `fileHashing` for `--no-file-hashing`.
 *
 * @throws {ArgumentError} For the first argument the command can't run with: an unknown flag, a
 * boolean flag given a value other than true or false, a flag that requires a value as the last
 * argument, a flag that takes one value set more than once, or a value that isn't one of a flag's
 * choices.
 */
export function parseCommand(command: Command, argv: string[]) {
  const { args, unknown, notBoolean, missing, repeated } = adaptArgv(command, argv);
  if (unknown.length > 0) {
    throw new ArgumentError(unknownError(unknown[0], [...declaredFlags(command), '--help']));
  }
  // The value is left out like an unknown flag's, since it can be a secret.
  if (notBoolean.length > 0) {
    throw new ArgumentError(`option '${notBoolean[0]}' takes only true or false`);
  }
  if (missing.length > 0) throw new ArgumentError(`option '${missing[0].flags}' argument missing`);
  if (repeated) throw new ArgumentError(repeated);
  try {
    command
      .helpOption(false)
      .exitOverride()
      .configureOutput({ writeOut: () => undefined, writeErr: () => undefined })
      .parse(args, { from: 'user' });
  } catch (err) {
    // Such as a value that isn't one of the choices. The CLI prints it after its own prefix.
    if (err instanceof CommanderError) {
      throw new ArgumentError(err.message.replace(/^error: /, ''));
    }
    throw err;
  }
  const flags: Record<string, any> = { ...command.opts() };
  for (const option of command.options) {
    if (isRepeatable(option)) {
      const values: string[] = flags[option.attributeName()] ?? [];
      flags[option.attributeName()] = values.map((value) => (value === NEGATED ? false : value));
    }
  }
  const names = command.options.map((option) => option.attributeName());
  const parserDefaults = new Set(
    names.filter((name) => command.getOptionValueSource(name) === 'default')
  );
  return { flags, input: command.args, parserDefaults };
}
