import { statSync } from 'node:fs';
import path from 'node:path';

import { readPackageUp } from 'read-package-up';

import { exitCodes, TaskFailure } from './setExitCode';

// Like readPackageUp's lookup, skip a directory named package.json or a path it can't stat.
const isFile = (file: string) => {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

/**
 * Read the package.json nearest the working directory. A file that isn't valid JSON is the user's
 * to fix, so it fails as a user error, which keeps it out of Sentry, with the parser's message and
 * the file's path.
 *
 * @returns The file's path and contents, or `undefined` when there is none.
 */
export async function readNearestPackageJson() {
  try {
    // We don't normalize because it rejects a `version` field that isn't a proper semver string.
    return await readPackageUp({ cwd: process.cwd(), normalize: false });
  } catch (err) {
    if (!(err instanceof Error) || err.name !== 'JSONError') throw err;
    // read-pkg doesn't pass the path to parse-json, so find the file the way readPackageUp does.
    let directory = process.cwd();
    while (!isFile(path.join(directory, 'package.json')) && directory !== path.dirname(directory)) {
      directory = path.dirname(directory);
    }
    Object.assign(err, { fileName: path.join(directory, 'package.json') });
    throw new TaskFailure(err.message, { exitCode: exitCodes.UNKNOWN_ERROR, userError: true });
  }
}
