import '../node-src/errorMonitoring';

import * as Sentry from '@sentry/node';

import { run } from '../node-src';
import { allowPnpRuntime } from '../node-src/lib/installedPackages';
import { ArgumentError } from '../node-src/lib/parseCommand';
import { exitCodes } from '../node-src/lib/setExitCode';

/**
 * The main entrypoint for the CLI.
 *
 * @param argv A list of arguments passed.
 */
export async function main(argv: string[]) {
  allowPnpRuntime();
  try {
    const { code } = await run({ argv });
    process.exitCode = code;
  } catch (err) {
    // Arguments the build can't run with stop it before anything runs, and aren't our bug.
    if (err instanceof ArgumentError) {
      console.error(`Error: ${err.message}`);
      process.exitCode = err.exitCode;
      return;
    }
    Sentry.captureException(err);
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = exitCodes.UNKNOWN_ERROR;
  } finally {
    await Sentry.flush(2500);
    process.exit();
  }
}
