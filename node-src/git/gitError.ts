import gitNotInitialized from '../ui/messages/errors/gitNotInitialized';
import type { GitCommand } from './runner';

/**
 * How a git command failed. `failed` covers every failure without a kind of its own, such as git
 * exiting with an error, being killed, or printing nothing.
 */
export type GitErrorKind =
  'timeout' | 'not-a-repository' | 'not-installed' | 'no-commits' | 'missing-reference' | 'failed';

/** What git left behind when it failed, where it ran at all. */
interface GitFailureDetails {
  /** The failure the error stands for, such as execa's error. */
  cause?: unknown;
  /** Git's exit code, when git ran and exited. */
  exitCode?: number;
  /** What git wrote to stderr, when git ran. */
  stderr?: string;
}

/**
 * Describe a command for logs and error messages. Arguments are shell-quoted where needed, so
 * argument boundaries stay visible and the line can be pasted into a terminal.
 *
 * @param command The command as an argv array.
 *
 * @returns The command as one line.
 */
export function describeCommand(command: GitCommand) {
  return command
    .map((argument) =>
      /^[\w@%+=:,./-]+$/.test(argument) ? argument : `'${argument.replaceAll("'", `'\\''`)}'`
    )
    .join(' ');
}

/**
 * A failed git command: how it failed and the command that ran. The runner throws one for every
 * failure, with the message users see, so code reads `kind` instead of matching the message.
 */
export class GitError extends Error {
  /**
   * The failure of a command run outside a git repository, with the message users see. The runner
   * returns it when git says so, and a check can throw it before git runs.
   *
   * @param command The command that needs a repository.
   * @param details What git left behind, if it ran.
   *
   * @returns The error.
   */
  static notARepository(command: GitCommand, details?: GitFailureDetails) {
    return new GitError(
      'not-a-repository',
      command,
      gitNotInitialized({ command: describeCommand(command) }),
      details
    );
  }

  readonly kind: GitErrorKind;

  readonly command: GitCommand;

  readonly exitCode?: number;

  readonly stderr?: string;

  constructor(
    kind: GitErrorKind,
    command: GitCommand,
    message: string,
    { cause, exitCode, stderr }: GitFailureDetails = {}
  ) {
    super(message, { cause });
    this.name = 'GitError';
    this.kind = kind;
    this.command = command;
    this.exitCode = exitCode;
    this.stderr = stderr;
  }
}
