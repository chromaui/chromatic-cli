import type { Logger } from '../lib/log';
import { rewriteErrorMessage } from '../lib/utilities';
import type { Context, InitialContext } from '../types';
import fatalError from '../ui/messages/errors/fatalError';
import noPackageJson from '../ui/messages/errors/noPackageJson';
import { decideFailure } from './decide';
import { type ExitCodeKey, exitCodes } from './exitCodes';
import { TaskFailure } from './failures';

/**
 * How a published build ended, as Chromatic reports it: the build passed, has changes or errors,
 * failed, was limited or canceled, or the account ran out of snapshots or needs payment.
 */
export type BuildOutcome =
  | 'OK'
  | 'BUILD_HAS_CHANGES'
  | 'BUILD_HAS_ERRORS'
  | 'BUILD_FAILED'
  | 'BUILD_WAS_LIMITED'
  | 'BUILD_WAS_CANCELED'
  | 'ACCOUNT_QUOTA_REACHED'
  | 'ACCOUNT_PAYMENT_REQUIRED';

// Whether the user acts on each outcome. Chromatic's own failure is the one that isn't.
const userOutcomes: Record<BuildOutcome, boolean> = {
  OK: false,
  BUILD_HAS_CHANGES: true,
  BUILD_HAS_ERRORS: true,
  BUILD_FAILED: false,
  BUILD_WAS_LIMITED: true,
  BUILD_WAS_CANCELED: true,
  ACCOUNT_QUOTA_REACHED: true,
  ACCOUNT_PAYMENT_REQUIRED: true,
};

/**
 * Write how the run ends onto its context, which `run()` returns and the debug box prints. This is
 * the only writer of `exitCode`, `exitCodeKey` and `userError`, so they always agree.
 *
 * @param ctx The run's context.
 * @param exitCodeKey The code the run exits with.
 * @param userError Whether the user caused it, which keeps the debug box from printing.
 */
function record(ctx: Partial<Context>, exitCodeKey: ExitCodeKey, userError: boolean) {
  ctx.exitCode = exitCodes[exitCodeKey];
  ctx.exitCodeKey = exitCodeKey;
  ctx.userError = userError;
}

/**
 * Record how a published build ended, or `OK` once a run is ready to build.
 *
 * @param ctx The run's context.
 * @param outcome How the build ended.
 */
export function recordBuildOutcome(ctx: Partial<Context>, outcome: BuildOutcome) {
  record(ctx, outcome, userOutcomes[outcome]);
}

/**
 * Settle what a build step threw, before its failure renders: a failure the CLI named records its
 * exit code and who caused it. Anything else leaves them to the build's catch.
 *
 * @param ctx The build's context.
 * @param thrown What the step threw.
 */
export function settleTaskFailure(ctx: Context, thrown: unknown) {
  if (thrown instanceof TaskFailure) {
    record(ctx, thrown.exitCodeKey, thrown.fault === 'user');
  }
}

/**
 * Settle what a build's steps threw: record the exit code `decideFailure` picks, if any, and
 * rewrite the error's message for the debug box and `run()`'s caller.
 *
 * @param ctx The build's context.
 * @param thrown What the steps threw.
 *
 * @returns The error to rethrow.
 */
export function settleBuildFailure(ctx: Context, thrown: any): Error {
  const { exitCodeKey, fault, message } = decideFailure(ctx, thrown);
  if (exitCodeKey) record(ctx, exitCodeKey, fault === 'user');
  return rewriteErrorMessage(thrown, message);
}

/**
 * Present a failed build: fall back to an exit code when nothing set one, tell
 * `experimental_onTaskError`, and print the debug box unless the user caused the failure.
 *
 * @param ctx The build's context.
 * @param error The error the build ended with.
 */
export function presentBuildFailure(ctx: Context, error: Error) {
  // Before formatting, so the debug box shows the code the run exits with. A failure thrown
  // outside a step brings its own code, and, as setExitCode did, never counts as the user's.
  if (!ctx.exitCode) {
    record(ctx, error instanceof TaskFailure ? error.exitCodeKey : 'UNKNOWN_ERROR', false);
  }
  const formattedError = fatalError(ctx, error);

  ctx.options.experimental_onTaskError?.(ctx, { formattedError, originalError: error });

  if (!ctx.userError) {
    ctx.log.info('');
    ctx.log.error(formattedError);
  }
}

/**
 * Settle a run that failed before its build, such as on invalid options: print the debug box, tell
 * `experimental_onTaskError`, and exit 254 as the user's failure.
 *
 * @param ctx The run's context.
 * @param thrown What failed, or several errors.
 */
export function settleOptionsFailure(ctx: InitialContext, thrown: Error | Error[]) {
  ctx.log.info('');
  ctx.log.error(fatalError(ctx, [thrown].flat()));
  ctx.extraOptions?.experimental_onTaskError?.(ctx, {
    formattedError: fatalError(ctx, [thrown].flat()),
    originalError: thrown,
  });
  record(ctx, 'INVALID_OPTIONS', true);
}

/**
 * End a run in a folder with no `package.json`. It exits the process, also when `run()` was called
 * from another program, such as Storybook running the Visual Tests addon.
 *
 * @param log The run's logger.
 */
export function endRunWithoutPackageJson(log: Logger): never {
  log.error(noPackageJson());
  process.exit(exitCodes.PACKAGE_JSON_NOT_FOUND);
}
