import { getCliCommand, parseNa, parseNr, Runner } from '@antfu/ni';

import { runCommand } from './shell/shell';

// ni also detects package managers the CLI never supported, such as deno and Rush. Those run as
// npm, as they did before ni detected them.
const SUPPORTED_AGENTS = new Set(['npm', 'yarn', 'yarn@berry', 'pnpm', 'pnpm@6', 'bun']);

/**
 * Build a command for the project's package manager.
 *
 * @param runner The ni parser for the command, such as `parseNr` for `run`.
 * @param args The command's arguments.
 *
 * @returns The command as one string, e.g. `npm run build-storybook`. The arguments are joined
 * as they are, so ones `runCommand` must keep whole need their spaces escaped, not quoted.
 */
export const getPackageManagerCommand = async (runner: Runner, args: string[]) => {
  const command = await getCliCommand(
    (agent, ...rest) => runner(SUPPORTED_AGENTS.has(agent) ? agent : 'npm', ...rest),
    args,
    { programmatic: true }
  );
  return command && [command.command, ...command.args].join(' ');
};

// 'npm' | 'pnpm' | 'yarn' | 'bun'
export const getPackageManagerName = async () => {
  return getPackageManagerCommand(parseNa, []);
};

// e.g. `npm run build-storybook`
export const getPackageManagerRunCommand = async (args: string[]) => {
  return getPackageManagerCommand(parseNr, args);
};

// e.g. `8.19.2`
export const getPackageManagerVersion = async (packageManager: string) => {
  if (!packageManager) {
    throw new Error('No package manager provided');
  }

  const command = `${packageManager} --version`;
  const { stdout } = await runCommand(command);

  if (stdout === undefined) {
    throw new Error(`Unexpected missing output for command: '${command}'`);
  }

  const [output] = stdout.toString().trim().split('\n', 1);
  return output.trim().replace(/^v/, '');
};
