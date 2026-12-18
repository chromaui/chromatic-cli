import pluralize from 'pluralize';

import { Context, Deps } from '../types';

// The title of the task running on each context, or of the last one that ran, which error
// messages name ("Failed to authenticate"). It's kept off `Context`, which `chromatic/node` exports.
const taskTitles = new WeakMap<Context, string>();

export const setTaskTitle = (ctx: Context, title: string) => taskTitles.set(ctx, title);

export const getTaskTitle = (ctx: Context) => taskTitles.get(ctx) ?? '';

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
  // No-op by default; `runTask` overrides this with a renderer-aware reporter.
  report: () => {},
});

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
