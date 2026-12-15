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
  it('runs its steps', async () => {
    const ctx = baseContext();
    const step1 = vi.fn();
    const step2 = vi.fn();

    const listrTask = createTask({
      name: 'auth',
      title: 'Test',
      steps: [step1, step2],
    });

    await (listrTask.task as any)(ctx, {});

    expect(step1).toHaveBeenCalled();
    expect(step2).toHaveBeenCalled();
  });
});
