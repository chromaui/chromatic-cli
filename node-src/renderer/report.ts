import { applyReportOutput, extractReportInput, runReport } from '../tasks/report';
import { Context } from '../types';
import { initial, pending, success } from '../ui/tasks/report';
import { runTask } from './engine';
import { clackTaskLogRenderer } from './engine/clack/taskLogRenderer';
import { getRenderer } from './engine/getRenderer';

/**
 * Render the JUnit report task.
 *
 * @param ctx The CLI context.
 */
export async function renderReport(ctx: Context): Promise<void> {
  await runTask(
    ctx,
    {
      name: 'report',
      title: initial.title,
      transitions: { pending, success },
      extractInput: extractReportInput,
      run: runReport,
      applyOutput: applyReportOutput,
    },
    getRenderer(ctx, clackTaskLogRenderer)
  );
}
