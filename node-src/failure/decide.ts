import { HTTPClientError } from '../io/httpClient';
import { getTaskTitle } from '../lib/tasks';
import type { Context } from '../types';
import buildCanceled from '../ui/messages/errors/buildCanceled';
import fetchError from '../ui/messages/errors/fetchError';
import graphqlError from '../ui/messages/errors/graphqlError';
import missingStories from '../ui/messages/errors/missingStories';
import taskError from '../ui/messages/errors/taskError';
import type { ExitCodeKey } from './exitCodes';
import type { Fault } from './failures';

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
  // so an abort is the user's: it prints no debug box and never reaches Sentry.
  if (aborted) {
    return { exitCodeKey: 'BUILD_WAS_CANCELED', fault: 'user', message: buildCanceled() };
  }
  return { fault: 'ours', message: taskError(task, thrown) };
}
