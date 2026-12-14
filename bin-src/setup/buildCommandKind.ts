// A package runner in front of the tool it runs: `npx -y`, `pnpm --filter ui exec`, `yarn dlx`,
// `bunx`, or plain `yarn` and `pnpm` in front of a binary.
const RUNNER =
  /^(?:(?:npx|bunx|(?:pnpm|yarn)(?:\s+-\S+(?:\s+[^\s-]\S*)?)*\s+(?:exec|dlx))\s+(?:-\S+\s+)*|(?:yarn|pnpm)\s+(?=(?:turbo|nx|storybook|build-storybook)\b))/;
// npm run or npm exec, which keep flags before -- as npm's own, also with npm's options first,
// such as `npm -w packages/ui run build-storybook`.
const NPM_RUN = /^npm\s+(?:-\S+\s+(?:[^\s-]\S*\s+)?)*?(?:run|run-script|exec)\s/;
// turbo as the program a runner starts, such as `yarn run turbo`. Elsewhere, as in
// `pnpm --filter ui turbo` or `pnpm --filter turbo build`, it may be an option's value.
const TURBO =
  /^(?:(?:yarn|pnpm)\s+(?:run\s+)?)?(?:\.\/)?(?:node_modules\/\.bin\/)?turbo(?:@\S+)?\s/;
const TURBO_WORD = /(?:^|\s)turbo(?=\s|$)/;
const FORWARDS = [
  /^(?:\.\/)?(?:node_modules\/\.bin\/)?(?:storybook(?:@\S+)?\s+build|build-storybook)(?=\s|$)/,
  /^nx\s+run(?=\s|$)/,
  // yarn and pnpm pass a script's extra arguments on, as does bun run (best-effort, unverified).
  /^(?:yarn|pnpm|bun\s+run)\s/,
];
// The build command runs without a shell, so these reach the first program as arguments.
const SHELL_SYNTAX = /&&|\|\||[;|<>`$]/;
const SEPARATOR = /(?:^|\s)--(?=\s|$)/;
export const STATS_FLAG = /--(?:webpack-)?stats-json\b/;
// The package script a runner starts, with no options that pick another workspace first.
// Options that run the script from another package, wherever they appear.
const OTHER_PACKAGE = /(?:^|\s)(?:-w|--workspace|--prefix|-C|--cwd|--dir|-F|--filter)(?=[\s=]|$)/;
const PACKAGE_SCRIPT =
  /^(?:npm\s+(?:run|run-script)|(?:yarn|pnpm)(?:\s+run)?|bun\s+run)\s+(?!(?:exec|dlx)\s)([^\s-]\S*)/;
// What a package script, which runs in a shell, sets before its command: variables
// (`NODE_OPTIONS=…`) and an env wrapper that passes the command's arguments on (`cross-env X=1`,
// and `dotenv -e .env --`; without --, dotenv keeps flags it doesn't know).
const ENV_PREFIX =
  /^(?:\w+=\S*\s+)*(?:(?:cross-env|env-cmd|env)(?:\s+(?:--|\w+=\S*|-\S+(?:\s+[^\s=-]\S*)?))*\s+|dotenv(?:\s+-\S+(?:\s+[^\s=-]\S*)?)*?\s+--\s+)?/;
export type Kind = 'forwards' | 'npm' | 'turbo' | 'unknown';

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
export function classify(
  command: string,
  readable: boolean,
  scripts: Record<string, string>,
  depth: number
): { kind: Kind; script?: string } {
  const text = command.trim();
  if (!readable || SHELL_SYNTAX.test(text)) return { kind: 'unknown' };
  const kind = textKind(text);
  const name = followedScript(text, kind, scripts);
  if (!name) return { kind };
  if (depth >= 3) return { kind: 'unknown', script: name };
  const inner = classify(scripts[name].trim().replace(ENV_PREFIX, ''), true, scripts, depth + 1);
  // npm without -- fails anyway; the script decides only when it fails on its own too.
  if (kind === 'npm' && inner.kind !== 'npm' && inner.kind !== 'turbo') return { kind };
  return { kind: inner.kind, script: inner.script ?? name };
}

/**
 * The script in this package.json that a runner starts and passes the argument on to, or would
 * with --.
 *
 * @param text The build command, trimmed.
 * @param kind What textKind found for it.
 * @param scripts The project's package scripts.
 *
 * @returns The script's name, or undefined when doctor can't follow it.
 */
function followedScript(text: string, kind: Kind, scripts: Record<string, string>) {
  if ((kind !== 'forwards' && kind !== 'npm') || OTHER_PACKAGE.test(text.split(SEPARATOR)[0])) {
    return undefined;
  }
  const name = PACKAGE_SCRIPT.exec(text)?.[1];
  return name && Object.hasOwn(scripts, name) ? name : undefined;
}
