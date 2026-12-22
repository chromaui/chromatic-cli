// Git as init and doctor run it: through the git module, with a build's `gitTimeout`.
import {
  getRepositoryRoot,
  GitTimeout,
  listUnignoredFiles,
  openRepository,
} from '../../node-src/git';
import { getConfiguration } from '../../node-src/lib/getConfiguration';
import { createLogger } from '../../node-src/lib/log';

// One logger for every check run: each createLogger adds a process listener, so `--fix`, which
// checks again after each fix, would pile them up until Node warns.
let sharedLog: ReturnType<typeof createLogger> | undefined;
export const silentLog = () => (sharedLog ??= createLogger({ logLevel: 'silent' }));

/** The options git runs with: a build's `gitTimeout`, in milliseconds. */
export interface GitOptions {
  gitTimeout?: number;
}

/**
 * The `gitTimeout` in the config file a build from the current directory reads, for the git init
 * and doctor run before doctor has read a project's options.
 *
 * @param configFile The config file a flag names, if any.
 *
 * @returns Options with the timeout in milliseconds, or without one when the file sets none or
 * doesn't load. Doctor reports a file that doesn't load once it checks the project.
 */
export async function configGitOptions(configFile?: string): Promise<GitOptions> {
  const { gitTimeout } = await getConfiguration(configFile).catch(() => ({
    gitTimeout: undefined,
  }));
  // The file sets it in seconds, as resolveOptions reads it.
  return { gitTimeout: gitTimeout === undefined ? undefined : gitTimeout * 1000 };
}

/**
 * Git as a build runs it, with `LANG=C` and a timeout on each command.
 *
 * @param cwd Where git runs.
 * @param options Options with the `gitTimeout` to use: the project's once doctor has read them,
 * else `configGitOptions`. Without one, each command gets the default timeout.
 *
 * @returns The repository.
 */
export const repositoryAt = (cwd: string, options: GitOptions = {}) =>
  openRepository({ log: silentLog(), timeout: GitTimeout.fromOptions(options), cwd });

/**
 * The root of the repository a folder is in.
 *
 * @param cwd The folder.
 * @param options The project's options, for their `gitTimeout`.
 *
 * @returns The absolute root, or undefined when git can't tell, such as outside a repository. A
 * timeout throws.
 */
export const findGitRoot = (cwd: string, options?: GitOptions) =>
  getRepositoryRoot(repositoryAt(cwd, options)).catch(unlessTimedOut(undefined));

/**
 * Handles a git failure that reads as an answer, such as "no repository" or "not ignored". A timeout
 * isn't an answer, so it stops init or doctor with the message naming the command that timed out.
 *
 * @param answer What any other failure reads as.
 *
 * @returns A `catch` handler.
 */
export function unlessTimedOut<T>(answer: T) {
  return (error: Error) => {
    if (isGitTimeout(error)) throw error;
    return answer;
  };
}

/**
 * Whether a git command failed because it ran out of time.
 *
 * @param error The failure.
 *
 * @returns True for a timeout.
 */
export function isGitTimeout(error: Error) {
  // The git module keeps execa's error, which says whether the timeout fired, as the cause.
  return (error.cause as { isTimeout?: boolean } | undefined)?.isTimeout === true;
}

/**
 * Calls visit with each file in the repository that git doesn't ignore, tracked or not.
 *
 * @param gitRoot Absolute repository root.
 * @param visit Called once per path, relative to the root.
 * @param options The project's options, for their `gitTimeout`.
 *
 * @returns A promise that settles when git has finished, and rejects when git fails.
 */
export async function forEachRepoFile(
  gitRoot: string,
  visit: (file: string) => void,
  options?: GitOptions
) {
  for await (const file of listUnignoredFiles(repositoryAt(gitRoot, options), gitRoot)) visit(file);
}
