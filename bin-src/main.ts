import '../node-src/errorMonitoring';

import * as Sentry from '@sentry/node';

import { run } from '../node-src';
import { settleCliFailure } from '../node-src/failure';
import { allowPnpRuntime } from '../node-src/lib/installedPackages';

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
    process.exitCode = settleCliFailure(err);
  } finally {
    await Sentry.flush(2500);
    process.exit();
  }
}
