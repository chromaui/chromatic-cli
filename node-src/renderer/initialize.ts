import { TaskFailure } from '@cli/setExitCode';

import { applyInitializeOutput, extractInitializeInput, initialize } from '../tasks/initialize';
import { Context } from '../types';
import { initial, pending, success } from '../ui/tasks/initialize';
import { fallbackFailureState, runTask } from './engine';
import { clackTaskLogRenderer } from './engine/clack/taskLogRenderer';
import { getRenderer } from './engine/getRenderer';

/**
 * Render the initialize task.
 *
 * @param ctx The CLI context.
 */
export async function renderInitialize(ctx: Context): Promise<void> {
  await runTask(
    ctx,
    {
      name: 'initialize',
      title: initial.title,
      transitions: {
        pending,
        success,
        // A user error logs its own message, so the failed step shows only its title.
        failure: (_context: Context, error: Error) =>
          error instanceof TaskFailure && error.userError
            ? { status: 'error', title: `${pending().title} failed` }
            : fallbackFailureState(pending().title, error),
      },
      extractInput: extractInitializeInput,
      run: initialize,
      applyOutput: applyInitializeOutput,
    },
    getRenderer(ctx, clackTaskLogRenderer)
  );
}
