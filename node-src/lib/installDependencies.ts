import { parseNi } from '@antfu/ni';
import { ExecaError } from 'execa';

import { markEnvironmentFault } from '../failure';
import { getPackageManagerCommand } from './getPackageManager';
import { getRedactedSecrets } from './log';
import { runCommand } from './shell/shell';
import { scrubSecrets } from './utilities';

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
    if (!(err instanceof ExecaError)) throw err;
    trimOutput(err);
    // The package manager failed, couldn't start, or was killed in the user's environment, such as
    // a Node version the project rejects. Our own timeout and execa's output buffer limit are ours
    // to look into, and so is a working directory that no longer exists, which execa reports as a
    // plain `Error`, so those still reach Sentry.
    throw err.isMaxBuffer ? err : markEnvironmentFault(err);
  }
}

// The message starts with the command and stderr, and package managers usually end their output
// with a summary of what failed, so keep this much from each end.
const KEEP_LENGTH = 50_000;

function cut<T>(text: T): T {
  if (typeof text !== 'string' || text.length <= 2 * KEEP_LENGTH) return text;
  // Redact first: a secret split by the cut would no longer match the log's and Sentry's redaction.
  const scrubbed = scrubSecrets(text, getRedactedSecrets());
  if (scrubbed.length <= 2 * KEEP_LENGTH) return scrubbed;
  const cutLength = scrubbed.length - 2 * KEEP_LENGTH;
  return `${scrubbed.slice(0, KEEP_LENGTH)}\n[${cutLength} characters cut]\n${scrubbed.slice(-KEEP_LENGTH)}` as T;
}

/**
 * Cut the middle out of a failed install's output. execa puts all of it in the error's message
 * and stack, and logging, the fatal error message and Sentry copy those again, so an install that
 * prints tens of millions of characters would run the CLI out of memory.
 *
 * @param err The install's error, changed in place.
 */
function trimOutput(err: ExecaError) {
  const header = `${err.name}: ${err.message}`;
  // Cut execa's message rather than rebuild it, because execa escaped its control characters.
  err.message = cut(err.message);
  // A stack read before this point starts with the old message, so swap that part for the new one.
  if (err.stack.startsWith(header)) {
    err.stack = `${err.name}: ${err.message}${err.stack.slice(header.length)}`;
  }
  Object.assign(err, {
    stdout: cut(err.stdout),
    stderr: cut(err.stderr),
    stdio: err.stdio.map((output) => cut(output)),
  });
}
