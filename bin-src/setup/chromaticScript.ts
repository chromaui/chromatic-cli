import path from 'node:path';

import { Command } from 'commander';
import { parseArgsStringToArgv } from 'string-argv';

import { addMainOptions, type Flags, parseMainCommand } from '../../node-src/options';
import { extraWords, extraWordsMessage } from '../unknownInput';

const SUBCOMMANDS =
  /^(init|doctor|trace|turbosnap-manifest|trim-stats-file|generate-manifest|react-native-build)\b/;

// A command that runs the CLI, with its arguments: `chromatic --exit-zero-on-changes`, after
// variables (`CI=1`), an env wrapper (`dotenv -e .env --`, `cross-env X=1`, `env-cmd`) or a package
// runner (`npx -y`, `pnpm exec`, `yarn dlx`, `npm exec --`), or as
// `./node_modules/.bin/chromatic`. Not `echo chromatic`.
const RUNS_CLI =
  /^(?:\w+=\S*\s+)*(?:(?:dotenv|cross-env|env-cmd)(?:\s+(?:--|\w+=\S*|--?[^\s-]\S*(?:\s+(?!-|chromatic\b)[^\s=]+)?))*\s+)?(?:(?:npx|pnpm(?:\s+(?:dlx|exec))?|yarn(?:\s+(?:dlx|exec))?|npm\s+exec)\s+(?:-\S+\s+)*)?(?:\.\/)?(?:node_modules\/\.bin\/)?chromatic(?:@\S*)?(?=\s|$)(.*)$/;

/**
 * The arguments a script passes to a Chromatic build: those of its first command that runs the
 * CLI, and not one of its utility subcommands.
 *
 * @param script The script's command.
 *
 * @returns The arguments as written, or undefined when the script runs no build.
 */
export function chromaticArguments(script = '') {
  for (const command of script.split(/&&|\|\||[;|]/)) {
    const match = RUNS_CLI.exec(command.trim());
    if (match !== null && !SUBCOMMANDS.test(match[1].trim())) return match[1].trim();
  }
  return undefined;
}

const runsBuild = (script?: string) => chromaticArguments(script) !== undefined;

/**
 * The script that runs a Chromatic build, whatever it's called, such as "chromatic" or
 * "publish-visuals": the one named "chromatic" if it builds, else the first that does.
 *
 * @param scripts The package's scripts.
 *
 * @returns The script's name, if there is one.
 */
export function chromaticScript(scripts: Record<string, string> = {}) {
  if (runsBuild(scripts.chromatic)) return 'chromatic';
  return Object.keys(scripts).find((name) => runsBuild(scripts[name]));
}

/**
 * Reads the chromatic script's flags as a build does.
 *
 * @param argv The script's arguments.
 *
 * @returns The flags, or why the build would refuse them, such as an unknown flag.
 */
export function readScriptFlags(argv: string[]): { flags: Partial<Flags>; refused?: string } {
  try {
    // As parseArguments reads a build's arguments.
    const parser = addMainOptions(new Command('chromatic').helpOption(false));
    const { flags } = parseMainCommand(parser, argv);
    // The CLI refuses words after the flags, such as --ci extra; `chromatic main` runs a build.
    const command = addMainOptions(new Command('chromatic'));
    const words = extraWords(command, argv[0] === 'main' ? argv.slice(1) : argv).length;
    if (words > 0) return { flags: {}, refused: extraWordsMessage(words, 'chromatic') };
    return { flags };
  } catch (err) {
    return { flags: {}, refused: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * The quote a text leaves open, counting a quote inside the other kind as text, as a shell does.
 *
 * @param text The text.
 *
 * @returns The open quote, or undefined when every quote closes.
 */
export function openQuote(text: string) {
  let open: string | undefined;
  for (const character of text) {
    if (open === undefined && (character === '"' || character === "'")) open = character;
    else if (character === open) open = undefined;
  }
  return open;
}

// A value the shell may expand, such as $TOKEN or ~/config, which doctor reads as written.
const hasVariable = (value: unknown): boolean =>
  Array.isArray(value)
    ? value.some((item) => hasVariable(item))
    : typeof value === 'string' && /\$|^~/.test(value);

/**
 * Whether the chromatic script's build reads another config file than doctor did.
 *
 * @param flags The script's flags.
 * @param cwd Working directory Chromatic runs from.
 * @param configFile The config file doctor read, if any.
 *
 * @returns True when the script's --config-file names another file.
 */
export const readsOtherConfigFile = (flags: Partial<Flags>, cwd: string, configFile?: string) =>
  !!flags.configFile && path.resolve(cwd, flags.configFile) !== configFile;

// A command that changes folders, such as `cd packages/ui && chromatic`.
const CHANGES_FOLDER = /(?:^|&&|\|\||[;|])\s*(?:cd|pushd)(?=\s|$)/;

// Whether doctor can't read the script's arguments as the shell passes them: a quote cuts them
// short, a backslash may escape what string-argv splits, or the script changes folders first, so
// its paths are relative to a folder doctor doesn't follow.
const unreadable = (script: string, args: string) =>
  !!openQuote(args) || args.includes('\\') || CHANGES_FOLDER.test(script);

// --only-changed and --no-only-changed decide TurboSnap together.
const TURBOSNAP_FLAGS = new Set(['onlyChanged', 'noOnlyChanged']);

// The script's flags doctor uses: none the shell may expand, and neither TurboSnap flag when doctor's
// own flags set one.
function flagsDoctorReads(flags: Partial<Flags>, ownFlags: ReadonlySet<string>) {
  const replaced = [...TURBOSNAP_FLAGS].some((key) => ownFlags.has(key));
  const readable = Object.entries(flags).filter(
    ([key, value]) => !hasVariable(value) && !(replaced && TURBOSNAP_FLAGS.has(key))
  );
  return Object.fromEntries(readable) as Flags;
}

/**
 * The flags the chromatic script passes to a build, for the options doctor checks. Doctor leaves
 * out a value the shell may expand, and the whole script when a build refuses its flags, a quote cuts it
 * short, a backslash may escape what string-argv splits, it changes folders, or it reads another
 * config file than doctor did. Doctor then checks the options without them, as it did before it read the script.
 * Doctor's own flags stand for the ones CI passes instead, and --only-changed and --no-only-changed
 * decide TurboSnap together, so either replaces both of the script's.
 *
 * @param packageJson The project's package.json.
 * @param cwd Working directory Chromatic runs from.
 * @param configFile The config file doctor read, if any.
 * @param ownFlags The options doctor's own flags set.
 *
 * @returns The script's name and its flags, or undefined when there's none doctor can read.
 */
export function packageScriptFlags(
  packageJson: { scripts?: Record<string, string> } | undefined,
  cwd: string,
  configFile: string | undefined,
  ownFlags: ReadonlySet<string>
) {
  const scripts = packageJson?.scripts;
  const name = chromaticScript(scripts);
  const script = name ? scripts?.[name] : undefined;
  const args = chromaticArguments(script);
  if (!name || !args || unreadable(script ?? '', args)) return undefined;
  const { flags, refused } = readScriptFlags(parseArgsStringToArgv(args));
  if (refused !== undefined || readsOtherConfigFile(flags, cwd, configFile)) return undefined;
  return { name, flags: flagsDoctorReads(flags, ownFlags) };
}
