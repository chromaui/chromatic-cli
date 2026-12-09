import { getCliCommand, parseNa, parseNr, serializeCommand } from '@antfu/ni';

import { runCommand } from './shell/shell';

// e.g. 'npm', 'pnpm', 'yarn' or 'bun'
export const getPackageManagerName = async () => {
  const command = await getCliCommand(parseNa, [], { programmatic: true });
  return command?.command;
};

// e.g. `npm run build-storybook`
export const getPackageManagerRunCommand = async (args: string[]) => {
  return serializeCommand(await getCliCommand(parseNr, args, { programmatic: true }));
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
