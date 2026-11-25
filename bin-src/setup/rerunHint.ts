// Quotes an argument for a POSIX shell when it needs it.
const shellQuote = (argument: string) =>
  /^[\w@%+=:,./-]+$/.test(argument) ? argument : `'${argument.replaceAll("'", String.raw`'\''`)}'`;

// Long flags the rerun command leaves out, with dashes dropped (the parser also takes camelCase,
// such as --projectToken), and whether each takes a value: doctor's own flags, which the command
// sets itself, and the project token, a secret kept out of printed commands.
const RERUN_DROPPED = new Map([
  ['fix', false],
  ['nofix', false],
  ['yes', false],
  ['noyes', false],
  ['projecttoken', true],
]);

// A long flag's name without dashes or case, as the parser matches it.
const flagName = (argument: string) => argument.split('=')[0].replaceAll('-', '').toLowerCase();

/**
 * What the rerun command keeps of a group of short flags. Short flags can be grouped, as in
 * -yt <token>, and take a value after =, as in -c=my.json. Everything after -t is its value, else
 * the next argument is; a group with -t is left out whole. -y goes, even grouped as in -yc, since
 * the rerun adds what it needs.
 *
 * @param argument An argument that starts with one dash.
 *
 * @returns The argument to keep, if any, and whether the next argument is a token to leave out.
 */
function rerunShortFlags(argument: string) {
  const [letters, ...value] = argument.slice(1).split('=');
  const attached = value.length > 0 ? `=${value.join('=')}` : '';
  if (letters.includes('t')) {
    return { tokenNext: !attached && letters.indexOf('t') === letters.length - 1 };
  }
  const rest = letters.replaceAll('y', '');
  return { kept: rest ? `-${rest}${attached}` : undefined, tokenNext: false };
}

/**
 * The command to run doctor again with the same arguments, such as --config-file, plus more, so a
 * copied hint checks and fixes the same files. A project token is left out, since the hint is
 * printed.
 *
 * @param argv The arguments doctor ran with.
 * @param extra Arguments to add, such as --fix. A flag here replaces the same flag in argv, with its
 * value, such as --project or --apply.
 *
 * @returns The command, quoted for a POSIX shell.
 */
export function doctorCommand(argv: string[], extra: string[]) {
  const dropped = new Map([
    ...RERUN_DROPPED,
    ...extra.flatMap((argument, index) =>
      argument.startsWith('--')
        ? [[flagName(argument), !(extra[index + 1] ?? '-').startsWith('-')] as const]
        : []
    ),
  ]);
  const kept: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument.startsWith('--')) {
      const takesValue = dropped.get(flagName(argument));
      if (takesValue !== undefined) {
        // The value is the next argument unless it's attached with =.
        if (takesValue && !argument.includes('=')) index += 1;
        continue;
      }
    } else if (/^-[a-z]/i.test(argument)) {
      const short = rerunShortFlags(argument);
      if (short.tokenNext) index += 1;
      if (short.kept) kept.push(short.kept);
      continue;
    }
    kept.push(argument);
  }
  return [
    'npx chromatic doctor',
    ...[...kept, ...extra].map((argument) => shellQuote(argument)),
  ].join(' ');
}
