import type { Options } from 'execa';

import { Deps } from '../types';
import { DEFAULT_GIT_TIMEOUT_SECONDS } from './constants';
import {
  GitCommand,
  GitSettings,
  runGit,
  runGitCountLines,
  runGitEntries,
  runGitFirstLine,
  RunGitOptions,
  runGitToFile,
} from './runner';

/**
 * What every git call needs. `options` is required so a caller can't drop the user's configured
 * `gitTimeout` (milliseconds) by passing only `{ log }`; pass `options: {}` where there is none.
 * `cwd` is where git runs, the current directory when unset.
 */
export type GitDeps = Pick<Deps, 'log'> & { options: { gitTimeout?: number }; cwd?: string };

/**
 * Retrieve the git timeout in milliseconds.
 *
 * @param depOptions The options object for the Git command (this contains the `gitTimeout` property if it's set).
 *
 @returns the git timeout in milliseconds, defaulting to `DEFAULT_GIT_TIMEOUT_SECONDS` if not set.
 */
export function getGitTimeout(depOptions: GitDeps['options']): number {
  return depOptions.gitTimeout ?? DEFAULT_GIT_TIMEOUT_SECONDS * 1000;
}

function settingsFromDeps({ log, options, cwd }: GitDeps): GitSettings {
  return { log, timeout: getGitTimeout(options), cwd };
}

/**
 * Execute a Git command in the local terminal.
 *
 * @param deps Standard context object.
 * @param command The command to execute.
 * @param options Execa options, plus `logResult`; see `RunGitOptions`.
 *
 * @returns The result of the command from the terminal.
 */
export async function execGitCommand(deps: GitDeps, command: GitCommand, options?: RunGitOptions) {
  return runGit(settingsFromDeps(deps), command, options);
}

/**
 * Execute a Git command and stream its stdout into a file, so output of any size, such as a large
 * lockfile from `git show`, is never held in memory.
 *
 * @param deps Standard context object.
 * @param command The command to execute.
 * @param filePath The file to write stdout to. It is created or truncated before git runs.
 *
 * @returns A promise that resolves once git has written the file.
 */
export async function execGitCommandToFile(deps: GitDeps, command: GitCommand, filePath: string) {
  return runGitToFile(settingsFromDeps(deps), command, filePath);
}

/**
 * Execute a Git command whose NUL-separated output may be too large to hold at once, such as a
 * listing of every file in a monorepo, yielding each entry as it arrives.
 *
 * @param deps Standard context object.
 * @param command The command to execute, which must separate its output with NUL (`-z`).
 * @param options Execa options
 *
 * @returns Each NUL-terminated entry of the command's stdout, without the terminator.
 */
export function execGitCommandEntries(
  deps: GitDeps,
  command: GitCommand,
  options?: Options
): AsyncGenerator<string> {
  return runGitEntries(settingsFromDeps(deps), command, options);
}

/**
 * Execute a Git command in the local terminal and just get the first line.
 *
 * @param deps Standard context object.
 * @param command The command to execute.
 * @param options Execa options
 *
 * @returns The first line of the command from the terminal.
 */
export async function execGitCommandOneLine(deps: GitDeps, command: GitCommand, options?: Options) {
  return runGitFirstLine(settingsFromDeps(deps), command, options);
}

/**
 * Execute a Git command in the local terminal and count the lines in the result
 *
 * @param deps Standard context object.
 * @param command The command to execute.
 * @param options Execa options
 *
 * @returns The number of lines the command returned
 */
export async function execGitCommandCountLines(
  deps: GitDeps,
  command: GitCommand,
  options?: Options
) {
  return runGitCountLines(settingsFromDeps(deps), command, options);
}
