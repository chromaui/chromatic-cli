import { describe, expect, it, vi } from 'vitest';

import { Context } from '../types';
import { createTask } from './tasks';

const baseContext = (): Context =>
  ({
    options: {},
    runtime: {},
    log: { debug: vi.fn() },
  }) as any;

describe('createTask', () => {
  it('finishes each step before starting the next', async () => {
    const ctx = baseContext();
    const order: string[] = [];

    const listrTask = createTask({
      name: 'report',
      title: 'Test',
      steps: [
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
          order.push('step1');
        },
        () => {
          order.push('step2');
        },
      ],
    });

    await (listrTask.task as any)(ctx, {});

    expect(order).toEqual(['step1', 'step2']);
  });
});
