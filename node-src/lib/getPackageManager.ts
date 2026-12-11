import { existsSync } from 'node:fs';
import path from 'node:path';

import { getCliCommand, getCommand, LOCKS, parseNa, Runner } from '@antfu/ni';

import { runCommand } from './shell/shell';

type Agent = Parameters<Runner>[0];

const SUPPORTED_AGENTS = new Set<Agent>(['npm', 'yarn', 'yarn@berry', 'pnpm', 'pnpm@6', 'bun']);
const SUPPORTED_LOCKS = Object.entries(LOCKS).filter(([, agent]) => SUPPORTED_AGENTS.has(agent));

/**
 * ni also detects package managers the CLI never supported, such as deno from a `deno.json`, even
 * next to another package manager's lockfile. Those use the closest supported lockfile instead,
 * else npm, as they did before ni detected them.
 *
 * @param agent The package manager ni detected.
 *
 * @returns A package manager the CLI supports.
 */
const toSupportedAgent = (agent: Agent): Agent => {
  if (SUPPORTED_AGENTS.has(agent)) return agent;

  for (let directory = process.cwd(); ; directory = path.dirname(directory)) {
    const lock = SUPPORTED_LOCKS.find(([file]) => existsSync(path.join(directory, file)));
    if (lock) return lock[1];
    if (directory === path.dirname(directory)) return 'npm';
  }
};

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
    (agent, ...rest) => runner(toSupportedAgent(agent), ...rest),
    args,
    { programmatic: true }
  );
  return command && [command.command, ...command.args].join(' ');
};

// 'npm' | 'pnpm' | 'yarn' | 'bun'
export const getPackageManagerName = async () => {
  return getPackageManagerCommand(parseNa, []);
};

// e.g. `npm run build-storybook`. ni's `parseNr` would honor its `runAgent` setting and run
// `node --run` instead, which rejects the build flags.
export const getPackageManagerRunCommand = async (args: string[]) => {
  return getPackageManagerCommand(
    (agent, scriptArguments) => getCommand(agent, 'run', scriptArguments),
    args
  );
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
