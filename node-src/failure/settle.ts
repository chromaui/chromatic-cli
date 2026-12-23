import * as Sentry from '@sentry/node';

import type { Output } from '../lib/getRunOutput';
import type { Logger } from '../lib/log';
import { rewriteErrorMessage } from '../lib/utilities';
import type { Context, InitialContext } from '../types';
import fatalError from '../ui/messages/errors/fatalError';
import noPackageJson from '../ui/messages/errors/noPackageJson';
import { decideFailure } from './decide';
import { type ExitCodeKey, exitCodes } from './exitCodes';
import { ArgumentError, exitCodeKeyOf, faultOf } from './failures';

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
  const exitCodeKey = exitCodeKeyOf(thrown);
  if (exitCodeKey) record(ctx, exitCodeKey, faultOf(thrown) === 'user');
}

/**
 * Report a failure to Sentry, whose `beforeSend` drops it unless `shouldReport` says otherwise. Pass
 * a fingerprint when its issue groups by something other than its stack trace. It is
 * `Sentry.captureException` itself rather than a wrapper, because Sentry groups a value that isn't
 * an `Error`, such as a GraphQL error, by the stack of the code that reports it, and a wrapper's
 * frame would move those events to new issues.
 */
export const reportToSentry: (error: unknown, options?: { fingerprint?: string[] }) => void =
  Sentry.captureException;

/**
 * Settle what a build's steps threw, after `runBuild` reports it: record the exit code
 * `decideFailure` picks, if any, and rewrite the error's message for the debug box and `run()`'s
 * caller.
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
    record(ctx, exitCodeKeyOf(error) ?? 'UNKNOWN_ERROR', false);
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
 * End a run in a folder with no `package.json`: print why and give `run()` 253 to resolve with. The
 * CLI and the Action exit with it, and a program that called `run()`, such as Storybook running the
 * Visual Tests addon, keeps running.
 *
 * @param log The run's logger.
 *
 * @returns What `run()` resolves with.
 */
export function endRunWithoutPackageJson(log: Logger): Pick<Output, 'code'> {
  log.error(noPackageJson());
  return { code: exitCodes.PACKAGE_JSON_NOT_FOUND };
}

/**
 * Settle a CLI run whose `run()` rejected. Arguments it can't run with print after `Error: ` and
 * exit 254 without a report. Anything else is reported, prints its message, and exits 255.
 *
 * @param thrown What `run()` rejected with.
 *
 * @returns The code the CLI exits with.
 */
export function settleCliFailure(thrown: unknown) {
  if (thrown instanceof ArgumentError) {
    console.error(`Error: ${thrown.message}`);
    return thrown.exitCode;
  }
  reportToSentry(thrown);
  console.error(thrown instanceof Error ? thrown.message : thrown);
  return exitCodes.UNKNOWN_ERROR;
}

/**
 * Settle a failure of the GitHub Action, which prints it with its own annotations. A failure in its
 * catch around `run()` (`action`) exits 1 without a report, as the Action always has; a failure
 * outside it (`action-crash`), such as reading an event it doesn't expect, exits 1 and is reported.
 *
 * @param thrown What failed.
 * @param point Which catch caught it.
 *
 * @returns The code the Action exits with.
 */
export function settleActionFailure(thrown: unknown, point: 'action' | 'action-crash') {
  if (point === 'action-crash') reportToSentry(thrown);
  return 1;
}
