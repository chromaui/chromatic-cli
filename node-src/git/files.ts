import pLimit, { type LimitFunction } from 'p-limit';

import { execGitCommand } from './execGit';
import {
  checkoutFile,
  findFilesFromRepositoryRoot as findFilesWithDeps,
  trackedFiles,
} from './git';
import { gitDeps, Repository } from './repository';
import type { Revision } from './revisions';
import { pathExistsAtReference } from './treeAtReference';

/**
 * Stream the paths in the git index, relative to the repository root. A monorepo's index can run
 * to millions of entries, so nothing holds the whole listing, and breaking out of the loop stops
 * git.
 *
 * @param repository The repository to list.
 * @param root The repository root, from `getRepositoryRoot`. Git runs there, because it lists only
 * the subtree of the directory it runs in.
 * @param globs Patterns that may narrow the listing to their literal prefixes. The caller still
 * matches each path against them.
 *
 * @returns Candidate paths in the index, including files missing from disk and submodule roots.
 */
export function listTrackedFiles(
  repository: Repository,
  root: string,
  globs?: string[]
): AsyncIterable<string> {
  return trackedFiles(gitDeps(repository), root, globs);
}

/**
 * Find the files in the index that match patterns, from the repository root, with one
 * `git ls-files`, whichever directory the CLI runs in.
 *
 * @param repository The repository to search.
 * @param root The repository root, from `getRepositoryRoot`.
 * @param patterns Patterns relative to the root, such as `package.json` or `**\/package.json`.
 *
 * @returns The matching paths, relative to the root, in index order.
 */
export function findFilesFromRepositoryRoot(
  repository: Repository,
  root: string,
  ...patterns: string[]
): Promise<string[]> {
  return findFilesWithDeps(gitDeps(repository), root, ...patterns);
}

// Each `git show` is its own process, and a lockfile can be tens of MB, so starting one per file per
// baseline at once can exhaust memory and push reads past the git timeout. Each repository gets its
// own lane, so two builds in one process, each with its own repository, don't wait on each other.
const showLanes = new WeakMap<Repository, LimitFunction>();

/**
 * Read a file as a revision has it, with `git show`, at most two at once per repository. Only the
 * command goes to the debug log, not the file.
 *
 * @param repository The repository to read.
 * @param revision The commit or ref.
 * @param path The file's path from the repository root.
 *
 * @returns The file's contents.
 */
export function readFileAt(repository: Repository, revision: Revision, path: string) {
  let limitShows = showLanes.get(repository);
  if (!limitShows) {
    limitShows = pLimit(2);
    showLanes.set(repository, limitShows);
  }
  return limitShows(() =>
    execGitCommand(gitDeps(repository), ['git', 'show', `${revision}:${path}`], {
      logResult: false,
    })
  );
}

/**
 * Write a file as a revision has it to the same path under a directory, so files copied together
 * keep the repository's layout. A committed symlink is followed to the file it links to.
 *
 * @param repository The repository to read.
 * @param revision The commit, usually a baseline's, as the index sent it.
 * @param path The file's path from the repository root.
 * @param directory The directory to write it under.
 *
 * @returns Once the file is written. Rejects with `BaselineCheckoutFailedError` when git fails,
 * including for a revision that starts with `-`, and sets its `fileMissing` when the revision
 * doesn't have the path. A failure to create the file's directory rejects with that error as is.
 */
export function copyFileAt(
  repository: Repository,
  revision: string,
  path: string,
  directory: string
): Promise<void> {
  return checkoutFile(gitDeps(repository), revision, path, directory);
}

/**
 * Whether a revision's tree has a path, such as a directory, with `git ls-tree`.
 *
 * @param repository The repository to read.
 * @param revision The commit or ref.
 * @param path The path from the repository root.
 *
 * @returns True if the tree has the path. Rejects when git can't find the revision.
 */
export function pathExistsAt(
  repository: Repository,
  revision: Revision,
  path: string
): Promise<boolean> {
  return pathExistsAtReference(gitDeps(repository), revision, path);
}
