import { Context, Deps } from '../types';
import { runTask, TaskConfig, TaskRenderer } from './engine';
import { getRenderer } from './engine/getRenderer';

/** A task, how an interactive run draws it, and when it runs. Each `node-src/tasks/` module exports one. */
interface StepOptions {
  renderer: () => TaskRenderer;
  when?: (ctx: Context) => boolean;
}

export type Step = TaskConfig<any, any, any> & StepOptions;

/**
 * Type-check a step against its own task's types. Tests call its hooks, such as `run`, from here.
 *
 * @param definition The step.
 *
 * @returns The same step.
 */
export function step<
  TInput,
  TOutput,
  TPartial = never,
  TDeps = Deps,
  TStep extends StepOptions = StepOptions,
>(definition: TStep & TaskConfig<TInput, TOutput, TPartial, TDeps>): TStep {
  return definition;
}

/**
 * Run steps in order through `runTask`, leaving out any whose `when` is false.
 *
 * @param ctx The CLI context.
 * @param steps The steps to run.
 */
export async function runSteps(ctx: Context, steps: Step[]): Promise<void> {
  for (const definition of steps) {
    if (definition.when && !definition.when(ctx)) continue;
    await runTask(ctx, definition, getRenderer(ctx, definition.renderer));
  }
}
