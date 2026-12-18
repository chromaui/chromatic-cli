import type { Logger } from '../lib/log';
import { DEFAULT_GIT_TIMEOUT_SECONDS } from './constants';
import type { GitDeps } from './execGit';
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
   * @returns The timeout.
   */
  fromPublicOptions: (options?: { gitTimeout?: number }) =>
    options?.gitTimeout === undefined ? GitTimeout.default() : milliseconds(options.gitTimeout),
  /** @returns The timeout git runs with when nobody set one, 20 seconds. */
  default: () => milliseconds(DEFAULT_GIT_TIMEOUT_SECONDS * 1000),
};

/**
 * A git checkout the CLI reads: where git runs and how. It is plain data and spawns nothing until a
 * function such as `describeCheckout` runs git with it.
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
  return repository as unknown as GitSettings;
}

/**
 * The `GitDeps` today's git functions take, for a repository. Functions of the module read through
 * those until the last step of the refactor moves their commands next to the module's functions.
 *
 * @param repository The repository.
 *
 * @returns Deps that run git with the repository's logger, timeout and working directory.
 */
export function gitDeps(repository: Repository): GitDeps {
  const { log, timeout, cwd } = settingsOf(repository);
  return { log, options: { gitTimeout: timeout }, ...(cwd && { cwd }) };
}
