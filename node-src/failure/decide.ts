import { ExecaError } from 'execa';

import type { GitError } from '../git';
import { HTTPClientError } from '../io/httpClient';
import { getTaskTitle } from '../lib/tasks';
import type { Context } from '../types';
import buildCanceled from '../ui/messages/errors/buildCanceled';
import fetchError from '../ui/messages/errors/fetchError';
import graphqlError from '../ui/messages/errors/graphqlError';
import missingStories from '../ui/messages/errors/missingStories';
import taskError from '../ui/messages/errors/taskError';
import type { ExitCodeKey } from './exitCodes';
import { type Fault, faultOf, hasEnvironmentMark } from './failures';

/** What a build does with an error its steps threw. */
interface BuildFailureDecision {
  /** The code to exit with, when the error says which. Otherwise the code a step set stays. */
  exitCodeKey?: ExitCodeKey;
  fault: Fault;
  /** The message the error is rewritten with, which the debug box and `run()`'s caller see. */
  message: string;
}

const NO_STORIES = 'Cannot run a build with no stories';

/**
 * Decide how a build ends after its steps threw: the exit code, who caused it, and the message.
 * Errors the CLI didn't create, such as a failed request, name no exit code, so their type or
 * message picks one here.
 *
 * The checks run in order, and the first match wins, so moving one changes exit codes. #1785 put
 * the HTTP status check ahead of the others, and every HTTP status from any request then exited 201
 * (CAP-5997); the failure pin's `runBuild's ladder` rows hold today's order. A GraphQLError saying
 * the build has no stories matches GraphQLError first, so it exits 202, not 4.
 *
 * @param ctx The build's context. Reads the exit code a step set and whether the build was aborted.
 * @param thrown What the build's steps threw.
 *
 * @returns The decision.
 */
export function decideFailure(ctx: Context, thrown: any): BuildFailureDecision {
  const task = { title: getTaskTitle(ctx) };
  const aborted = ctx.options.experimental_abortSignal?.aborted;
  // An HTTP status keeps a nonzero exit code a step already set, and leaves an abort to its own check.
  if (thrown instanceof HTTPClientError && !ctx.exitCode && !aborted) {
    const response = { response: thrown.response, statusCode: thrown.response.status };
    return { exitCodeKey: 'FETCH_ERROR', fault: 'ours', message: fetchError(task, response) };
  }
  if (thrown.code === 'ECONNREFUSED') {
    return { exitCodeKey: 'FETCH_ERROR', fault: 'ours', message: fetchError(task, thrown) };
  }
  if (thrown.name === 'GraphQLError') {
    return { exitCodeKey: 'GRAPHQL_ERROR', fault: 'ours', message: graphqlError(task, thrown) };
  }
  if (thrown.message.startsWith(NO_STORIES)) {
    return { exitCodeKey: 'BUILD_NO_STORIES', fault: 'ours', message: missingStories(ctx) };
  }
  // Only `run({ options })` can abort a build, and only the CLI's and the Action's mains load Sentry,
  // so an abort is the user's: it prints no debug box, and Sentry isn't running where a build can
  // abort. `shouldReport` would still report the AbortError, as the failure pin's abort row shows.
  if (aborted) {
    return { exitCodeKey: 'BUILD_WAS_CANCELED', fault: 'user', message: buildCanceled() };
  }
  return { fault: 'ours', message: taskError(task, thrown) };
}

/** Who causes each kind of git failure. A new kind doesn't compile until it has one. */
const gitErrorFaults = {
  timeout: 'ours',
  'not-a-repository': 'ours',
  // A missing `cwd` fails the spawn as a missing git does, and may be our bug. The runner can tell
  // them apart only when git fails, so it marks a missing git with `markEnvironmentFault` (#1832).
  'not-installed': 'ours',
  'no-commits': 'ours',
  'missing-reference': 'ours',
  failed: 'ours',
} satisfies Record<GitError['kind'], Fault>;

/**
 * Whether a command looks stopped from outside the CLI, such as by a cancelled CI job, a job
 * timeout, or Ctrl+C: it died of SIGTERM or SIGINT, or exited 143 or 130, as a shell reports those.
 * When the CLI gets one of these signals and has no handler of its own for it, execa's exit cleanup
 * passes SIGTERM on to every child it runs. The CLI usually dies of the signal before it can report
 * anything, but as PID 1 in a container the kernel ignores the signal for it, so it keeps running
 * and reports each child's failure. A command that exits 143 or 130 by choice matches too.
 *
 * @param error execa's error for the command.
 *
 * @returns True when something outside the CLI stopped the command.
 */
function stoppedByASignal(error: ExecaError) {
  // execa sends SIGTERM itself on a `timeout`, a `cancelSignal`, or output that outgrew the
  // buffer. Our own `.kill()` sends SIGKILL (see `runCommand`).
  if (error.timedOut || error.isCanceled || error.isMaxBuffer) return false;
  // A shell reports a child killed by signal N as exit code 128 + N.
  return (
    error.signal === 'SIGTERM' ||
    error.signal === 'SIGINT' ||
    error.exitCode === 143 ||
    error.exitCode === 130
  );
}

/**
 * Who caused one error, leaving out its `cause`: a mark from `markEnvironmentFault`, the fault a
 * failure the CLI named carries, or the kind of a failed git command.
 *
 * @param error An error.
 *
 * @returns The fault, or `undefined` when nothing names one.
 */
function ownFault(error: Error): Fault | undefined {
  if (hasEnvironmentMark(error)) return 'environment';
  const named = faultOf(error);
  if (named) return named;
  // By name, because importing the git module would close a cycle through it back into this one.
  if (error.name === 'GitError') return gitErrorFaults[(error as GitError).kind];
  return undefined;
}

/**
 * An error and the errors in its `cause` chain, outermost first.
 *
 * @param thrown What failed.
 *
 * @returns The chain, or `undefined` when it loops.
 */
function causeChain(thrown: unknown): Error[] | undefined {
  const chain: Error[] = [];
  for (let error = thrown; error instanceof Error; error = error.cause) {
    if (chain.includes(error)) return undefined;
    chain.push(error);
  }
  return chain;
}

/**
 * Whether Sentry gets a failure, from who caused it (see `Fault`). It is `beforeSend`'s only test,
 * so a report from anywhere follows it. A failure the user caused stays out, and so does one stopped
 * from outside, judged by the first command in its `cause` chain. A failure the environment caused
 * stays out also when it is only a `cause`, such as a failed install inside a task's failure. A
 * user's failure found only in a `cause` is still reported.
 *
 * @param thrown What failed.
 *
 * @returns True when Sentry gets it.
 */
export function shouldReport(thrown: unknown) {
  if (faultOf(thrown) === 'user') return false;
  const chain = causeChain(thrown);
  // A chain that loops is reported as it is. Before this rule, reading one overflowed the stack in
  // `beforeSend`, and Sentry got that RangeError instead; the failure pin holds it.
  if (!chain) return true;
  const command = chain.find((error) => error instanceof ExecaError);
  if (command && stoppedByASignal(command)) return false;
  return !chain.some((error) => ownFault(error) === 'environment');
}
