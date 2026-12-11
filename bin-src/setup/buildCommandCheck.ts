import path from 'node:path';

import { parseArgsStringToArgv } from 'string-argv';

import type { InitialContext } from '../../node-src';
import getEnvironment from '../../node-src/lib/getEnvironment';
import { getPartialOptions } from '../../node-src/lib/getOptions';
import parseArguments from '../../node-src/lib/parseArguments';
import { resolveOnlyChanged } from '../../node-src/lib/turbosnap/onlyChanged';
import type { Flags, Options } from '../../node-src/types';
import type { Check, Fix } from './checks';
import { matchesBranch } from './checks';
import { chromaticArguments, chromaticScript } from './chromaticScript';
import { configFix, DoctorInput, silentLog } from './doctorInput';

// A package runner in front of the tool it runs: `npx -y`, `pnpm --filter ui exec`, `yarn dlx`,
// `bunx`, or plain `yarn` and `pnpm` in front of a binary.
const RUNNER =
  /^(?:(?:npx|bunx|npm\s+exec|(?:pnpm|yarn)(?:\s+-\S+(?:\s+[^\s-]\S*)?)*\s+(?:exec|dlx))\s+(?:-\S+\s+)*|(?:yarn|pnpm)\s+(?=(?:turbo|nx|storybook|build-storybook)\b))/;
// npm with its own options before run, such as `npm -w packages/ui run build-storybook`.
const NPM_RUN = /^npm\s+(?:-\S+\s+(?:[^\s-]\S*\s+)?)*?(?:run|run-script)\s/;
// turbo as the program a runner starts, such as `yarn run turbo`. Elsewhere, as in
// `pnpm --filter ui turbo` or `pnpm --filter turbo build`, it may be an option's value.
const TURBO = /^(?:(?:yarn|pnpm)\s+(?:run\s+)?)?turbo\s/;
const TURBO_WORD = /(?:^|\s)turbo(?=\s|$)/;
const FORWARDS = [
  /^(?:\.\/)?(?:node_modules\/\.bin\/)?(?:storybook(?:@\S+)?\s+build|build-storybook)(?=\s|$)/,
  /^nx\s+run\b/,
  // yarn and pnpm pass a script's extra arguments on, as does bun run (best-effort, unverified).
  /^(?:yarn|pnpm|bun\s+run)\s/,
];
// The build command runs without a shell, so these reach the first program as arguments.
const SHELL_SYNTAX = /&&|\|\||[;|<>`$]/;
const SEPARATOR = /(?:^|\s)--(?=\s|$)/;
const STATS_FLAG = /--(?:webpack-)?stats-json\b/;
// The package script a runner starts, with no options that pick another workspace first.
const PACKAGE_SCRIPT =
  /^(?:npm\s+(?:run|run-script)|(?:yarn|pnpm)(?:\s+run)?|bun\s+run)\s+(?!(?:exec|dlx)\s)([^\s-]\S*)/;
// What a package script, which runs in a shell, sets before its command: variables
// (`NODE_OPTIONS=…`) and an env wrapper (`cross-env X=1`, `dotenv -e .env --`), which pass the
// command's arguments on.
const ENV_PREFIX =
  /^(?:\w+=\S*\s+)*(?:(?:cross-env|dotenv|env-cmd|env)(?:\s+(?:--|\w+=\S*|-\S+(?:\s+[^\s=-]\S*)?))*\s+)?/;
type Kind = 'forwards' | 'npm' | 'turbo' | 'unknown';

/**
 * What a build command does with an argument Chromatic adds to its end, from its text alone.
 *
 * @param text The build command, trimmed.
 *
 * @returns forwards when it passes the argument on, npm or turbo when that tool keeps or rejects
 * it without a trailing --, and unknown when doctor can't tell.
 */
function textKind(text: string): Kind {
  if (NPM_RUN.test(text)) return SEPARATOR.test(text) ? 'forwards' : 'npm';
  const tool = text.replace(RUNNER, '');
  if (TURBO.test(tool)) return SEPARATOR.test(tool) ? 'forwards' : 'turbo';
  const beforeSeparator = tool.split(SEPARATOR)[0];
  if (TURBO_WORD.test(beforeSeparator)) return 'unknown';
  return FORWARDS.some((pattern) => pattern.test(tool)) ? 'forwards' : 'unknown';
}

/**
 * What a build command does with an argument Chromatic adds to its end. A runner that passes it
 * on to a package script in the same package.json hands it to that script, so its text decides.
 *
 * @param command The build command.
 * @param readable False when doctor may have misread it, which makes it unknown.
 * @param scripts The project's package scripts.
 * @param depth How many scripts doctor has followed, so a script that runs itself stops.
 *
 * @returns What textKind returns, for the last script doctor followed, with that script's name.
 */
function classify(
  command: string,
  readable: boolean,
  scripts: Record<string, string>,
  depth: number
): { kind: Kind; script?: string } {
  const text = command.trim();
  if (!readable || SHELL_SYNTAX.test(text)) return { kind: 'unknown' };
  const kind = textKind(text);
  const name = kind === 'forwards' ? PACKAGE_SCRIPT.exec(text)?.[1] : undefined;
  if (!name || !Object.hasOwn(scripts, name)) return { kind };
  if (depth >= 3) return { kind: 'unknown', script: name };
  const inner = classify(scripts[name].trim().replace(ENV_PREFIX, ''), true, scripts, depth + 1);
  return { kind: inner.kind, script: inner.script ?? name };
}

/**
 * The options doctor got as flags, which win over the chromatic script's, as later flags do in a
 * build. --only-changed and --no-only-changed decide TurboSnap together, so either replaces both.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The options.
 */
function doctorOptions(input: DoctorInput): Partial<Options> {
  const { options, flagKeys } = input;
  const own = Object.fromEntries(
    [...flagKeys].filter((key) => key in options).map((key) => [key, options[key as keyof Options]])
  );
  if (!flagKeys.has('onlyChanged') && !flagKeys.has('noOnlyChanged')) return own;
  return { ...own, onlyChanged: options.onlyChanged, noOnlyChanged: options.noOnlyChanged };
}

/**
 * Reads the chromatic script's flags as a build does.
 *
 * @param argv The script's arguments.
 *
 * @returns The flags, or why the build would refuse them, such as an unknown flag.
 */
function readScriptFlags(argv: string[]): { flags: Partial<Flags>; refused?: string } {
  try {
    return { flags: parseArguments(argv).flags };
  } catch (err) {
    return { flags: {}, refused: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * The options of the build the chromatic script runs: its own flags read by the CLI's parser over
 * the config file, as in a build, with the flags doctor got on top.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The options, the script's own flags, its name, and whether doctor could read its
 * arguments; or the error the build would stop with.
 */
function buildOptions(input: DoctorInput) {
  const scripts = packageScripts(input);
  const scriptName = chromaticScript(scripts);
  const args = scriptName ? chromaticArguments(scripts[scriptName]) : undefined;
  if (!args) {
    return { options: input.options, scriptFlags: {} as Partial<Flags>, readable: true };
  }
  const argv = parseArgsStringToArgv(args);
  // A build stops on the same errors, such as --no-only-changed given twice.
  const { flags: scriptFlags, refused } = readScriptFlags(argv);
  if (refused !== undefined) {
    // The shell fills in a variable or escape, such as $CI or tr\ue, that doctor reads as
    // written. The build surely refuses the flags only when it still does, for the same reason,
    // with those words set aside, as for --no-such-flag --branch-name $BRANCH. A value such as
    // --log-level $LEVEL is named in the reason, so its placeholder doesn't count.
    const written = argv.map((argument) => (/[$\\]/.test(argument) ? 'x' : argument));
    return { refused, variables: readScriptFlags(written).refused !== refused, scriptName };
  }
  const unreadable = unreadableReason(input, args, scriptFlags);
  if (unreadable) return { unreadable, scriptName };
  // A backslash escapes in a shell, which string-argv doesn't do, so the command may be misread.
  const readable = !args.includes('\\');
  try {
    // getPartialOptions reads only these fields of a build's context.
    const options = getPartialOptions({
      argv,
      env: getEnvironment(),
      flags: scriptFlags,
      configuration: input.configJson ?? {},
      extraOptions: {},
      log: silentLog(),
    } as unknown as InitialContext);
    // Flags doctor got win over the script's, as later flags do in a build.
    return { options: { ...options, ...doctorOptions(input) }, scriptFlags, scriptName, readable };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err), scriptName };
  }
}

/**
 * What limits the fixes: options that need TurboSnap, a script that turns it on, and a command
 * that's in the script.
 *
 * @param options The build's options.
 * @param scriptFlags The chromatic script's own flags.
 * @param scriptName The chromatic script.
 *
 * @returns Whether externals, untraced or traceChanged need TurboSnap, so turning it off would
 * break the options; whether the script turns it on, which the config file can't undo; and the
 * script, when the command is there, which doctor doesn't rewrite.
 */
function fixContext(options: Partial<Options>, scriptFlags: Partial<Flags>, scriptName?: string) {
  return {
    keepsOn: !!(options.externals || options.untraced || options.traceChanged),
    fromScript: scriptFlags.onlyChanged !== undefined && options.onlyChanged !== false,
    where: scriptFlags.buildCommand ? scriptName : undefined,
  };
}

/**
 * The quote a text leaves open, counting a quote inside the other kind as text, as a shell does.
 *
 * @param text The text.
 *
 * @returns The open quote, or undefined when every quote closes.
 */
function openQuote(text: string) {
  let open: string | undefined;
  for (const character of text) {
    if (open === undefined && (character === '"' || character === "'")) open = character;
    else if (character === open) open = undefined;
  }
  return open;
}

/**
 * Why doctor can't check the build the script runs, if it can't.
 *
 * @param input What loadDoctorInput read.
 * @param args The script's arguments.
 * @param scriptFlags Those arguments, parsed.
 *
 * @returns The reason, or undefined.
 */
function unreadableReason(input: DoctorInput, args: string, scriptFlags: Partial<Flags>) {
  // A script that turns TurboSnap off itself, everywhere, adds no stats flag to any command.
  const { onlyChanged, noOnlyChanged } = scriptFlags as {
    onlyChanged?: unknown;
    noOnlyChanged?: unknown;
  };
  if (onlyChanged === false || onlyChanged === 'false' || noOnlyChanged === '') return undefined;
  // A quote left open means the script was cut at a shell operator inside quotes, so its flags
  // after it are lost.
  if (openQuote(args)) {
    return "doctor can't read its arguments: it quotes &&, ; or |";
  }
  // Doctor read another config file than the one the script names.
  const file = scriptFlags.configFile;
  return file && path.resolve(input.cwd, file) !== input.configFile
    ? `it reads ${file}. Run doctor with --config-file ${file} to check that build`
    : undefined;
}

/**
 * The check for a script whose options doctor can't use: they don't work together, or doctor
 * can't read them.
 *
 * @param build What buildOptions found.
 *
 * @returns The check, or undefined when doctor can check the build.
 */
function scriptProblem(build: ReturnType<typeof buildOptions>): Check | undefined {
  if (build.refused !== undefined && build.variables) {
    const title = `Doctor can't tell whether the "${build.scriptName}" script's flags stop the build`;
    const detail = `Read as written, ${build.refused}. The shell may fill in its variables or escapes differently.`;
    return { group: 'Values', status: 'warn', title, detail };
  }
  if (build.refused !== undefined) {
    const title = `The "${build.scriptName}" script's flags stop the build before it starts`;
    return { group: 'Values', status: 'fail', title, detail: build.refused };
  }
  if (build.error !== undefined) {
    const title = `The "${build.scriptName}" script's options don't work`;
    return { group: 'Values', status: 'fail', title, detail: build.error };
  }
  if (build.unreadable !== undefined) {
    const title = `Doctor can't check the build command in the "${build.scriptName}" script`;
    const detail = `Chromatic adds --stats-json=<output dir> to it for TurboSnap, but ${build.unreadable}.`;
    return { group: 'Values', status: 'warn', title, detail };
  }
  return undefined;
}

/**
 * Whether doctor leaves the command alone: this build uploads a prebuilt Storybook, TurboSnap is off,
 * or the command already passes a stats flag, which is the user's and isn't checked.
 *
 * @param input What loadDoctorInput read.
 * @param options The build's options.
 * @param command The build command.
 *
 * @returns True when there's nothing to check.
 */
function getsNoStatsFlag(input: DoctorInput, options: Partial<Options>, command: string) {
  if (options.storybookBuildDir) return true;
  return turboSnapOff(input, options) || STATS_FLAG.test(command);
}

/**
 * Whether TurboSnap is off for this build, so it adds no stats flag: off in its options or for its
 * kind of build, or off on the branch it builds.
 *
 * @param input What loadDoctorInput read.
 * @param options The build's options.
 *
 * @returns True when it's off.
 */
function turboSnapOff(input: DoctorInput, options: Partial<Options>) {
  const value = resolveOnlyChanged(options);
  if (value === false) return true;
  // The branch a build reads: --branch-name unless it's HEAD, then CHROMATIC_BRANCH, then the
  // checkout's.
  const branchName = options.branchName !== 'HEAD' && options.branchName;
  const branch = branchName || process.env.CHROMATIC_BRANCH || input.branch;
  if (!branch) return false;
  if (typeof value === 'string' && !matchesBranch(branch, value)) return true;
  return !!options.noOnlyChanged && matchesBranch(branch, options.noOnlyChanged);
}

const TITLES = {
  npm: "The build command doesn't take --stats-json",
  turbo: "The build command doesn't take --stats-json",
  unknown: 'The build command may not take --stats-json',
};

const TAKES_STATS_FLAG: Check = {
  group: 'Values',
  status: 'pass',
  title: 'The build command takes --stats-json',
  inPlace: ['buildCommand.addSeparator'],
};

const NPM = "npm doesn't pass it on to the script unless it comes after --";
const UNKNOWN = "Doctor can't tell whether the command passes it on to Storybook.";

/**
 * Why the command fails. npm without -- fails on npm 12 and later, which reject the argument, so it
 * fails here too. Otherwise, without a stats file, TurboSnap the user turned on fails the build,
 * while TurboSnap that's on by default warns and captures every story.
 *
 * @param kind What the command does with the argument.
 * @param requested Whether the user turned TurboSnap on, rather than leaving it on by default.
 *
 * @returns The sentence, and whether the build fails.
 */
function reason(kind: Exclude<Kind, 'forwards'>, requested: boolean) {
  if (kind === 'turbo') {
    return {
      fails: true,
      text: "turbo rejects arguments it doesn't know unless they come after --, so the build fails.",
    };
  }
  if (kind === 'npm') {
    return {
      fails: true,
      text: requested
        ? `${NPM}, so the build fails.`
        : `${NPM}. npm 12 and later reject it, so the build fails. Earlier versions drop it, so Storybook writes no stats file and every build captures every story.`,
    };
  }
  return {
    fails: false,
    text: requested
      ? `${UNKNOWN} If it doesn't, the build fails.`
      : `${UNKNOWN} If it rejects it, the build fails; if it drops it, every build captures every story.`,
  };
}

/**
 * Warns when a custom build command won't take the --stats-json argument Chromatic adds to it
 * whenever TurboSnap is on, as it is by default. Reads the command's text only.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns One check, or none when there's no build command or it gets no stats flag.
 */
export function buildCommandChecks(input: DoctorInput): Check[] {
  // A React Native build runs the app's own build, never the build command.
  if (input.reactNative) return [];
  const build = buildOptions(input);
  const problem = scriptProblem(build);
  if (problem) return [problem];
  if (!build.options) return [];
  const { options, scriptFlags } = build;
  const command = options.buildCommand;
  if (!command || getsNoStatsFlag(input, options, command)) return [];
  const scripts = packageScripts(input);
  const { kind, script } = classify(command, build.readable, scripts, 0);
  if (kind === 'forwards') return [TAKES_STATS_FLAG];

  const { keepsOn, fromScript, where } = fixContext(options, scriptFlags, build.scriptName);
  const { fails, text } = reason(kind, options.onlyChanged !== undefined);
  const { location, runs } = adviceLocation(scripts, script, where);
  return [
    {
      group: 'Values',
      status: fails ? 'fail' : 'warn',
      title: TITLES[kind],
      detail: `For TurboSnap, Chromatic adds --stats-json=<output dir> to the end of your build command. ${text} ${advice(kind, fromScript, keepsOn, location)}\nCommand: ${command}${runs}`,
      fix: buildCommandFix(input, location ? 'unknown' : kind, command, !fromScript && !keepsOn),
    },
  ];
}

const packageScripts = (input: DoctorInput): Record<string, string> =>
  input.packageJson?.scripts ?? {};

/**
 * Where -- goes when doctor can't add it to the build command in the config file: a package
 * script the command runs, which -- at the end of the command doesn't reach, or the chromatic
 * script's --build-command.
 *
 * @param scripts The project's package scripts.
 * @param script The package script whose text decided the result.
 * @param where The chromatic script, when the command is set there.
 *
 * @returns The place, or undefined for the config file's build command, and a line that shows
 * the package script's command.
 */
function adviceLocation(scripts: Record<string, string>, script?: string, where?: string) {
  if (script) {
    return {
      location: `the "${script}" script`,
      runs: `\nThe "${script}" script: ${scripts[script]}`,
    };
  }
  return { location: where ? `--build-command in the "${where}" script` : undefined, runs: '' };
}

/**
 * What to change: add -- for npm or turbo, or make an unknown command pass the argument on, or
 * else turn TurboSnap off.
 *
 * @param kind What the command does with the argument.
 * @param fromScript Whether the chromatic script passes --only-changed, which the config can't undo.
 * @param keepsOn Whether externals, untraced or traceChanged need TurboSnap, so it can't be off.
 * @param location Where to add --, when it isn't the build command in the config file.
 *
 * @returns The sentence.
 */
function advice(
  kind: Exclude<Kind, 'forwards'>,
  fromScript: boolean,
  keepsOn: boolean,
  location?: string
) {
  const off = fromScript
    ? ', or replace --only-changed in the script with --no-only-changed to turn TurboSnap off'
    : ', or set "onlyChanged": false to turn TurboSnap off';
  const orOff = keepsOn ? '' : off;
  if (kind === 'unknown') {
    return `Make it pass the argument on to storybook build, such as with -- at the end of an npm run or turbo run command${orOff}.`;
  }
  return `Add -- to the end of ${location ?? 'the build command'}${orOff}.`;
}

/**
 * The fixes for a build command that won't take --stats-json: -- at the end of an npm or turbo
 * command in the config file, or onlyChanged set to false, which --yes skips because it turns
 * TurboSnap off.
 *
 * @param input What loadDoctorInput read.
 * @param kind What the command does with the argument; unknown when doctor can't rewrite it.
 * @param command The build command.
 * @param canTurnOff False when the script turns TurboSnap on, which the config can't undo, or when
 * the options need it.
 *
 * @returns The fix, with the other as a choice when there are both.
 */
function buildCommandFix(
  input: DoctorInput,
  kind: Kind,
  command: string,
  canTurnOff: boolean
): Fix | undefined {
  const separator =
    kind === 'unknown'
      ? undefined
      : configFix(
          input,
          'buildCommand',
          'buildCommand.addSeparator',
          'Add -- to the end of buildCommand in the config file',
          (json) => {
            json.buildCommand = `${command.trimEnd()} --`;
          }
        );
  const off = canTurnOff
    ? configFix(
        input,
        'onlyChanged',
        'onlyChanged.disable',
        'Set "onlyChanged": false in the config file',
        (json) => {
          json.onlyChanged = false;
        },
        { adds: true }
      )
    : undefined;
  const offFix = off && {
    ...off,
    question: 'Turn TurboSnap off, so every build captures every story?',
  };
  if (!separator || !offFix) return separator ?? offFix;
  return {
    ...separator,
    choices: [
      { key: 'separator', label: separator.summary, fix: separator },
      { key: 'off', label: off.summary, fix: offFix },
    ],
  };
}
