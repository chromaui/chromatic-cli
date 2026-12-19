import { execGitCommand } from './execGit';
import type { Commit } from './facts';
import {
  commitExists as commitExistsWithDeps,
  commitsExist as commitsExistWithDeps,
  findMergeBase as findMergeBaseWithDeps,
  getChangedFiles,
  getCommit as getCommitWithDeps,
  getVisitedCommitDetails as getVisitedCommitDetailsWithDeps,
} from './git';
import { gitDeps, Repository } from './repository';
import type { Reference, Revision, Sha } from './revisions';

/**
 * Read a commit's SHA, date and author.
 *
 * @param repository The repository to read.
 * @param revision The commit, or a branch from the environment. HEAD when unset.
 *
 * @returns The commit's details. Rejects with "Invalid revision" for a revision that starts with
 * `-`, so a caller's `.catch` handles it like any other failure.
 */
export function getCommit(repository: Repository, revision?: string): Promise<Commit> {
  return getCommitWithDeps(gitDeps(repository), revision);
}

/**
 * Whether a commit is in the repository, with one `git cat-file -e`.
 *
 * @param repository The repository to look in.
 * @param commit The commit.
 *
 * @returns True if the commit exists. Any git failure counts as missing.
 */
export function commitExists(repository: Repository, commit: Sha): Promise<boolean> {
  return commitExistsWithDeps(gitDeps(repository), commit);
}

/**
 * Which of several commits are in the repository, with one `git cat-file --batch-check` that reads
 * them from stdin. Falls back to one `commitExists` per commit if that call fails.
 *
 * @param repository The repository to look in.
 * @param commits The commits.
 *
 * @returns The commits that exist, as given.
 */
export async function commitsExist(
  repository: Repository,
  commits: readonly Sha[]
): Promise<Set<Sha>> {
  return (await commitsExistWithDeps(gitDeps(repository), commits)) as Set<Sha>;
}

/**
 * The files changed between a commit and the working tree, including uncommitted changes to tracked
 * files, as paths from the repository root.
 *
 * @param repository The repository to read.
 * @param commit The commit to compare with.
 *
 * @returns The changed files. Throws `AncestorMissingError` when git reports a bad object, as for a
 * full SHA the repository doesn't have, and `GitCommandError` for any other failure, including an
 * abbreviated SHA git can't resolve.
 */
export function getChangedFilesSince(repository: Repository, commit: Sha): Promise<string[]> {
  return getChangedFiles(gitDeps(repository), commit);
}

/**
 * Find the merge base of two refs with `git merge-base --all`. When there are several, prefer the
 * one `git name-rev` places on the base branch.
 *
 * @param repository The repository to search.
 * @param head The head branch.
 * @param base The base branch.
 *
 * @returns The merge base, or undefined when the refs share no history. Throws
 * `MissingReferenceError` when git can't find either ref.
 */
export async function findMergeBase(
  repository: Repository,
  head: Reference,
  base: Reference
): Promise<Sha | undefined> {
  // `git merge-base` prints only full SHAs.
  return (await findMergeBaseWithDeps(gitDeps(repository), head, base)) as Sha | undefined;
}

// `git rev-list` prints one full SHA-1 or SHA-256 per line. Keep only those, so nothing else that
// reaches its output, such as a warning, is ever sent to the index as a commit.
const FULL_SHA = /^(?:[\da-f]{40}|[\da-f]{64})$/;

/**
 * List commits with `git rev-list`, newest first: those reachable from `from` and not from
 * `exclude`. The revisions go on the command line.
 *
 * @param repository The repository to read.
 * @param query Which commits to list.
 * @param query.from Revisions whose history to list.
 * @param query.exclude Revisions whose history to leave out.
 * @param query.since Leave out commits older than this, in seconds since the epoch. Ignored when 0.
 * @param query.max List at most this many commits.
 *
 * @returns The commits, as full SHAs.
 */
export async function listCommits(
  repository: Repository,
  {
    from,
    exclude,
    since,
    max,
  }: { from: Revision[]; exclude: Revision[]; since?: number; max?: number }
): Promise<Sha[]> {
  const output = await execGitCommand(gitDeps(repository), [
    'git',
    'rev-list',
    ...from,
    ...(since ? ['--since', String(since)] : []),
    ...(max === undefined ? [] : ['-n', String(max)]),
    '--not',
    ...exclude,
  ]);
  return output.split(/\r?\n/).filter((line): line is Sha => FULL_SHA.test(line));
}

/**
 * Read each commit's parents, and whether its subject looks like a squash merge, with one
 * `git log --no-walk=unsorted --stdin`. Only for diagnostics, so it never fails.
 *
 * @param repository The repository to read.
 * @param commits The commits.
 *
 * @returns One entry per commit git found, or none if git fails.
 */
export function getVisitedCommitDetails(repository: Repository, commits: readonly Sha[]) {
  return getVisitedCommitDetailsWithDeps(gitDeps(repository), commits);
}
