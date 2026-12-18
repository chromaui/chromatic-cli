import { extractUploadShareInput, uploadShareProject } from '../tasks/uploadShare';
import { Context } from '../types';
import { initial, starting, success } from '../ui/tasks/uploadShare';
import { runTask } from './engine';
import { clackProgressBarRenderer } from './engine/clack/progressRenderer';
import { getRenderer } from './engine/getRenderer';

/**
 * Render the share upload task.
 *
 * @param ctx The CLI context.
 */
export async function renderUploadShare(ctx: Context): Promise<void> {
  await runTask(
    ctx,
    {
      name: 'share',
      title: initial(ctx).title,
      transitions: { pending: starting, success },
      extractInput: extractUploadShareInput,
      run: uploadShareProject,
    },
    getRenderer(ctx, clackProgressBarRenderer)
  );
}
