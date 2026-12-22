import { Command, CommanderError, Option } from 'commander';

import { exitCodes } from './setExitCode';

/**
 * Arguments a command can't run with, such as an unknown flag or a value that isn't one of a
 * flag's choices. The CLI prints the message and exits with `exitCode` before anything runs.
 */
export class ArgumentError extends Error {
  readonly exitCode = exitCodes.INVALID_OPTIONS;

  constructor(message: string) {
    super(message);
    this.name = 'ArgumentError';
  }
}

/**
 * commander's error for an unknown command or flag, with its "Did you mean …?" when it has one.
 *
 * @param word An unknown command, such as `trce`, or flag, such as `--onlychanged`. A flag's value
 * is left out, since a mistyped flag can carry a secret, as in --projet-token=….
 * @param candidates The commands, or the flags.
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
 * Collects every value of a flag that can be set more than once into an array. Declare a
 * repeatable option with `.argParser(collect)`; `parseCommand` then fills it with `[]` when unset.
 *
 * @param value The value after this occurrence of the flag.
 * @param previous The values collected so far.
 *
 * @returns The values so far, with this one added.
 */
export const collect = (value: string, previous: string[] = []) => [...previous, value];

// What a repeatable flag's --no- form reaches commander as, so it keeps its place among the
// values; parseCommand turns it into false, as meow read it.
const NEGATED = '\0no';

const takesValue = (option: Option) => option.required || option.optional;
const isRepeatable = (option: Option) => option.parseArg === collect;
// The values a boolean flag takes, as in --ci=1 for CI=1.
const BOOLEAN_WORDS: Record<string, 'true' | 'false'> = {
  true: 'true',
  false: 'false',
  1: 'true',
  0: 'false',
};

// Whether commander reads an argument as an option rather than a value.
const looksLikeFlag = (argument: string) => argument.length > 1 && argument.startsWith('-');

// The forms `readLikeMeow` adds, which aren't declared and help doesn't list.
const added = new WeakSet<Option>();
// The main command's flags that take no value and have no default; see `matchAnySpelling`.
const anySpelling = new WeakSet<Option>();
// Hidden options that only a value after a `--no-` flag reaches; see `takeValueAfterNegation`.
const afterNegation = new WeakMap<Option, string>();

/**
 * Lets a `--no-` flag take a value, as in `--no-only-changed <branch>` or `--no-only-changed=`,
 * by reading it as a hidden option that takes one. Without a value, the `--no-` flag keeps its
 * meaning. The hidden option can't be passed by its own name.
 *
 * @param option The hidden option that holds the value.
 * @param negated The `--no-` flag, such as `--no-only-changed`.
 */
export function takeValueAfterNegation(option: Option, negated: string) {
  afterNegation.set(option, negated);
}

const routedOnly = (option: Option) => afterNegation.has(option);

/**
 * Lets a main command option match regardless of case or of underscores when it takes no value and
 * has no default, as meow read those. meow read other flags that take no value, such as a
 * subcommand's or a `--no-` flag, only by their own name.
 *
 * @param option An option of the main command.
 */
export function matchAnySpelling(option: Option) {
  if (!takesValue(option) && !option.negate) anySpelling.add(option);
}

/**
 * Accepts `--no-<flag>` for every flag without choices, and `--<flag>` for every `--no-<flag>`, as
 * meow did, and ignores extra words.
 *
 * @param command The command to adjust.
 */
function readLikeMeow(command: Command) {
  command.allowExcessArguments();
  for (const option of command.options) {
    if (
      !option.long ||
      option.argChoices ||
      option.long === '--version' ||
      added.has(option) ||
      routedOnly(option)
    ) {
      continue;
    }
    const other = option.negate ? `--${option.long.slice(5)}` : `--no-${option.long.slice(2)}`;
    if (!command.options.some((o) => o.long === other)) {
      const form = new Option(other).hideHelp();
      added.add(form);
      command.addOption(form);
    }
  }
}

/**
 * The long flags declared on a command, which suggestions for an unknown flag come from.
 *
 * @param command The command.
 *
 * @returns The flags, such as `--only-changed`.
 */
const declaredFlags = (command: Command) =>
  command.options
    .filter((o) => o.long && !added.has(o) && !routedOnly(o))
    .map((o) => o.long as string);

/**
 * The option a flag names on the command, if any. Long flags match their kebab-case or camelCase
 * spelling, such as --projectToken for --project-token. A flag that takes one value, or one in
 * `anySpelling`, also matches regardless of case or of underscores, such as --build_script_name or
 * --DRY-RUN, as meow read them.
 *
 * @param command The command.
 * @param flag The flag, without any `=value`.
 *
 * @returns The option, or `help` for the command's help flag.
 */
const exactName = (flag: string) =>
  flag.startsWith('--')
    ? `--${flag.slice(2).replaceAll(/([\da-z])([A-Z])/g, (_, a, b) => `${a}-${b.toLowerCase()}`)}`
    : flag;

export const looseName = (flag: string) =>
  flag.startsWith('--')
    ? `--${flag
        .slice(2)
        .replaceAll(/([\da-z])([A-Z])/g, '$1-$2')
        .replaceAll('_', '-')
        .toLowerCase()}`
    : flag;

/**
 * The name a flag has as findOption reads it: a `--no-` flag in any case or with underscores after
 * `--no-`, such as --no-ONLY-CHANGED, and any other flag by its exact name.
 *
 * @param flag The flag, without any `=value`.
 *
 * @returns The flag's name.
 */
export const negationName = (flag: string) =>
  flag.startsWith('--no-') ? `--no-${looseName(`--${flag.slice(5)}`).slice(2)}` : exactName(flag);

// Whether meow read the option in any case or with underscores: one with a single value and no
// default, or one in `anySpelling`.
const matchesAnySpelling = (option: Option) =>
  !isRepeatable(option) &&
  option.defaultValue === undefined &&
  (takesValue(option) || anySpelling.has(option));

function findOption(command: Command, flag: string) {
  const options = command.options.filter((o) => !routedOnly(o));
  const exact = exactName(flag);
  const loose = looseName(flag);
  const anyCase = (name: string) =>
    options.find((o) => !o.negate && o.long === name && matchesAnySpelling(o));
  // --no- followed by another spelling of such a flag, as in --no-DRY-RUN, is its negation.
  const negated = flag.startsWith('--no-') ? anyCase(looseName(`--${flag.slice(5)}`)) : undefined;
  const option =
    // A --no- flag spelled as one word, as in --noFileHashing, isn't its negation.
    options.find(
      (o) => (o.long === exact || o.short === exact) && (!o.negate || flag.startsWith('--no-'))
    ) ??
    anyCase(loose) ??
    (negated && options.find((o) => o.negate && o.long === `--no-${negated.long?.slice(2)}`));
  if (option) return option;
  // The help flag isn't one of the command's options, but help lists it when it's on.
  const help = command
    .createHelp()
    .visibleOptions(command)
    .find((o) => !command.options.includes(o) && (o.long === loose || o.short === loose));
  return help ? 'help' : undefined;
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
 * @param command The command whose options are declared.
 * @param argv The arguments.
 *
 * @returns The arguments for commander, the unknown flags' names, the boolean flags given another
 * value, the flags missing their value, whether help was asked for, and the error for a flag set
 * more than once.
 */
// eslint-disable-next-line complexity, max-statements -- one pass over the arguments, case by case
export function adaptArgv(command: Command, argv: string[]) {
  readLikeMeow(command);
  const end = argv.includes('--') ? argv.indexOf('--') : argv.length;
  const rest = argv.slice(0, end);
  const args: string[] = [];
  const unknown: string[] = [];
  const notBoolean: string[] = [];
  const missing: Option[] = [];
  let help = false;
  const positive = (option: Option) =>
    option.negate ? command.options.find((o) => o.long === `--${option.long?.slice(5)}`) : option;
  // Flags that take one value, by spelling as meow keyed them: a flag's kebab-case and camelCase
  // names and its short flag are one spelling, and each other spelling, such as
  // --build_script_name, is a flag of its own. --no-x counts as setting --x. Each spelling holds
  // how often it's set and where its values are in args.
  const spellings = new Map<string, { option: Option; count: number; at: number[] }>();
  const setOnce = (option: Option, flag?: string) => {
    const name = option.attributeName();
    const key =
      !flag || [option.long, option.short].includes(exactName(flag)) ? name : `${name} ${flag}`;
    const spelling = spellings.get(key) ?? { option, count: 0, at: [] };
    spelling.count++;
    spelling.at.push(args.length);
    spellings.set(key, spelling);
    return spelling;
  };
  // meow read --no-x for a flag with choices as the value false, which isn't one of them.
  const negatedChoice = (flag: string) => {
    const option =
      flag.startsWith('--no-') && !flag.includes('=') && findOption(command, `--${flag.slice(5)}`);
    return option instanceof Option && option.argChoices ? option : undefined;
  };
  // A known flag, or a group of short flags that starts with one, such as -yh.
  const isKnownFlag = (argument: string) =>
    looksLikeFlag(argument) &&
    (!!findOption(
      command,
      argument.startsWith('--') ? argument.split('=')[0] : argument.slice(0, 2)
    ) ||
      !!negatedChoice(argument));
  // Letters after an unknown one in a group, as in -Tchpt_…, can be a value. As meow read them,
  // each is a flag of its own, taking no attached value and not asking for help, and unknown ones
  // aren't reported.
  let quietNext = false;

  for (let index = 0; index < rest.length; index++) {
    const argument = rest[index];
    const quiet = quietNext;
    quietNext = false;
    // Whether the next argument is the rest of this group, which is never a value.
    let groupRest = false;
    if (!looksLikeFlag(argument)) {
      args.push(argument);
      continue;
    }
    const long = argument.startsWith('--');
    const [whole, ...value] = long || argument[2] === '=' ? argument.split('=') : [argument];
    let flag = whole;
    const inline = value.length > 0 ? value.join('=') : undefined;

    // A group of short flags, such as -yt: -y, then -t. A letter that requires a value takes the
    // rest of the group, as in -tchpt_… or -ddist. One with an optional value does too, unless the
    // next letter is another option, as in -bt.
    const first = !long && flag.length > 2 ? findOption(command, flag.slice(0, 2)) : undefined;
    // An unknown first letter, as in -zc: -z is unknown, then -c reads on, as meow read it.
    if (!long && flag.length > 2 && !first) {
      if (!quiet) unknown.push(flag.slice(0, 2));
      rest.splice(index + 1, 0, `-${flag.slice(2)}`);
      groupRest = true;
      quietNext = true;
      continue;
    }
    if (
      first instanceof Option &&
      takesValue(first) &&
      !quiet &&
      (first.required || !(findOption(command, `-${flag[2]}`) instanceof Option))
    ) {
      if (!isRepeatable(first)) setOnce(first);
      args.push(`${first.long}=${flag.slice(2)}`);
      continue;
    }
    if (first) {
      rest.splice(index + 1, 0, `-${flag.slice(2)}`);
      groupRest = true;
      quietNext = quiet;
      if (first === 'help') {
        help ||= !quiet;
        continue;
      }
      // A letter that takes a value reads on as a flag of its own, with no value.
      flag = flag.slice(0, 2);
    }

    // A value after a --no- flag that takes one, as in --no-only-changed <branch>.
    const routed = long && command.options.find((o) => afterNegation.get(o) === negationName(flag));
    if (routed) {
      const next = rest[index + 1];
      const routedValue =
        inline ?? (index + 1 < rest.length && !looksLikeFlag(next) ? next : undefined);
      if (routedValue !== undefined) {
        if (inline === undefined) index++;
        setOnce(routed);
        args.push(`${routed.long}=${routedValue}`);
        continue;
      }
    }
    const option = findOption(command, flag);
    if (option === 'help') {
      help ||= !quiet;
      continue;
    }
    const choices = !option && inline === undefined && negatedChoice(flag);
    if (choices) {
      setOnce(choices, `--${flag.slice(5)}`);
      args.push(`${choices.long}=false`);
      continue;
    }
    if (!option) {
      if (!quiet) unknown.push(flag);
      // meow read the word after an unknown flag as its value.
      if (inline === undefined && index + 1 < rest.length && !looksLikeFlag(rest[index + 1])) {
        index++;
      }
      continue;
    }
    // meow read --no-x=value as an unrelated flag, not as --no-x.
    if (option.negate && inline !== undefined) {
      unknown.push(flag);
      continue;
    }
    if (!takesValue(option)) {
      // --no-x for a flag x that takes a value.
      const target = positive(option);
      if (target && takesValue(target)) {
        if (isRepeatable(target)) {
          args.push(`${target.long}=${NEGATED}`);
          continue;
        }
        setOnce(target, `--${flag.slice(5)}`);
      }
      let literal = inline === undefined ? undefined : (BOOLEAN_WORDS[inline] ?? inline);
      // meow read a true or false after a boolean flag as its value, as in --dry-run false; so
      // does a 1 or 0, so --ci 0 doesn't turn --ci on.
      const next = rest[index + 1];
      if (literal === undefined && !option.negate && Object.hasOwn(BOOLEAN_WORDS, next)) {
        literal = BOOLEAN_WORDS[next];
        index++;
      }
      if (literal === undefined) args.push(long ? `${option.long}` : flag);
      else if (literal === 'true' && !option.negate) args.push(`${option.long}`);
      else if (literal === 'false' && !option.negate) args.push(`--no-${option.long?.slice(2)}`);
      else notBoolean.push(option.long ?? flag);
      continue;
    }
    // meow dropped a repeatable flag's empty value at the very end of argv, as in a trailing
    // --project-token=, and kept it anywhere else; it read -t= as -t with no value.
    const last = end === argv.length && index === rest.length - 1;
    if (isRepeatable(option) && inline === '' && (last || !long)) {
      continue;
    }
    const spelling = isRepeatable(option) ? undefined : setOnce(option, flag);
    let optionValue = inline;
    // A required value can start with one dash, as in --log-prefix -x, unless it's a known flag.
    // A long flag is never a value, so a mistyped one after a flag whose variable is unset, as in
    // --branch-name --dryrun, is refused rather than read as the branch.
    if (optionValue === undefined && !groupRest && index + 1 < rest.length) {
      const next = rest[index + 1];
      const isValue = option.required
        ? !next.startsWith('--') && !isKnownFlag(next)
        : !looksLikeFlag(next);
      if (isValue) {
        optionValue = next;
        index++;
      }
    }
    if (optionValue !== undefined) args.push(`${option.long}=${optionValue}`);
    // Such as `--branch-name $BRANCH` with $BRANCH unset. The project token is exempt: CI on
    // Dependabot and fork PRs runs `--skip <branch> --project-token $SECRET` with an empty secret,
    // which skips without a token, and a build without one already stops with its own error.
    else if (option.required && last && option.long !== '--project-token') missing.push(option);
    // A bare flag with a default, as in trace --stats-file, keeps the default, as meow read it.
    else if (!isRepeatable(option) && option.defaultValue === undefined) {
      args.push(`${option.long}=`);
    } else spelling?.at.pop();
  }
  // Of an option's spellings, the one first used last wins, as meow's keys did: only its values
  // reach commander, which checks them against any choices, and only it can't be set twice.
  const winners = new Map<Option, string>();
  for (const [key, { option }] of spellings) winners.set(option, key);
  const dropped = new Set<number>();
  let repeated: string | undefined;
  for (const [key, { option, count, at }] of spellings) {
    if (winners.get(option) !== key) for (const index of at) dropped.add(index);
    else if (count > 1) repeated ??= `The flag ${option.long} can only be set once.`;
  }
  return {
    args: [...args.filter((_, at) => !dropped.has(at)), ...argv.slice(end)],
    unknown,
    notBoolean,
    missing,
    help,
    repeated,
  };
}

/**
 * Parses arguments with a commander command, reading them the way meow did (see `adaptArgv`).
 * Prints nothing and ignores help flags: the CLI's program shows help.
 *
 * @param command The command whose options are declared.
 * @param argv The arguments.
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
