import { EOL } from 'os';

import { Repository, settingsOf } from './repository';
import type { Sha } from './revisions';
import { runGit, runGitEntries } from './runner';

const newline = /\r\n|\r|\n/; // Git may return \n even on Windows, so we can't use EOL

// Not exported, so code outside this file can't build a restore point from scratch, only pass on
// (or copy) one that `checkoutMergeBase` returned.
declare const recorded: unique symbol;

/**
 * Where HEAD pointed before `checkoutMergeBase` moved it: a branch, or a commit when HEAD was
 * detached, and the untracked lockfiles the workspace had then. Only `checkoutMergeBase` creates
 * one, so a restore always has a starting point to go back to.
 */
export type RestorePoint = ({ branch: string } | { commit: string }) & {
  readonly untrackedLockfiles: readonly string[];
  readonly [recorded]: true;
};

// The lockfiles a package manager's install writes when the project has none, anywhere in the
// repository, since a workspace package's install writes one at the workspace root. Not under
// `node_modules`, where installed packages can ship their own.
const lockfilePathspecs = [
  ...['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb'].map(
    (lockfile) => `:(top,glob)**/${lockfile}`
  ),
  ':(top,exclude,glob)**/node_modules/**',
];

/**
 * Whether the checkout has no changes and no untracked files.
 *
 * @param repository The repository to check.
 *
 * @returns True if `git status --porcelain` prints nothing.
 */
export async function isWorkspaceClean(repository: Repository): Promise<boolean> {
  const status = await runGit(settingsOf(repository), ['git', 'status', '--porcelain']);
  return status === '';
}

/**
 * Whether HEAD is the commit its upstream points to, after updating the remotes. Any git failure
 * on the way is logged as a warning and counts as up to date.
 *
 * @param repository The repository to check.
 *
 * @returns True unless HEAD and its upstream are different commits.
 */
export async function isUpToDate(repository: Repository): Promise<boolean> {
  const settings = settingsOf(repository);
  const { log } = settings;

  try {
    await runGit(settings, ['git', 'remote', 'update']);
  } catch (err) {
    log.warn(err);
    return true;
  }

  let localCommit;
  try {
    localCommit = await runGit(settings, ['git', 'rev-parse', 'HEAD']);
    if (!localCommit) throw new Error('Failed to retrieve last local commit hash');
  } catch (err) {
    log.warn(err);
    return true;
  }

  let remoteCommit;
  try {
    remoteCommit = await runGit(settings, ['git', 'rev-parse', '@{upstream}']);
    if (!remoteCommit) throw new Error('Failed to retrieve last remote commit hash');
  } catch (err) {
    log.warn(err);
    return true;
  }

  return localCommit === remoteCommit;
}

/**
 * The part of `git status` that says how the branch differs from its upstream, such as "Your
 * branch is behind 'origin/main' by 1 commit". It expects a clean workspace.
 *
 * @param repository The repository to check.
 *
 * @returns The message, without the branch line or what follows the first blank line.
 */
export async function getUpdateMessage(repository: Repository): Promise<string> {
  const status = await runGit(settingsOf(repository), ['git', 'status']);
  return status
    .split(/(\r\n|\r|\n){2}/)[0] // drop the 'nothing to commit' part
    .split(newline)
    .filter((line) => !line.startsWith('On branch')) // drop the 'On branch x' part
    .join(EOL)
    .trim();
}

/**
 * Record where HEAD points, so `restoreWorkspace` can return to it later. This doesn't read the
 * reflog, as `git checkout -` does, because the reflog can be disabled or empty.
 *
 * @param repository The repository to read.
 *
 * @returns The current branch, or the current commit when HEAD is detached.
 */
async function recordHead(
  repository: Repository
): Promise<{ branch: string } | { commit: string }> {
  const settings = settingsOf(repository);
  try {
    // Not `--short`: when a tag has the branch's name, it prints `heads/<branch>`, and checking
    // that out detaches HEAD instead of returning to the branch.
    const reference = await runGit(settings, ['git', 'symbolic-ref', '-q', 'HEAD']);
    return { branch: reference.replace(/^refs\/heads\//, '') };
  } catch (error) {
    // With -q, git exits 1 without a message only when HEAD is detached.
    if (error.exitCode !== 1) throw error;
  }
  return { commit: await runGit(settings, ['git', 'rev-parse', 'HEAD']) };
}

/**
 * Record where HEAD points and which lockfiles are untracked, then check out the merge base.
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
  // Recorded after the checkout, the restore point would be the merge base itself.
  const point = await recordHead(repository);
  // Ignored ones too: the merge base can lack the rule that ignores a lockfile the user has.
  const untrackedLockfiles: readonly string[] = await Array.fromAsync(
    runGitEntries(settingsOf(repository), [
      'git',
      'ls-files',
      '-z',
      '--others',
      '--full-name',
      '--',
      ...lockfilePathspecs,
    ])
  );
  await runGit(settingsOf(repository), ['git', 'checkout', target]);
  return { ...point, untrackedLockfiles } as RestorePoint;
}

/**
 * Discard changes, then check out the branch or commit HEAD pointed to before `checkoutMergeBase`.
 *
 * @param repository The repository to restore.
 * @param point What `checkoutMergeBase` returned.
 */
export async function restoreWorkspace(repository: Repository, point: RestorePoint) {
  const settings = settingsOf(repository);
  await discardChanges(repository, point); // we need a clean state before checkout
  // With `--`, git can't fall back to checking out a file named like the branch, which would exit 0
  // and leave HEAD on the merge base when the branch was deleted during the build.
  await ('branch' in point
    ? runGit(settings, ['git', 'checkout', point.branch, '--'])
    : runGit(settings, ['git', 'checkout', '--detach', point.commit]));
}

/**
 * Discard every change to tracked files with `git reset --hard`, and delete the untracked
 * lockfiles that weren't there when `checkoutMergeBase` ran, so the patch build's installs wrote
 * them. Other untracked files stay, and so do ignored ones, even a lockfile an install wrote.
 *
 * @param repository The repository to reset.
 * @param point What `checkoutMergeBase` returned.
 */
export async function discardChanges(repository: Repository, point: RestorePoint) {
  const settings = settingsOf(repository);
  await runGit(settings, ['git', 'reset', '--hard']);
  await runGit(settings, [
    'git',
    'clean',
    '-f',
    '-q',
    '--',
    ...lockfilePathspecs,
    ...point.untrackedLockfiles.map((lockfile) => `:(top,exclude,literal)${lockfile}`),
  ]);
}
