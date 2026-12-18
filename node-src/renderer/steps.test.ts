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
    type Partial = { phase: 'skip'; reason: string } | { phase: 'rebuild'; count: number };
    step<{ count: number }, { doubled: number }, Partial>({
      ...counter,
      run: async (): Promise<TaskResult<{ doubled: number }, Partial>> => ({
        kind: 'partial',
        output: { phase: 'rebuild', count: 1 },
      }),
      // @ts-expect-error The engine can pass a `rebuild` result to this handler.
      applyPartial: (_ctx: Context, _partial: { phase: 'skip'; reason: string }) => undefined,
    });
  });
});
