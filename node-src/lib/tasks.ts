import chalk from 'chalk';
import Listr from 'listr';
import pluralize from 'pluralize';

import { Context, Deps, Task, TaskFunction, TaskName, TaskResult } from '../types';

type ValueFunction = string | ((ctx: Context, task: Task) => string);

// The title of the task running on each context, or of the last one that ran, which error
// messages name ("Failed to authenticate"). It's kept off `Context`, which `chromatic/node` exports.
const taskTitles = new WeakMap<Context, string>();

export const setTaskTitle = (ctx: Context, title: string) => taskTitles.set(ctx, title);

export const getTaskTitle = (ctx: Context) => taskTitles.get(ctx) ?? '';

type ListrTaskExtras = Pick<Listr.ListrTask<Context>, 'skip'>;

type LegacyTaskConfig = ListrTaskExtras & {
  name: TaskName;
  title: string;
  steps: ((ctx: Context, task: Listr.ListrTaskWrapper<Context> | Task) => void | Promise<void>)[];
};

type AdaptedTaskConfig<TInput, TOutput, TPartial = never> = ListrTaskExtras & {
  name: TaskName;
  title: string;
  transitions?: {
    pending?: (ctx: Context) => Task;
    success?: (ctx: Context) => Task;
    partial?: (ctx: Context, partial: TPartial) => Task;
  };
  extractInput: (ctx: Context, listrTask: Listr.ListrTaskWrapper<Context>) => TInput;
  applyOutput?: (ctx: Context, output: TOutput) => void | Promise<void>;
  applyPartial?: (ctx: Context, output: TPartial) => void | Promise<void>;
  run: TaskFunction<TInput, TOutput, Deps, TPartial>;
};

export const buildDeps = (ctx: Context): Deps => ({
  log: ctx.log,
  client: ctx.client,
  http: ctx.http,
  env: ctx.env,
  options: ctx.options,
  runtime: ctx.runtime,
  analytics: ctx.analytics,
  pkg: ctx.pkg,
  sessionId: ctx.sessionId,
  packageJson: ctx.packageJson,
  // No-op by default; the new engine's `runTask` overrides this with a renderer-aware reporter.
  // Under Listr there is no reporter: legacy tasks mutate the Listr task object directly, and
  // adapted tasks have no mid-task channel here — so a task must not adopt `deps.report` until it
  // has been migrated off Listr onto `runTask`, where the override makes it live.
  report: () => {},
});

// eslint-disable-next-line complexity
async function applyAdaptedResult<TInput, TOutput, TPartial>(
  config: AdaptedTaskConfig<TInput, TOutput, TPartial>,
  ctx: Context,
  listrTask: Listr.ListrTaskWrapper<Context>,
  result: TaskResult<TOutput, TPartial>
) {
  switch (result.kind) {
    case 'continue':
      await config.applyOutput?.(ctx, result.output);
      if (config.transitions?.success)
        transitionTo(config.transitions.success, true)(ctx, listrTask);
      return;
    case 'partial':
      await config.applyPartial?.(ctx, result.output);
      if (config.transitions?.partial) {
        const { title, output } = config.transitions.partial(ctx, result.output);
        setTitle(title, output)(ctx, listrTask);
      }
      ctx.skip = true;
      return;
    case 'skip':
      ctx.skip = true;
      return;
    case 'skip-self':
      // Self-skip without halting the pipeline, so we leave ctx.skip unset.
      return;
    default:
      result satisfies never;
  }
}

async function runAdaptedTask<TInput, TOutput, TPartial>(
  config: AdaptedTaskConfig<TInput, TOutput, TPartial>,
  ctx: Context,
  listrTask: Listr.ListrTaskWrapper<Context>
) {
  ctx.options.experimental_abortSignal?.throwIfAborted();
  if (config.transitions?.pending) transitionTo(config.transitions.pending)(ctx, listrTask);
  const input = config.extractInput(ctx, listrTask);
  const result = await config.run(buildDeps(ctx), input);
  await applyAdaptedResult(config, ctx, listrTask, result);
}

async function runLegacyTask(
  config: LegacyTaskConfig,
  ctx: Context,
  listrTask: Listr.ListrTaskWrapper<Context>
) {
  for (const step of config.steps) {
    ctx.options.experimental_abortSignal?.throwIfAborted();
    await step(ctx, listrTask);
  }
}

/**
 * Creates a Listr task wrapper that supports two config shapes: a legacy `steps[]` shape
 * for unmigrated tasks, and a typed `(deps, input) => Promise<TaskResult<output>>` shape
 * (with `transitions` for UI title/output state changes) that decouples task bodies from
 * the Context god object.
 *
 * @param config Either a LegacyTaskConfig or an AdaptedTaskConfig.
 *
 * @returns A Listr.ListrTask suitable for inclusion in the pipeline.
 */
export function createTask<TInput, TOutput, TPartial = never>(
  config: AdaptedTaskConfig<TInput, TOutput, TPartial>
): Listr.ListrTask<Context>;
export function createTask(config: LegacyTaskConfig): Listr.ListrTask<Context>;
export function createTask<TInput, TOutput, TPartial = never>(
  config: LegacyTaskConfig | AdaptedTaskConfig<TInput, TOutput, TPartial>
): Listr.ListrTask<Context> {
  const { name, title, skip } = config;
  return {
    title,
    skip,
    task: async (ctx: Context, listrTask: Listr.ListrTaskWrapper<Context>) => {
      ctx.task = name;
      setTaskTitle(ctx, title);
      ctx.startedAt = Number.isInteger(ctx.now) ? ctx.now : Date.now();
      ctx.options.experimental_onTaskStart?.({ ...ctx });

      await ('run' in config
        ? runAdaptedTask(config, ctx, listrTask)
        : runLegacyTask(config, ctx, listrTask));

      ctx.options.experimental_onTaskComplete?.({ ...ctx });
    },
  };
}

const setTitle = (title: ValueFunction, subtitle?: ValueFunction) => (ctx: Context, task: Task) => {
  const ttl = typeof title === 'function' ? title(ctx, task) : title;
  const sub = typeof subtitle === 'function' ? subtitle(ctx, task) : subtitle;
  task.title = sub ? `${ttl}\n${chalk.dim(`    → ${sub}`)}` : ttl;
};

const setOutput = (output: ValueFunction) => (ctx: Context, task: Task) => {
  task.output = typeof output === 'function' ? output(ctx, task) : output;
};

export const transitionTo =
  (stateFunction: (ctx: Context) => Task, last = false) =>
  (ctx: Context, task: Task) => {
    const { title, output } = stateFunction(ctx);
    setTitle(title, last ? output : undefined)(ctx, task);
    if (!last && output) setOutput(output)(ctx, task);
  };

export const getDuration = (ctx: Context) => {
  const now = (Number.isInteger(ctx.now) ? ctx.now : Date.now()) as number;
  const startedAt = ctx.startedAt || 0;
  const duration = Math.round((now - startedAt) / 1000);
  const seconds = pluralize('second', Math.floor(duration % 60), true);
  if (duration < 60) return seconds;
  const minutes = pluralize('minute', Math.floor(duration / 60), true);
  if (duration % 60) return `${minutes} ${seconds}`;
  return minutes;
};
