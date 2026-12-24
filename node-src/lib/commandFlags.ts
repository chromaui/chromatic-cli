import { Command, Option } from 'commander';

// How a command's flags are declared beyond what commander reads, and how a flag is found by any
// spelling meow read. `adaptArgv` in parseCommand.ts reads arguments with them.

/**
 * Collects every value of a flag that can be set more than once into an array. Declare a
 * repeatable option with `.argParser(collect)`; `parseCommand` then fills it with `[]` when unset.
 */
export const collect = (value: string, previous: string[] = []) => [...previous, value];

// What a repeatable flag's --no- form reaches commander as, so it keeps its place among the
// values; parseCommand turns it into false, as meow read it.
export const NEGATED = '\0no';

export const takesValue = (option: Option) => option.required || option.optional;
export const isRepeatable = (option: Option) => option.parseArg === collect;
// The values a boolean flag takes, as in --ci=1 for CI=1.
export const BOOLEAN_WORDS: Record<string, 'true' | 'false'> = {
  true: 'true',
  false: 'false',
  1: 'true',
  0: 'false',
};

// Whether commander reads an argument as an option rather than a value.
export const looksLikeFlag = (argument: string) => argument.length > 1 && argument.startsWith('-');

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
 */
export function takeValueAfterNegation(option: Option, negated: string) {
  afterNegation.set(option, negated);
}

const routedOnly = (option: Option) => afterNegation.has(option);

/**
 * Lets a main command option match regardless of case or of underscores when it takes no value and
 * has no default, as meow read those. meow read other flags that take no value, such as a
 * subcommand's or a `--no-` flag, only by their own name.
 */
export function matchAnySpelling(option: Option) {
  if (!takesValue(option) && !option.negate) anySpelling.add(option);
}

/**
 * Accepts `--no-<flag>` for every flag without choices, and `--<flag>` for every `--no-<flag>`, as
 * meow did, and ignores extra words.
 */
export function readLikeMeow(command: Command) {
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
 */
export const declaredFlags = (command: Command) =>
  command.options
    .filter((o) => o.long && !added.has(o) && !routedOnly(o))
    .map((o) => o.long as string);

/** --projectToken and other camelCase spellings of a long flag, in kebab-case. */
export const exactName = (flag: string) =>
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
 */
export const negationName = (flag: string) =>
  flag.startsWith('--no-') ? `--no-${looseName(`--${flag.slice(5)}`).slice(2)}` : exactName(flag);

/** The hidden option a value after `flag`, a `--no-` flag, goes to; see `takeValueAfterNegation`. */
export const optionAfterNegation = (command: Command, flag: string) =>
  command.options.find((o) => afterNegation.get(o) === negationName(flag));

// Whether meow read the option in any case or with underscores: one with a single value and no
// default, or one in `anySpelling`.
const matchesAnySpelling = (option: Option) =>
  !isRepeatable(option) &&
  option.defaultValue === undefined &&
  (takesValue(option) || anySpelling.has(option));

/**
 * The option a flag names on the command, if any. Long flags match their kebab-case or camelCase
 * spelling, such as --projectToken for --project-token. A flag that takes one value and has no
 * default, or one in `anySpelling`, also matches regardless of case or of underscores, such as
 * --build_script_name or --DRY-RUN, as meow read them. `flag` has no `=value`.
 *
 * @returns The option, or `help` for the command's help flag.
 */
export function findOption(command: Command, flag: string) {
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
