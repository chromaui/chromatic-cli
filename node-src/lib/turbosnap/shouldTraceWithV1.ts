import { Context } from '../../types';

/**
 * Whether TurboSnap v1 tracing is enabled: TurboSnap is on for this build, asked for with
 * `--only-changed` or on by default, and available for this project.
 */
export function isTurboSnapV1Enabled(ctx: Pick<Context, 'turboSnap'>) {
  return !!ctx.turboSnap && !ctx.turboSnap.unavailable;
}

/**
 * Whether TurboSnap v1 is enabled and a changed-file list is available for tracing.
 * An empty list permits tracing; an undefined list skips it, as on rebuilds and first builds.
 * Hash collection may still run when this returns false.
 */
export function shouldTraceWithV1(ctx: Pick<Context, 'turboSnap' | 'git'>) {
  return isTurboSnapV1Enabled(ctx) && !!ctx.git.changedFiles;
}
