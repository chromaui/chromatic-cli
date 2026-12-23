import { type ExitCodeKey, exitCodes } from './exitCodes';

/**
 * Who must act to fix a failure. It decides whether the debug box prints and whether Sentry gets
 * the failure:
 *
 * - `user`: the user's project, options or account. The step's own output says what to change, so
 *   no debug box prints and Sentry doesn't get it.
 * - `environment`: something neither the CLI nor the user's code controls, such as an index outage.
 *   The debug box prints, and Sentry doesn't get it, also when it is only another error's `cause`.
 * - `ours`: a bug in the CLI, or a failure nobody could name. The debug box prints and Sentry gets
 *   it, unless an error in its `cause` chain is `environment`'s.
 */
export type Fault = 'user' | 'environment' | 'ours';

/** The codes a failure can exit with. The others are build outcomes, which `recordBuildOutcome` sets. */
type FailureCode = Exclude<ExitCodeKey, 'OK' | 'BUILD_HAS_CHANGES' | 'BUILD_HAS_ERRORS'>;

interface FailureOptions {
  /** The error that caused this one, as `Error`'s own `cause`. */
  cause?: unknown;
}

/**
 * A failure the CLI names: its exit code and who caused it. Build one with `userFailure`,
 * `environmentFailure` or `ourFailure`; this file doesn't export the class, so nothing else creates
 * one. It keeps the name `TaskFailure`, because Sentry titles issues by an error's
 * name and the debug box prints it as `errorType`. It has fields and no methods, because knip can't
 * report unused class members. Its fields are the ones it had before it gained a fault, which
 * `chromatic/node` callers can read on `originalError` in `experimental_onTaskError` and on what
 * `run()` rejects with. Its fault and exit code name live in `named`, which only this file reads,
 * so those callers see the same error as before; read them with `faultOf` and `exitCodeKeyOf`.
 */
class TaskFailure extends Error {
  readonly exitCode: number;
  readonly userError: boolean;

  constructor(
    fault: Fault,
    exitCodeKey: FailureCode,
    message: string,
    options: FailureOptions | undefined,
    factory: (...args: never[]) => TaskFailure
  ) {
    super(message, { cause: options?.cause });
    // Start the stack at the throw site, below the factory that built it, because Sentry groups
    // issues by their newest in-app frames.
    Error.captureStackTrace(this, factory);
    this.name = 'TaskFailure';
    this.exitCode = exitCodes[exitCodeKey];
    this.userError = fault === 'user';
    named.set(this, { fault, exitCodeKey });
  }
}

const named = new WeakMap<TaskFailure, { fault: Fault; exitCodeKey: FailureCode }>();

/**
 * Arguments a command can't run with, such as an unknown flag or a value that isn't one of a
 * flag's choices. The CLI prints the message after `Error: ` and exits with `exitCode` before
 * anything runs, and Sentry doesn't get it. `bin-src/register.js` reads `exitCode` for subcommands.
 */
export class ArgumentError extends Error {
  readonly exitCode = exitCodes.INVALID_OPTIONS;

  constructor(message: string) {
    super(message);
    this.name = 'ArgumentError';
  }
}

// Errors the CLI didn't create, rethrown as they are, that `markEnvironmentFault` gave the
// `environment` fault.
const environmentFaults = new WeakSet<object>();

/**
 * Give an error the CLI didn't create the `environment` fault, such as a package manager that
 * failed in the user's environment, so Sentry drops it. Mark it where it is thrown, as in
 * `throw markEnvironmentFault(err)`, and the error keeps its own name and Sentry grouping.
 *
 * @param error The error to mark.
 *
 * @returns The same error.
 */
export function markEnvironmentFault<E extends object>(error: E): E {
  environmentFaults.add(error);
  return error;
}

/**
 * A failure the user fixes, such as a dirty workspace or an invalid project token.
 *
 * @param exitCodeKey The code the run exits with.
 * @param message What failed. The step's own output says what to change.
 * @param options The error's `cause`.
 *
 * @returns The failure to throw.
 */
export function userFailure(exitCodeKey: FailureCode, message: string, options?: FailureOptions) {
  return new TaskFailure('user', exitCodeKey, message, options, userFailure);
}

/**
 * A failure neither the CLI nor the user's code controls, such as an index outage.
 *
 * @param exitCodeKey The code the run exits with.
 * @param message What failed.
 * @param options The error's `cause`.
 *
 * @returns The failure to throw.
 */
export function environmentFailure(
  exitCodeKey: FailureCode,
  message: string,
  options?: FailureOptions
) {
  return new TaskFailure('environment', exitCodeKey, message, options, environmentFailure);
}

/**
 * A failure that is a bug in the CLI, or that the throw site can't blame on anyone else.
 *
 * @param exitCodeKey The code the run exits with.
 * @param message What failed.
 * @param options The error's `cause`, which can still keep it out of Sentry (see `Fault`).
 *
 * @returns The failure to throw.
 */
export function ourFailure(exitCodeKey: FailureCode, message: string, options?: FailureOptions) {
  return new TaskFailure('ours', exitCodeKey, message, options, ourFailure);
}

/**
 * Who caused a failure the CLI named with `userFailure`, `environmentFailure` or `ourFailure`.
 *
 * @param error Anything thrown.
 *
 * @returns The failure's fault, or `undefined` for any other error.
 */
export function faultOf(error: unknown): Fault | undefined {
  return error instanceof TaskFailure ? named.get(error)?.fault : undefined;
}

/**
 * The code a failure the CLI named with `userFailure`, `environmentFailure` or `ourFailure` exits
 * with.
 *
 * @param error Anything thrown.
 *
 * @returns The failure's exit code name, or `undefined` for any other error.
 */
export function exitCodeKeyOf(error: unknown): FailureCode | undefined {
  return error instanceof TaskFailure ? named.get(error)?.exitCodeKey : undefined;
}

/**
 * Whether `markEnvironmentFault` marked an error. Only `decide.ts` reads it; `faultOf` leaves it
 * out, because callers such as the upload step act on the failures the CLI named.
 *
 * @param error An error.
 *
 * @returns True when the error was marked.
 */
export function hasEnvironmentMark(error: object) {
  return environmentFaults.has(error);
}
