import { describe, expectTypeOf, it } from 'vitest';

import { Context, TaskResult } from '../types';
import { clackTaskLogRenderer } from './engine/clack/taskLogRenderer';
import { runSteps, step } from './steps';

const pending = () => ({ status: 'pending', title: 'Counting' });
const counter = step({
  name: 'auth',
  title: 'Counting',
  renderer: clackTaskLogRenderer,
  transitions: { pending, success: pending },
  extractInput: () => ({ count: 1 }),
  run: async (
    _deps: { log: Context['log'] },
    input: { count: number }
  ): Promise<TaskResult<{ doubled: number }>> => ({
    kind: 'continue',
    output: { doubled: input.count * 2 },
  }),
  applyOutput: (_ctx: Context, _output: { doubled: number }) => undefined,
});

describe('step', () => {
  it("keeps the task's own hook types, so tests that call them are type-checked", () => {
    expectTypeOf(counter.run).parameter(1).toEqualTypeOf<{ count: number }>();
    expectTypeOf<Awaited<ReturnType<typeof counter.run>>>().toEqualTypeOf<
      TaskResult<{ doubled: number }>
    >();
    expectTypeOf(counter.applyOutput).parameter(1).toEqualTypeOf<{ doubled: number }>();
    // A step with no partial result still fits the list runSteps takes.
    expectTypeOf([counter]).toMatchTypeOf<Parameters<typeof runSteps>[1]>();
  });

  it('rejects a partial handler that accepts only some of the partial results', () => {
    interface Skip {
      phase: 'skip';
      reason: string;
    }
    type Partial = Skip | { phase: 'rebuild'; count: number };
    type Handler = Parameters<
      typeof step<{ count: number }, { doubled: number }, Partial>
    >[0]['applyPartial'];

    // The engine can pass a `rebuild` result to this handler.
    expectTypeOf<(ctx: Context, partial: Skip) => undefined>().not.toExtend<Handler>();
    expectTypeOf<(ctx: Context, partial: Partial) => undefined>().toExtend<Handler>();
  });
});
