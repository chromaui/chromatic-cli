import { parseNi } from '@antfu/ni';
import { ExecaError } from 'execa';

import { getPackageManagerCommand } from './getPackageManager';
import { markNotOurBug } from './setExitCode';
import { runCommand } from './shell/shell';

/**
 * Install dependencies using the package manager specified in the project's package.json.
 *
 * @returns The result of the install command.
 */
export async function installDependencies() {
  const command = await getPackageManagerCommand(parseNi, []);
  if (!command) {
    throw new Error('Unable to determine the package manager install command');
  }

  try {
    return await runCommand(command, { timeout: 10 * 60 * 1000 });
  } catch (err) {
    // The package manager failed, couldn't start, or was killed in the user's environment, such as
    // a Node version the project rejects. Our own timeout and execa's output buffer limit are ours
    // to look into, and so is a working directory that no longer exists, which execa reports as a
    // plain `Error`, so those still reach Sentry.
    throw err instanceof ExecaError && !err.isMaxBuffer ? markNotOurBug(err) : err;
  }
}
