import chalk from 'chalk';
import Listr from 'listr';
import pluralize from 'pluralize';

import { Context, Deps, Task, TaskName } from '../types';

type ValueFunction = string | ((ctx: Context, task: Task) => string);

// The title of the task running on each context, or of the last one that ran, which error
// messages name ("Failed to authenticate"). It's kept off `Context`, which `chromatic/node` exports.
const taskTitles = new WeakMap<Context, string>();

export const setTaskTitle = (ctx: Context, title: string) => taskTitles.set(ctx, title);

export const getTaskTitle = (ctx: Context) => taskTitles.get(ctx) ?? '';

type ListrTaskConfig = Pick<Listr.ListrTask<Context>, 'skip'> & {
  name: TaskName;
  title: string;
  steps: ((ctx: Context, task: Listr.ListrTaskWrapper<Context> | Task) => void | Promise<void>)[];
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
  // Listr tasks have no reporter: their steps mutate the Listr task object directly.
  report: () => {},
});

/**
 * Creates a Listr task that runs its steps in order, for the tasks that still run under Listr
 * (`report` and `share`) rather than the new engine's `runTask`.
 *
 * @param config The task's name, title, optional `skip`, and steps.
 *
 * @returns A Listr.ListrTask suitable for inclusion in the pipeline.
 */
export function createTask(config: ListrTaskConfig): Listr.ListrTask<Context> {
  const { name, title, skip, steps } = config;
  return {
    title,
    skip,
    task: async (ctx: Context, listrTask: Listr.ListrTaskWrapper<Context>) => {
      ctx.task = name;
      setTaskTitle(ctx, title);
      ctx.startedAt = Number.isInteger(ctx.now) ? ctx.now : Date.now();
      ctx.options.experimental_onTaskStart?.({ ...ctx });

      for (const step of steps) {
        ctx.options.experimental_abortSignal?.throwIfAborted();
        await step(ctx, listrTask);
      }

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
