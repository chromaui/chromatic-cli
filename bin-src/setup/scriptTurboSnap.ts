import { parseArgsStringToArgv } from 'string-argv';

import { looseName } from '../../node-src/lib/parseCommand';
import { resolveOnlyChanged } from '../../node-src/lib/turbosnap/onlyChanged';
import { buildOptions } from './buildCommandChecks';
import { chromaticArguments, openQuote } from './chromaticScript';
import type { DoctorInput } from './doctorInput';

/**
 * Whether doctor can't read the chromatic script's arguments as the shell passes them: it can't
 * read them at all, a build refuses them only as doctor reads a variable or escape, they hold a
 * backslash, or they leave a quote open. An open quote means chromaticArguments cut the script at
 * a quoted &&, ; or |, so a later spelling of --only-changed, which overrides an earlier one, is
 * lost even when buildOptions read the rest.
 *
 * @param build What buildOptions found.
 * @param script The script's command.
 *
 * @returns True when doctor may have misread them.
 */
function unreadAsPassed(build: ReturnType<typeof buildOptions>, script?: string) {
  if (build.unreadable !== undefined || build.readable === false) return true;
  if (openQuote(chromaticArguments(script) ?? '')) return true;
  return build.refused !== undefined && !!build.variables;
}

/**
 * The text up to the first &, ; or | outside quotes, where the shell ends the command. Read before
 * splitting into words, which drops the quotes around a value such as --log-prefix "|".
 *
 * @param text The text.
 *
 * @returns The text before that operator, or all of it.
 */
function untilUnquotedOperator(text: string) {
  let open: string | undefined;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    // A backslash outside single quotes makes the next character text, as in build\|.
    if (character === '\\' && open !== "'") index++;
    else if (open === undefined && (character === '"' || character === "'")) open = character;
    else if (character === open) open = undefined;
    else if (open === undefined && /[&;|]/.test(character)) return text.slice(0, index);
  }
  return text;
}

/**
 * The values every --only-changed in the script passes, as written, read from its words.
 * chromaticArguments cuts the script at &&, ; or | even inside quotes, so this reads on from where
 * its arguments start, up to the first of those outside quotes.
 *
 * @param script The script's command.
 *
 * @returns Each value, true for a bare flag.
 */
function onlyChangedValues(script = '') {
  const args = chromaticArguments(script) ?? '';
  const command = untilUnquotedOperator(script.slice(Math.max(script.indexOf(args), 0)));
  // string-argv doesn't read escapes, such as \" inside quotes, so it can merge words and hide the
  // flag. With a backslash, any spelling of the flag in the text counts as one doctor can't read.
  if (command.includes('\\') && /--only[-_]?changed/i.test(command)) return [true];
  const argv = parseArgsStringToArgv(command);
  return argv.flatMap((argument, index) => {
    // A build reads the flag in any case, camelCase or with underscores, such as --onlyChanged.
    // It takes two spellings at once and the later wins, so only all false counts as off.
    const [flag, ...value] = argument.split('=');
    if (looseName(flag) !== '--only-changed') return [];
    if (value.length > 0) return [value.join('=')];
    // The flag may be the last word.
    const next = argv.at(index + 1);
    return [next !== undefined && !next.startsWith('-') ? next : true];
  });
}

/**
 * The branch globs of a build whose script's own --only-changed turns TurboSnap on.
 *
 * @param build What buildOptions found.
 *
 * @returns The glob --only-changed limits TurboSnap to and the one --no-only-changed turns it off
 * on, or undefined when the script doesn't turn it on.
 */
function turnedOnGlobs(build: ReturnType<typeof buildOptions>) {
  const { options, scriptFlags } = build;
  if (!options || scriptFlags.onlyChanged === undefined) return undefined;
  const value = resolveOnlyChanged(options);
  if (value === false) return undefined;
  return { only: typeof value === 'string' ? value : undefined, except: options.noOnlyChanged };
}

/**
 * Whether the chromatic script's own --only-changed turns TurboSnap on, read as a build reads it.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The script, with the branch glob --only-changed limits TurboSnap to and the one
 * --no-only-changed turns it off on; unknown when it passes --only-changed with a value other than
 * false but doctor can't read its arguments as the shell passes them, such as with a variable, a
 * backslash or a config file doctor didn't load; or undefined when it doesn't turn TurboSnap on,
 * or a build refuses it.
 */
export function scriptTurnsOnTurboSnap(input: DoctorInput) {
  const build = buildOptions(input);
  const { scriptName } = build;
  if (!scriptName) return undefined;
  const script = input.packageJson?.scripts?.[scriptName];
  if (unreadAsPassed(build, script)) {
    const values = onlyChangedValues(script);
    return values.every((value) => value === 'false') ? undefined : { scriptName, unknown: true };
  }
  const globs = turnedOnGlobs(build);
  if (!globs) return undefined;
  // Doctor doesn't fill in variables, so a glob with one names no branch it can show.
  if ([globs.only, globs.except].some((glob) => glob?.includes('$'))) {
    return { scriptName, unknown: true };
  }
  return { scriptName, ...globs };
}

/**
 * Finds a package script that turns TurboSnap on outside the config file.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The script's name, or undefined.
 */
export function onlyChangedScript(input: DoctorInput) {
  const scripts: Record<string, string> = input.packageJson?.scripts ?? {};
  return Object.keys(scripts).find(
    (name) =>
      /\bchromatic\b/.test(scripts[name]) &&
      /--only-changed(?!=false)(?=[\s=]|$)/.test(scripts[name])
  );
}

/**
 * Finds a package script that turns TurboSnap off outside the config file.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The script's name, or undefined.
 */
export function onlyChangedOffScript(input: DoctorInput) {
  const scripts: Record<string, string> = input.packageJson?.scripts ?? {};
  return Object.keys(scripts).find(
    (name) =>
      /\bchromatic\b/.test(scripts[name]) &&
      // `--no-only-changed <branch>` only turns it off on that branch.
      /--(?:no-only-changed(?:=|(?!\s+[^\s&|;-]))|only-changed=false)(?=[\s&|;]|$)/.test(
        scripts[name]
      )
  );
}
