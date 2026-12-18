import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';

import type { Options } from 'execa';

import { markNotOurBug } from '../lib/setExitCode';
import { runCommand } from '../lib/shell/shell';
import { NULL_BYTE } from '../lib/utilities';
import { Deps } from '../types';
import gitNoCommits from '../ui/messages/errors/gitNoCommits';
import gitNotInitialized from '../ui/messages/errors/gitNotInitialized';
import gitNotInstalled from '../ui/messages/errors/gitNotInstalled';
import { DEFAULT_GIT_TIMEOUT_SECONDS } from './constants';

/**
 * What every git call needs. `options` is required so a caller can't drop the user's configured
 * `gitTimeout` (milliseconds) by passing only `{ log }`; pass `options: {}` where there is none.
 */
export type GitDeps = Pick<Deps, 'log'> & { options: { gitTimeout?: number } };

/**
 * Execa options plus `logResult`, which is on by default. Turn it off for a command whose output is
 * unbounded, such as a full file listing, so the debug log is not flooded with it. `all` isn't
 * accepted, because the result is always stdout alone.
 */
type ExecGitOptions = Options & { all?: never; logResult?: boolean };

const defaultOptions = {
  env: { LANG: 'C', LC_ALL: 'C' }, // make sure we're speaking English
  // Only stdout is the result: git writes warnings to stderr even when it succeeds.
  // `execGitCommand` still puts a failure's stderr in its error message.
  all: false,
} satisfies Options;

/**
 * A git command as an argv array, starting with `git`. It runs without a shell, so each value
 * reaches git as one argument, whatever characters it contains.
 */
type GitCommand = readonly ['git', ...string[]];

/**
 * Describe a command for logs and error messages. Arguments are shell-quoted where needed, so
 * argument boundaries stay visible and the line can be pasted into a terminal.
 *
 * @param command The command as an argv array.
 *
 * @returns The command as one line.
 */
function describeCommand(command: GitCommand) {
  return command
    .map((argument) =>
      /^[\w@%+=:,./-]+$/.test(argument) ? argument : `'${argument.replaceAll("'", `'\\''`)}'`
    )
    .join(' ');
}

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

/**
 * Execute a Git command in the local terminal.
 *
 * @param deps Standard context object.
 * @param deps.log Standard context logger.
 * @param deps.options Options object for the Git command.
 * @param command The command to execute.
 * @param options Execa options, plus `logResult`; see `ExecGitOptions`.
 * @param options.logResult Whether to write the command's output to the debug log.
 *
 * @returns The result of the command from the terminal.
 */
export async function execGitCommand(
  { log, options: depOptions }: GitDeps,
  command: GitCommand,
  { logResult = true, ...options }: ExecGitOptions = {}
) {
  const description = describeCommand(command);
  try {
    log.debug(`execGitCommand: ${description}`);
    const timeout = getGitTimeout(depOptions);
    const { stdout, stderr } = await runCommand(command, {
      timeout,
      ...defaultOptions,
      ...options,
    });

    if (stdout === undefined) {
      throw new Error(`Unexpected missing git command output for command: '${description}'`);
    }

    const result = stdout.toString();
    if (logResult) {
      log.debug(`execGitCommand result: '${result}'`);
      if (stderr) {
        log.debug(`execGitCommand stderr: '${stderr.toString()}'`);
      }
    }
    return result;
  } catch (error) {
    throw translateGitError(log, description, error);
  }
}

/**
 * Execute a Git command and stream its stdout into a file, so output of any size, such as a large
 * lockfile from `git show`, is never held in memory.
 *
 * @param deps Standard context object.
 * @param deps.log Standard context logger.
 * @param deps.options Options object for the Git command.
 * @param command The command to execute.
 * @param filePath The file to write stdout to. It is created or truncated before git runs.
 */
export async function execGitCommandToFile(
  { log, options: depOptions }: GitDeps,
  command: GitCommand,
  filePath: string
) {
  const description = describeCommand(command);
  try {
    log.debug(`execGitCommandToFile: ${description} > ${filePath}`);
    await runCommand(command, {
      timeout: getGitTimeout(depOptions),
      ...defaultOptions,
      stdout: { file: filePath },
      // Buffering would also keep stdout in memory, up to execa's `maxBuffer`.
      buffer: { stdout: false },
    });
  } catch (error) {
    throw translateGitError(log, description, error);
  }
}

/**
 * Execute a Git command whose NUL-separated output may be too large to hold at once, such as a
 * listing of every file in a monorepo, yielding each entry as it arrives. Only stdout is read, so a
 * stderr warning can't masquerade as an entry, and nothing is written to the debug log.
 *
 * @param deps Standard context object.
 * @param deps.log Standard context logger.
 * @param deps.options Options object for the Git command.
 * @param command The command to execute, which must separate its output with NUL (`-z`).
 * @param options Execa options
 *
 * @yields {string} Each NUL-terminated entry of the command's stdout, without the terminator.
 */
export async function* execGitCommandEntries(
  { log, options: depOptions }: GitDeps,
  command: GitCommand,
  options?: Options
): AsyncGenerator<string> {
  const description = describeCommand(command);
  log.debug(`execGitCommandEntries: ${description}`);
  const timeout = getGitTimeout(depOptions);
  const process = runCommand(command, {
    timeout,
    ...defaultOptions,
    buffer: false,
    all: false,
    ...options,
  });
  if (!process.stdout) {
    throw new Error('Unexpected missing stdout');
  }

  // Noting the exit here also marks a rejection as handled, so a consumer that stops early and never
  // awaits the process doesn't surface its exit as an unhandled rejection.
  let running = true;
  const onExit = () => {
    running = false;
  };
  process.then(onExit, onExit);

  try {
    // Decoding on the stream keeps a multi-byte character whole across a chunk boundary.
    process.stdout.setEncoding('utf8');
    let partial = '';
    for await (const chunk of process.stdout) {
      const entries = (partial + chunk).split(NULL_BYTE);
      partial = entries.pop() ?? '';
      yield* entries;
    }
    if (partial) {
      yield partial;
    }

    // If the process errors, this will throw
    await process;
  } catch (error) {
    throw translateGitError(log, description, error);
  } finally {
    // A consumer that stops early must not leave git running.
    if (running) {
      process.kill();
    }
  }
}

/**
 * Execute a Git command in the local terminal and just get the first line.
 *
 * @param deps Standard context object.
 * @param deps.log Standard context logger.
 * @param deps.options Options object for the Git command.
 * @param command The command to execute.
 * @param options Execa options
 *
 * @returns The first line of the command from the terminal.
 */
export async function execGitCommandOneLine(
  { log, options: depOptions }: GitDeps,
  command: GitCommand,
  options?: Options
) {
  const description = describeCommand(command);
  log.debug(`execGitCommandOneLine: ${description}`);
  const timeout = getGitTimeout(depOptions);
  const process = runCommand(command, {
    timeout,
    ...defaultOptions,
    buffer: false,
    ...options,
  });

  try {
    return await Promise.race([
      // Reject if git fails, times out, or exits without a line
      (async () => {
        await process;

        throw new Error(`Unexpected missing git command output for command: '${description}'`);
      })(),
      // We expect this promise to resolve first
      new Promise<string>((resolve, reject) => {
        if (!process.stdout) {
          return reject(new Error('Unexpected missing stdout'));
        }

        const rl = createInterface(process.stdout);
        rl.once('line', (line) => {
          rl.close();
          process.kill();

          resolve(line);
        });
      }),
    ]);
  } catch (error) {
    throw translateGitError(log, description, error);
  }
}

/**
 * Execute a Git command in the local terminal and count the lines in the result
 *
 * @param deps Standard context object.
 * @param deps.log Standard context logger.
 * @param deps.options Options object for the Git command.
 * @param command The command to execute.
 * @param options Execa options
 *
 * @returns The number of lines the command returned
 */
export async function execGitCommandCountLines(
  { log, options: depOptions }: GitDeps,
  command: GitCommand,
  options?: Options
) {
  const description = describeCommand(command);
  log.debug(`execGitCommandCountLines: ${description}`);
  const timeout = getGitTimeout(depOptions);
  const process = runCommand(command, {
    timeout,
    ...defaultOptions,
    buffer: false,
    ...options,
  });
  if (!process.stdout) {
    throw new Error('Unexpected missing stdout');
  }

  let lineCount = 0;
  const rl = createInterface(process.stdout);
  rl.on('line', () => {
    lineCount += 1;
  });

  try {
    // If the process errors, this will throw
    await process;
  } catch (error) {
    throw translateGitError(log, description, error);
  }

  return lineCount;
}

/**
 * Turns a failure of a git command into the user-facing error for it, where there is one.
 *
 * @param log Standard context logger.
 * @param command The command that failed.
 * @param error The failure.
 *
 * @returns The error to throw.
 */
function translateGitError(log: GitDeps['log'], command: string, error: any): Error {
  const { message } = error;

  log.debug(`execGitCommand error: ${message}`);

  // Git before 2.17 capitalizes it: "fatal: Not a git repository".
  if (/not a git repository/i.test(message)) {
    return new Error(gitNotInitialized({ command }));
  }

  // Git runs without a shell, so a missing binary fails the spawn itself with ENOENT. Only a failed
  // spawn counts: opening a `stdout` file in a missing folder is ENOENT too, from `open`. On Windows,
  // execa runs a command it can't resolve through cmd.exe, which fails with a localized message.
  if (error.code === 'ENOENT' && error.cause?.syscall?.startsWith('spawn')) {
    // Only the user can install git. A missing `cwd` fails the spawn the same way, but that may be
    // our bug, so it stays reported.
    const notInstalled = new Error(gitNotInstalled({ command }));
    return existsSync(error.cwd) ? markNotOurBug(notInstalled) : notInstalled;
  }

  if (message.includes('does not have any commits yet')) {
    return new Error(gitNoCommits({ command }));
  }

  // The timeout fires from a timer, so its stack trace can't say which command ran out of time.
  if (error.isTimeout) {
    return new Error(
      `Git command timed out after ${error.timeout}ms: ${command}\nTo give git more time, set \`gitTimeout\` (in seconds) in your Chromatic config file.`,
      { cause: error }
    );
  }

  return error;
}
