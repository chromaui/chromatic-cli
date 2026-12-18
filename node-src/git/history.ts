import type { Commit } from './facts';
import { getCommit as getCommitWithDeps } from './git';
import { gitDeps, Repository } from './repository';

/**
 * Read a commit's SHA, date and author.
 *
 * @param repository The repository to read.
 * @param revision The commit, or a branch from the environment. HEAD when unset.
 *
 * @returns The commit's details. Throws "Invalid revision" for a revision that starts with `-`.
 */
export function getCommit(repository: Repository, revision?: string): Promise<Commit> {
  return getCommitWithDeps(gitDeps(repository), revision);
}
