import { discardChanges, RestorePoint, restoreWorkspace } from '../git';
import { installDependencies } from '../lib/installDependencies';
import { Deps } from '../types';
import { pending, success } from '../ui/tasks/restoreWorkspace';

export type RestoreWorkspaceDeps = Pick<Deps, 'log' | 'repository'>;

/**
 * Restore the workspace to its original branch after a patch build. Called directly (not through
 * the `runTask`/render pipeline) so it always runs during teardown, even if an upstream task set
 * `ctx.skip` to halt the rest of the pipeline.
 *
 * @param ctx The CLI context, or any subset of `Deps` that provides `log` and `repository`.
 * @param restorePoint Where the workspace was before the merge base checkout.
 */
export async function runRestoreWorkspace(ctx: RestoreWorkspaceDeps, restorePoint: RestorePoint) {
  ctx.log.info(pending().output);
  await restoreWorkspace(ctx.repository, restorePoint);
  await installDependencies();
  await discardChanges(ctx.repository, restorePoint); // drop lockfile changes
  ctx.log.info(success().title);
}
