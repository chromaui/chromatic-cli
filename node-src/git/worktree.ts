import { forgetFacts } from './facts';
import {
  checkout,
  discardChanges as discardChangesWithDeps,
  getRestorePoint,
  getUpdateMessage as getUpdateMessageWithDeps,
  isClean,
  isUpToDate as isUpToDateWithDeps,
  restoreCheckout,
  RestorePoint as RecordedHead,
} from './git';
import { gitDeps, Repository } from './repository';
import type { Sha } from './revisions';

// Not exported, so code outside this file can't build a restore point from scratch, only pass on
// (or copy) one that `checkoutMergeBase` returned.
declare const recorded: unique symbol;

/**
 * Where HEAD pointed before `checkoutMergeBase` moved it: a branch, or a commit when HEAD was
 * detached. Only `checkoutMergeBase` creates one, so a restore always has a starting point to go
 * back to.
 */
export type RestorePoint = RecordedHead & { readonly [recorded]: true };

/**
 * Whether the checkout has no changes and no untracked files.
 *
 * @param repository The repository to check.
 *
 * @returns True if `git status --porcelain` prints nothing.
 */
export function isWorkspaceClean(repository: Repository): Promise<boolean> {
  return isClean(gitDeps(repository));
}

/**
 * Whether HEAD is the commit its upstream points to, after updating the remotes. Any git failure
 * on the way is logged as a warning and counts as up to date.
 *
 * @param repository The repository to check.
 *
 * @returns True unless HEAD and its upstream are different commits.
 */
export function isUpToDate(repository: Repository): Promise<boolean> {
  return isUpToDateWithDeps(gitDeps(repository));
}

/**
 * The part of `git status` that says how the branch differs from its upstream, such as "Your
 * branch is behind 'origin/main' by 1 commit".
 *
 * @param repository The repository to check.
 *
 * @returns The message, without the branch line or what follows the first blank line.
 */
export function getUpdateMessage(repository: Repository): Promise<string> {
  return getUpdateMessageWithDeps(gitDeps(repository));
}

/**
 * Record where HEAD points, then check out the merge base.
 *
 * @param repository The repository to check out in.
 * @param target The merge base commit.
 *
 * @returns Where HEAD pointed before, for `restoreWorkspace`.
 */
export async function checkoutMergeBase(
  repository: Repository,
  target: Sha
): Promise<RestorePoint> {
  const deps = gitDeps(repository);
  // Recorded after the checkout, the restore point would be the merge base itself.
  const point = await getRestorePoint(deps);
  await checkout(deps, target);
  forgetFacts(repository);
  return point as RestorePoint;
}

/**
 * Discard changes, then check out the branch or commit HEAD pointed to before `checkoutMergeBase`.
 *
 * @param repository The repository to restore.
 * @param point What `checkoutMergeBase` returned.
 */
export async function restoreWorkspace(repository: Repository, point: RestorePoint) {
  const deps = gitDeps(repository);
  await discardChangesWithDeps(deps); // we need a clean state before checkout
  await restoreCheckout(deps, point);
  forgetFacts(repository);
}

/**
 * Discard every change to tracked files with `git reset --hard`.
 *
 * @param repository The repository to reset.
 */
export async function discardChanges(repository: Repository) {
  await discardChangesWithDeps(gitDeps(repository));
}
