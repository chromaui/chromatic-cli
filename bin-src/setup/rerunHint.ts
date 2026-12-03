// Quotes an argument for a POSIX shell when it needs it.
const shellQuote = (argument: string) =>
  /^[\w@%+=:,./-]+$/.test(argument) ? argument : `'${argument.replaceAll("'", String.raw`'\''`)}'`;

// Doctor's own flags, which the rerun command sets itself, with dashes dropped: the parser also
// takes camelCase, such as --projectToken.
const RERUN_DROPPED = new Set(['fix', 'nofix', 'yes', 'noyes']);
// The project token's long flag; its value is a secret, kept out of printed commands.
const SECRET_FLAG = 'projecttoken';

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
 * @param extra Arguments to add, such as --fix.
 *
 * @returns The command, quoted for a POSIX shell.
 */
export function doctorCommand(argv: string[], extra: string[]) {
  const kept: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const [name] = argument.split('=');
    if (name.startsWith('--')) {
      const flag = name.replaceAll('-', '').toLowerCase();
      if (RERUN_DROPPED.has(flag)) continue;
      if (flag === SECRET_FLAG) {
        // The value is the next argument unless it's attached with =.
        if (!argument.includes('=')) index += 1;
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
