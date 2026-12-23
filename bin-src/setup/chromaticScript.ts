import path from 'node:path';

import { Command } from 'commander';
import { parseArgsStringToArgv } from 'string-argv';

import { addMainOptions, type Flags, parseMainCommand } from '../../node-src/options';
import { extraWords, extraWordsMessage } from '../unknownInput';
import { OTHER_PACKAGE } from './buildCommandKind';
import type { PackageManager } from './install';

const SUBCOMMANDS =
  /^(init|doctor|trace|turbosnap-manifest|trim-stats-file|generate-manifest|react-native-build)\b/;

// What may come before a command: variables (`CI=1`) and an env wrapper (`dotenv -e .env --`,
// `cross-env X=1`, `env-cmd`).
const PREFIX = String.raw`(?:\w+=\S*\s+)*(?:(?:dotenv|cross-env|env-cmd)(?:\s+(?:--|\w+=\S*|--?[^\s-]\S*(?:\s+(?!-|chromatic\b)[^\s=]+)?))*\s+)?`;

// A command that runs the CLI, with its arguments: `chromatic --exit-zero-on-changes`, after the
// prefix or a package runner (`npx -y`, `pnpx`, `pnpm exec`, `yarn dlx`, `npm exec --`, `bunx`, `bun x`), or
// as `./node_modules/.bin/chromatic`. Not `echo chromatic`.
// eslint-disable-next-line security/detect-non-literal-regexp -- the pattern only interpolates PREFIX above
const RUNS_CLI = new RegExp(
  String.raw`^${PREFIX}(?:(?:npx|pnpx|bunx|bun\s+x|pnpm(?:\s+(?:dlx|exec))?|yarn(?:\s+(?:dlx|exec))?|npm\s+exec)\s+(?:-\S+\s+)*)?(?:\.\/)?(?:node_modules\/\.bin\/)?chromatic(?:@\S*)?(?=\s|$)(.*)$`
);

// A command that runs a package script, with the runner, the script's name and what follows it:
// `npm run X -- args`, `yarn [run] X args`, `pnpm [run] X args` or `bun run X args`, with the
// runner's own flags before `run` or the name, as in `npm --silent run X` and `npm run -s X`.
// eslint-disable-next-line security/detect-non-literal-regexp -- the pattern only interpolates PREFIX above
const RUNS_SCRIPT = new RegExp(
  String.raw`^${PREFIX}(npm(?:\s+-\S+)*\s+run|yarn(?:(?:\s+-\S+)*\s+run)?|pnpm(?:(?:\s+-\S+)*\s+run)?|bun(?:\s+-\S+)*\s+run)\s+((?:-\S+\s+)*)(\S+)(.*)$`
);

// A standalone `--`, after which the CLI reads no flags.
const END_OF_FLAGS = /(?:^|\s)--(?=\s|$)/;

/**
 * What a runner adds to the end of the script it runs, as npm 10 and 12, Yarn 1 and 4, pnpm 12
 * and Bun do: npm passes the words before `--` that aren't its own flags, and everything after
 * `--`; Bun and Yarn 1 drop a leading `--`; Yarn 4 and pnpm pass everything, `--` included.
 *
 * @param runner The runner, such as `npm run`.
 * @param rest What follows the script's name.
 * @param packageManager The project's package manager, which tells Yarn 1 from Yarn 4.
 *
 * @returns The arguments.
 */
function passedArguments(runner: string, rest: string, packageManager?: PackageManager) {
  if (runner.startsWith('npm')) {
    const [before, ...after] = rest.split(END_OF_FLAGS);
    const words = before.split(/\s+/).filter((word) => word && !word.startsWith('-'));
    return [...words, after.join(' -- ')].join(' ');
  }
  const dropsSeparator =
    runner.startsWith('bun') || (runner.startsWith('yarn') && packageManager === 'yarn-classic');
  return dropsSeparator ? rest.replace(/^\s*--(?=\s|$)/, '') : rest;
}

/**
 * The package script a command runs, with what the runner adds to its end. `yarn exec`,
 * `pnpm exec` and their `dlx` run a package, even when a script has that name. `yarn run` and
 * `bun run` run the package's binary when no script has its name; `npm run` and `pnpm run` fail.
 *
 * @param command One command of a script.
 * @param scripts The package's scripts.
 * @param packageManager The project's package manager.
 *
 * @returns The script's name and the command it runs, or undefined when it runs none of them.
 */
function scriptRun(
  command: string,
  scripts: Record<string, string>,
  packageManager?: PackageManager
) {
  const match = RUNS_SCRIPT.exec(command);
  if (!match) return undefined;
  const [, runner, options, name, rest] = match;
  // A script in another workspace, such as `npm --workspace=packages/ui run X`, isn't this one.
  if (OTHER_PACKAGE.test(`${runner} ${options}`)) return undefined;
  const passed = passedArguments(runner, rest, packageManager).trim();
  if (!Object.hasOwn(scripts, name)) {
    return /^(?:yarn|bun)\s.*\brun$/.test(runner)
      ? { name, ran: `${name} ${passed}`.trim() }
      : undefined;
  }
  if (!runner.endsWith('run') && (name === 'exec' || name === 'dlx')) return undefined;
  return { name, ran: `${scripts[name]} ${passed}`.trim() };
}

/**
 * The arguments of each command in a script that runs a Chromatic build, and not one of the CLI's
 * utility subcommands. Given the package's scripts, a command that runs one of them, such as
 * `npm run chromatic -- --only-changed`, counts as that script with the arguments the runner adds
 * to its end.
 *
 * @returns Each build's arguments as written, in order.
 */
function chromaticCommands(
  script: string,
  scripts?: Record<string, string>,
  packageManager?: PackageManager,
  followed: ReadonlySet<string> = new Set()
): string[] {
  return script.split(/&&|\|\||[;|]/).flatMap((command) => {
    const run = scripts && scriptRun(command.trim(), scripts, packageManager);
    if (run) {
      if (followed.has(run.name)) return [];
      return chromaticCommands(run.ran, scripts, packageManager, new Set(followed).add(run.name));
    }
    const match = RUNS_CLI.exec(command.trim());
    return match !== null && !SUBCOMMANDS.test(match[1].trim()) ? [match[1].trim()] : [];
  });
}

/**
 * The arguments a script passes to a Chromatic build: those of its first command that runs one.
 *
 * @param script The script's command.
 * @param scripts The package's scripts, to follow a command that runs one of them.
 *
 * @returns The arguments as written, or undefined when the script runs no build.
 */
export const chromaticArguments = (script = '', scripts?: Record<string, string>) =>
  chromaticCommands(script, scripts).at(0);

/**
 * The first package script with a Chromatic build whose arguments match a pattern, reading only
 * each chromatic command's own flags, before any `--`, and following the scripts it runs.
 *
 * @param scripts The package's scripts.
 * @param pattern What a build's arguments must match; any build counts without it.
 * @param packageManager The project's package manager, which decides what a runner passes on.
 *
 * @returns The script's name, or undefined.
 */
export function scriptRunningChromatic(
  scripts: Record<string, string> = {},
  pattern?: RegExp,
  packageManager?: PackageManager
) {
  return Object.keys(scripts).find((name) =>
    chromaticCommands(scripts[name], scripts, packageManager).some(
      (args) => !pattern || pattern.test(args.split(END_OF_FLAGS)[0])
    )
  );
}

/**
 * The flags of each Chromatic build a script runs, before its `--`, such as
 * `--only-changed=release/*` behind `npm run visuals`.
 *
 * @param script The script's command.
 * @param scripts The package's scripts.
 * @param packageManager The project's package manager.
 *
 * @returns Each build's flags as written.
 */
export const chromaticFlags = (
  script = '',
  scripts?: Record<string, string>,
  packageManager?: PackageManager
) => chromaticCommands(script, scripts, packageManager).map((args) => args.split(END_OF_FLAGS)[0]);

/**
 * Whether a package script runs Chromatic on a prebuilt Storybook, which may have no stats file.
 *
 * @param scripts The package's scripts.
 * @param packageManager The project's package manager.
 *
 * @returns True when a chromatic command passes -d or --storybook-build-dir.
 */
export const scriptUploadsPrebuilt = (
  scripts?: Record<string, string>,
  packageManager?: PackageManager
) =>
  !!scriptRunningChromatic(
    scripts,
    /(?:^|\s)(?:-d|--storybook-build-dir)(?=[\s=]|$)/,
    packageManager
  );

const runsBuild = (script?: string) => chromaticArguments(script) !== undefined;

/**
 * The script that runs a Chromatic build, whatever it's called, such as "chromatic" or
 * "publish-visuals": the one named "chromatic" if it builds, else the first that does.
 */
export function chromaticScript(scripts: Record<string, string> = {}) {
  if (runsBuild(scripts.chromatic)) return 'chromatic';
  return Object.keys(scripts).find((name) => runsBuild(scripts[name]));
}

/**
 * Reads the chromatic script's flags as a build does.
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
 * out a value the shell may expand, and the whole script when a build refuses its flags, a quote
 * cuts it short, a backslash may escape what string-argv splits, it changes folders, or it reads
 * another config file than doctor did. Doctor then checks the options without the script's flags.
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
