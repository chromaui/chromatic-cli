import { Context } from '../types';

/**
 * Keep this in sync with https://github.com/chromaui/chromatic-docs/blob/main/src/content/configuration/cli.mdx#exit-codes
 */
export const exitCodes = {
  // Generic results
  OK: 0,
  UNKNOWN_ERROR: 255,

  // Chromatic build results
  BUILD_HAS_CHANGES: 1,
  BUILD_HAS_ERRORS: 2,
  BUILD_FAILED: 3,
  BUILD_NO_STORIES: 4,
  BUILD_WAS_LIMITED: 5,
  BUILD_WAS_CANCELED: 6,

  // Chromatic account issues
  ACCOUNT_QUOTA_REACHED: 11,
  ACCOUNT_PAYMENT_REQUIRED: 12,

  // Storybook issues
  STORYBOOK_BUILD_FAILED: 21,
  STORYBOOK_START_FAILED: 22,
  STORYBOOK_BROKEN: 23,

  // E2E errors
  E2E_BUILD_FAILED: 51,

  // Subprocess errors
  GIT_NOT_CLEAN: 101,
  GIT_OUT_OF_DATE: 102,
  GIT_NO_MERGE_BASE: 103,
  NPM_INSTALL_FAILED: 104,
  NPM_BUILD_STORYBOOK_FAILED: 105,
  STORYBOOK_BUILD_TIMEOUT: 106,

  // I/O errors
  FETCH_ERROR: 201,
  GRAPHQL_ERROR: 202,
  MISSING_DEPENDENCY: 210,
  VERIFICATION_TIMEOUT: 220,
  INVALID_OPTIONS: 254,
};

export const setExitCode = (ctx: Partial<Context>, exitCode: number, userError = false) => {
  const [exitCodeKey] = Object.entries(exitCodes).find(([_, code]) => code === exitCode) || [];
  if (!exitCodeKey) throw new Error(`Invalid exitCode: ${exitCode}`);
  ctx.exitCode = exitCode;
  ctx.exitCodeKey = exitCodeKey;
  ctx.userError = userError;
};

/**
 * Thrown by a task's `run` to fail with a specific exit code. `run` has no `ctx`, so it
 * can't call `setExitCode` directly. `runTask` catches this and applies the exit code before
 * rendering the failure and rethrowing.
 */
export class TaskFailure extends Error {
  readonly exitCode: number;
  readonly userError: boolean;

  constructor(
    message: string,
    options: { exitCode: number; userError?: boolean; cause?: unknown }
  ) {
    super(message, { cause: options.cause });
    this.name = 'TaskFailure';
    this.exitCode = options.exitCode;
    this.userError = options.userError ?? false;
  }
}

const notOurBugs = new WeakSet<object>();

/**
 * Mark an error as one we can't fix, such as a package manager that failed in the user's
 * environment, so Sentry drops it. Mark it where it is thrown, as in `throw markNotOurBug(err)`.
 *
 * @param error The error to mark.
 *
 * @returns The same error.
 */
export function markNotOurBug<T extends object>(error: T): T {
  notOurBugs.add(error);
  return error;
}

/**
 * Whether an error, or any error in its `cause` chain, was marked with `markNotOurBug`, such as a
 * `TaskFailure` whose cause is a failed install.
 *
 * @param error The error to check.
 *
 * @returns True when the error or one of its causes is marked.
 */
export function isNotOurBug(error: unknown): boolean {
  return error instanceof Error && (notOurBugs.has(error) || isNotOurBug(error.cause));
}
