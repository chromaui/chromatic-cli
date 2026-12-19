/**
 * The runner behind the git module and `execGit.ts`: each git process it starts gets `LANG=C`, the
 * caller's timeout and working directory, and the same translation of failures into user-facing
 * errors. Some git still runs elsewhere, such as env-ci's, init and doctor's, and the Action's.
 */
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';

import type { Options } from 'execa';

import type { Logger } from '../lib/log';
import { markNotOurBug } from '../lib/setExitCode';
import { runCommand } from '../lib/shell/shell';
import { NULL_BYTE } from '../lib/utilities';
import gitNoCommits from '../ui/messages/errors/gitNoCommits';
import gitNotInitialized from '../ui/messages/errors/gitNotInitialized';
import gitNotInstalled from '../ui/messages/errors/gitNotInstalled';

/** What every git process runs with: the logger, the timeout in milliseconds, and where it runs. */
export interface GitSettings {
  log: Logger;
  timeout: number;
  /** The directory git runs in. Without one, git runs in the current directory. */
  cwd?: string;
}

/**
 * Execa options plus `logResult`, which is on by default. Turn it off for a command whose output is
 * unbounded, such as a full file listing, so the debug log is not flooded with it. `all` isn't
 * accepted, because the result is always stdout alone.
 */
export type RunGitOptions = Options & { all?: never; logResult?: boolean };

const defaultOptions = {
  env: { LANG: 'C', LC_ALL: 'C' }, // make sure we're speaking English
  // Only stdout is the result: git writes warnings to stderr even when it succeeds.
  // `runGit` still puts a failure's stderr in its error message.
  all: false,
} satisfies Options;

/**
 * A git command as an argv array, starting with `git`. It runs without a shell, so each value
 * reaches git as one argument, whatever characters it contains.
 */
export type GitCommand = readonly ['git', ...string[]];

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
 * The execa options every git process starts with: the timeout, the working directory when there
 * is one, and `LANG=C`.
 *
 * @param settings The git settings.
 * @param settings.timeout
 * @param settings.cwd
 *
 * @returns Execa options for `runCommand`.
 */
function baseOptions({ timeout, cwd }: GitSettings) {
  return { timeout, ...(cwd && { cwd }), ...defaultOptions };
}

/**
 * Run a git command and return its stdout.
 *
 * @param settings The logger, timeout and working directory.
 * @param command The command to execute.
 * @param options Execa options, plus `logResult`; see `RunGitOptions`.
 * @param options.logResult Whether to write the command's output to the debug log.
 *
 * @returns The command's stdout.
 */
export async function runGit(
  settings: GitSettings,
  command: GitCommand,
  { logResult = true, ...options }: RunGitOptions = {}
) {
  const { log } = settings;
  const description = describeCommand(command);
  try {
    log.debug(`execGitCommand: ${description}`);
    const { stdout, stderr } = await runCommand(command, {
      ...baseOptions(settings),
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
 * Run a git command and stream its stdout into a file, so output of any size, such as a large
 * lockfile from `git show`, is never held in memory.
 *
 * @param settings The logger, timeout and working directory.
 * @param command The command to execute.
 * @param filePath The file to write stdout to. It is created or truncated before git runs.
 */
export async function runGitToFile(settings: GitSettings, command: GitCommand, filePath: string) {
  const { log } = settings;
  const description = describeCommand(command);
  try {
    log.debug(`execGitCommandToFile: ${description} > ${filePath}`);
    await runCommand(command, {
      ...baseOptions(settings),
      stdout: { file: filePath },
      // Buffering would also keep stdout in memory, up to execa's `maxBuffer`.
      buffer: { stdout: false },
    });
  } catch (error) {
    throw translateGitError(log, description, error);
  }
}

/**
 * Run a git command whose NUL-separated output may be too large to hold at once, such as a listing
 * of every file in a monorepo, yielding each entry as it arrives. Only stdout is read, so a stderr
 * warning can't masquerade as an entry, and nothing is written to the debug log.
 *
 * @param settings The logger, timeout and working directory.
 * @param command The command to execute, which must separate its output with NUL (`-z`).
 * @param options Execa options
 *
 * @yields {string} Each NUL-terminated entry of the command's stdout, without the terminator.
 */
export async function* runGitEntries(
  settings: GitSettings,
  command: GitCommand,
  options?: Options
): AsyncGenerator<string> {
  const { log } = settings;
  const description = describeCommand(command);
  log.debug(`execGitCommandEntries: ${description}`);
  const process = runCommand(command, {
    ...baseOptions(settings),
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
 * Run a git command and return only the first line of its output, stopping git once it arrives.
 *
 * @param settings The logger, timeout and working directory.
 * @param command The command to execute.
 * @param options Execa options
 *
 * @returns The first line of the command's output.
 */
export async function runGitFirstLine(
  settings: GitSettings,
  command: GitCommand,
  options?: Options
) {
  const { log } = settings;
  const description = describeCommand(command);
  log.debug(`execGitCommandOneLine: ${description}`);
  const process = runCommand(command, {
    ...baseOptions(settings),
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
 * Run a git command and count the lines of its output.
 *
 * @param settings The logger, timeout and working directory.
 * @param command The command to execute.
 * @param options Execa options
 *
 * @returns The number of lines the command printed.
 */
export async function runGitCountLines(
  settings: GitSettings,
  command: GitCommand,
  options?: Options
) {
  const { log } = settings;
  const description = describeCommand(command);
  log.debug(`execGitCommandCountLines: ${description}`);
  const process = runCommand(command, {
    ...baseOptions(settings),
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
function translateGitError(log: Logger, command: string, error: any): Error {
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
