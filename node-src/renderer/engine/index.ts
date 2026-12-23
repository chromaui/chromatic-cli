import { setTaskTitle } from '@cli/tasks';

import { settleTaskFailure } from '../../failure';
import { Context, Deps, Task, TaskFunction, TaskName, TaskReporter, TaskResult } from '../../types';

/**
 * A `TaskRenderer` consumes the `Task` state objects emitted by a task's
 * lifecycle (defined in `ui/tasks/*`) and updates the underlying UI accordingly.
 *
 * Implementations should assume one `start` call, zero or more `update` calls, and one `succeed` or
 * `fail` call.
 */
export interface TaskRenderer {
  /** Task has begun. `state` is the `pending` transition. */
  start: (state: Task) => void;
  /**
   * Progress update while the task body runs, pushed via `deps.report`. `state.output` carries the
   * message; `state.progress` carries optional numeric progress for renderers that draw a bar.
   */
  update: (state: Task) => void;
  /**
   * Task finished without throwing. `state` is the `success`, `partial` or `skipped` transition, or
   * the pending state with the skip reason as output. A `status` of `error` means it finished with a
   * failed result, such as a build Chromatic reports as failed: the Clack renderers mark it as
   * failed but still show its output, which `fail` leaves out.
   */
  succeed: (state: Task) => void;
  /** Task threw. `state.title` is a short failure headline; `state.output` is the error body. */
  fail: (state: Task) => void;
}

/**
 * Renderer-agnostic task configuration. `TaskRenderer` implementations are responsible for renderer-specific
 * UI behavior.
 *
 * `transitions` are the ctx -> Task functions from `ui/tasks/*`.
 * `extractInput` / `run` / `applyOutput` are the business-logic hooks defined in `tasks/*`.
 */
// `TDeps` is the part of `Deps` the task's `run` reads, so tests can pass only that part.
export interface TaskConfig<TInput, TOutput, TPartial = never, TDeps = Deps> {
  name: TaskName;
  // The title before the task starts. A function when it depends on ctx, such as the build type.
  title: string | ((ctx: Context) => string);
  transitions: {
    pending: (ctx: Context) => Task;
    success: (ctx: Context, output?: TOutput) => Task;
    partial?: (ctx: Context, partial: TPartial) => Task;
    failure?: (ctx: Context, error: Error) => Task;
    // Rendered when `run` returns `skip-self`. Falls back to the pending state (reason as output).
    skipped?: (ctx: Context) => Task;
  };
  extractInput: (ctx: Context) => TInput;
  run: TaskFunction<TInput, TOutput, TDeps, TPartial>;
  applyOutput?: (ctx: Context, output: TOutput) => void | Promise<void>;
  applyPartial?: (ctx: Context, partial: TPartial) => void | Promise<void>;
}

/**
 * Run a single task to completion, driving the supplied `TaskRenderer` through its lifecycle.
 *
 * @param ctx The CLI context (mutated: task, startedAt, skip). Also records the task's title for error
 *   messages.
 * @param config The task configuration.
 * @param renderer The presentation adapter.
 *
 * @returns A promise that resolves when the task completes (rejects, after `renderer.fail`, on error).
 */
export async function runTask<TInput, TOutput, TPartial = never>(
  ctx: Context,
  config: TaskConfig<TInput, TOutput, TPartial>,
  renderer: TaskRenderer
): Promise<void> {
  // An upstream task decided to short-circuit the pipeline, so downstream tasks bail
  if (ctx.skip) {
    ctx.log.debug(`Skipping task '${config.name}' due to upstream skip`);
    return;
  }

  ctx.task = config.name;
  const title = typeof config.title === 'function' ? config.title(ctx) : config.title;
  setTaskTitle(ctx, title);
  ctx.startedAt = Number.isInteger(ctx.now) ? ctx.now : Date.now();
  ctx.options.experimental_abortSignal?.throwIfAborted();
  ctx.options.experimental_onTaskStart?.({ ...ctx });

  const pending = config.transitions.pending(ctx);
  renderer.start(pending);

  try {
    const input = config.extractInput(ctx);
    const deps = buildDeps(ctx, makeReporter(ctx, renderer, title));
    const result = await config.run(deps, input);
    await applyResult(ctx, config, result, renderer);
  } catch (error) {
    settleTaskFailure(ctx, error);
    renderer.fail(failureState(ctx, config, error as Error, pending.title));
    throw error;
  }

  ctx.options.experimental_onTaskComplete?.({ ...ctx });
}

/**
 * Build the `Deps` a task's `run` receives: the parts of the context a task body may use.
 *
 * @param ctx The CLI context.
 * @param report The reporter for the running task, from `makeReporter`.
 *
 * @returns The task's dependencies.
 */
function buildDeps(ctx: Context, report: TaskReporter): Deps {
  return {
    log: ctx.log,
    client: ctx.client,
    http: ctx.http,
    repository: ctx.repository,
    env: ctx.env,
    options: ctx.options,
    runtime: ctx.runtime,
    analytics: ctx.analytics,
    pkg: ctx.pkg,
    sessionId: ctx.sessionId,
    packageJson: ctx.packageJson,
    report,
  };
}

/**
 * Build the reporter injected as `deps.report`, used to enable mid-task UI updates through the
 * renderer's `update` hook. These updates are also fanned out to `experimental_onTaskProgress`
 * (this callback only accepts numeric progress, not textual updates).
 *
 * @param ctx The CLI context.
 * @param renderer The active renderer for the running task.
 * @param initialTitle The title each update shows until one arrives with a title of its own.
 *
 * @returns A `TaskReporter` closed over the current task's renderer.
 */
function makeReporter(ctx: Context, renderer: TaskRenderer, initialTitle: string): TaskReporter {
  let title = initialTitle;
  return (update) => {
    if (update.title !== undefined) {
      title = update.title;
      setTaskTitle(ctx, title);
    }
    if (update.build !== undefined) ctx.build = update.build;

    renderer.update({
      title,
      output: update.output,
      progress: update.progress,
    });

    if (update.progress) {
      ctx.options.experimental_onTaskProgress?.({ ...ctx }, update.progress);
    }
  };
}

/**
 * Maps task results to context mutations and UI state objects, as well as calling the underlying renderer to
 * drive the UI.
 *
 * @param ctx The CLI context (mutated: skip). Also records the task's title for error messages.
 * @param config The task configuration supplying transitions and apply hooks.
 * @param result The result of the called task.
 * @param renderer The renderer to drive.
 */
// eslint-disable-next-line complexity
async function applyResult<TInput, TOutput, TPartial>(
  ctx: Context,
  config: TaskConfig<TInput, TOutput, TPartial>,
  result: TaskResult<TOutput, TPartial>,
  renderer: TaskRenderer
): Promise<void> {
  switch (result.kind) {
    case 'continue': {
      await config.applyOutput?.(ctx, result.output);
      const success = config.transitions.success(ctx, result.output);
      setTaskTitle(ctx, success.title);
      renderer.succeed(success);
      return;
    }
    case 'partial': {
      await config.applyPartial?.(ctx, result.output);
      // A `partial` result means "we did some work, but we're stopping the pipeline early" (e.g. a
      // rebuild that found nothing to do). Fall back to the success copy if no `partial` transition
      // is provided, since from the user's perspective the task didn't fail.
      const partial =
        config.transitions.partial?.(ctx, result.output) ?? config.transitions.success(ctx);
      setTaskTitle(ctx, partial.title);
      renderer.succeed(partial);
      ctx.skip = true;
      return;
    }
    case 'skip': {
      // The task succeeded (hence `renderer.succeed`) but halted the pipeline rather than
      // completing, so the messaging reflects pending. Render the skip `reason` as output (mirrors
      // skip-self) so the frame explains why instead of showing a bare "Starting…" subtitle.
      renderer.succeed({ ...config.transitions.pending(ctx), output: result.reason });
      ctx.skip = true;
      return;
    }
    case 'skip-self': {
      // The task skipped itself but the pipeline continues, so we do NOT set ctx.skip. Prefer an
      // explicit `skipped` transition; otherwise fall back to the pending state with the reason.
      const skipped = config.transitions.skipped?.(ctx) ?? {
        ...config.transitions.pending(ctx),
        output: result.reason,
      };
      setTaskTitle(ctx, skipped.title);
      renderer.succeed(skipped);
      return;
    }
    default:
      result satisfies never;
  }
}

/**
 * Derive the `Task` state for a failure. Prefers an explicit `failure` transition from
 * `ui/tasks/*`; otherwise builds a fallback from the pending title.
 *
 * @param ctx The CLI context.
 * @param config The task configuration, used for an explicit `failure` transition.
 * @param error The thrown error whose message becomes the failure body.
 * @param pendingTitle The title of the pending task.
 *
 * @returns The `Task` state describing the failure for the renderer.
 */
function failureState<TInput, TOutput, TPartial>(
  ctx: Context,
  config: TaskConfig<TInput, TOutput, TPartial>,
  error: Error,
  pendingTitle: string
): Task {
  return config.transitions.failure?.(ctx, error) ?? fallbackFailureState(pendingTitle, error);
}

/**
 * The failure state `runTask` derives when a task supplies no explicit `failure` transition.
 * Exported so Storybook frames can render the exact state the runtime would produce.
 *
 * @param pendingTitle The title of the task's `pending` transition.
 * @param error The thrown error whose message becomes the failure body.
 *
 * @returns The `Task` state describing the failure for the renderer.
 */
export function fallbackFailureState(pendingTitle: string, error: Error): Task {
  return {
    status: 'error',
    title: `${pendingTitle} failed`,
    output: error.message,
  };
}
