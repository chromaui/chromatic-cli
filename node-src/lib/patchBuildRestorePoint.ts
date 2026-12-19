import type { RestorePoint } from '../git';
import type { Context } from '../types';

// Where each run's workspace returns to. Kept here rather than on `Context`, which `chromatic/node`
// publishes, so only the build can read it.
const restorePoints = new WeakMap<Context, RestorePoint>();

/**
 * Remember where `--patch-build` returns the workspace to after the build.
 *
 * @param ctx The CLI context.
 * @param point The point `checkoutMergeBase` recorded.
 */
export function setPatchBuildRestorePoint(ctx: Context, point: RestorePoint) {
  restorePoints.set(ctx, point);
}

/**
 * Where `--patch-build` returns the workspace to after the build.
 *
 * @param ctx The CLI context.
 *
 * @returns The point `checkoutMergeBase` recorded, or undefined when this run checked nothing out.
 */
export function getPatchBuildRestorePoint(ctx: Context) {
  return restorePoints.get(ctx);
}
