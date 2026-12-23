import type { Logger } from '../lib/log';
import { DEFAULT_GIT_TIMEOUT_SECONDS } from './constants';
import type { GitSettings } from './runner';

/** How long one git command may run, in milliseconds. Build one with `GitTimeout`'s functions. */
export type GitTimeout = number & { readonly __brand: 'GitTimeout' };

const milliseconds = (value: number) => value as GitTimeout;

export const GitTimeout = {
  /**
   * The build's timeout: the user's `gitTimeout` option, already in milliseconds.
   *
   * @param options The parsed options.
   * @param options.gitTimeout The timeout in milliseconds, if the user set one.
   *
   * @returns The timeout.
   */
  fromOptions: (options: { gitTimeout?: number }) => GitTimeout.fromPublicOptions(options),
  /**
   * The timeout a caller of the public API asked for, such as `getGitInfo`'s `options.gitTimeout`.
   *
   * @param options The caller's options, which may be missing.
   * @param options.gitTimeout The timeout in milliseconds, if the caller set one.
   *
   * @returns The timeout, the default when `gitTimeout` is missing or `null`, which JavaScript
   * callers pass despite the type.
   */
  fromPublicOptions: (options?: { gitTimeout?: number }) =>
    milliseconds(options?.gitTimeout ?? DEFAULT_GIT_TIMEOUT_SECONDS * 1000),
  /** @returns The timeout git runs with when nobody set one, 20 seconds. */
  default: () => milliseconds(DEFAULT_GIT_TIMEOUT_SECONDS * 1000),
};

/**
 * A git checkout the CLI reads: where git runs and how. It is plain data and spawns nothing until a
 * getter such as `getBranch` runs git with it.
 */
export interface Repository {
  readonly __brand: 'Repository';
}

/**
 * Open the repository git finds from a directory.
 *
 * @param settings How git runs.
 * @param settings.log The logger for each command and its result.
 * @param settings.timeout How long each command may run.
 * @param settings.cwd Where git runs; the current directory when it runs, if unset.
 *
 * @returns The repository.
 */
export function openRepository(settings: {
  log: Logger;
  timeout: GitTimeout;
  cwd?: string;
}): Repository {
  const { log, timeout, cwd } = settings;
  // eslint-disable-next-line cast/no-double-cast -- Repository is an opaque handle, so only this module can read its settings.
  return Object.freeze({ log, timeout, cwd } satisfies GitSettings) as unknown as Repository;
}

/**
 * The settings a repository runs git with.
 *
 * @param repository The repository.
 *
 * @returns Its logger, timeout and working directory.
 */
export function settingsOf(repository: Repository) {
  // eslint-disable-next-line cast/no-double-cast -- Unwraps the opaque handle openRepository made from GitSettings.
  return repository as unknown as GitSettings;
}

/**
 * Read a detail a build can go without: a failure is logged and leaves it undefined.
 *
 * @param repository The repository to read.
 * @param read The reader, which throws when git fails.
 * @param logFailure How the failure is logged.
 *
 * @returns The detail, or undefined when `read` failed.
 */
export async function orUndefined<T>(
  repository: Repository,
  read: () => Promise<T>,
  logFailure: (log: Logger, error: unknown) => void
): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    logFailure(settingsOf(repository).log, error);
    return undefined;
  }
}
