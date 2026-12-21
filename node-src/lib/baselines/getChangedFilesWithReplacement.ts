import { getChangedFilesSince, type Repository, Sha } from '../../git';
import { Deps } from '../../types';
import { AncestorMissingError, BaselineDirtyError } from '../turbosnap/v1/errors';
import { findAncestorBuildWithCommit } from './findAncestorBuildWithCommit';

export interface BuildWithCommitInfo {
  id: string;
  number: number;
  commit: string;
  uncommittedHash: string;
  isLocalBuild: boolean;
}

/**
 * The files changed since a build's commit.
 *
 * @param repository The repository to read.
 * @param commit The build's commit, as the index gave it.
 *
 * @returns The changed files. Throws `AncestorMissingError` when the commit isn't a SHA or git
 * reports it as a bad object, as for a full SHA the repository doesn't have.
 */
function getChangedFilesSinceBuild(repository: Repository, commit: string) {
  const sha = Sha.parse(commit);
  if (!sha) {
    throw new AncestorMissingError(commit);
  }
  return getChangedFilesSince(repository, sha);
}

/**
 * Find the set of files that have changed (according to git) between the historical build's commit
 * and the current commit.
 *
 * If the historical build's commit doesn't exist (for instance if it has been rebased and force-
 * pushed away) or the historical build had uncommitted changes, find the nearest ancestor build
 * that *does* have a valid commit, and return the differences along with the two builds (for
 * tracking purposes).
 *
 * @param deps Dependencies (log, client, repository).
 * @param build The build details for gathering changed files.
 *
 * @returns A list of changed files for the build, adding a replacement build if necessary.
 */
export async function getChangedFilesWithReplacement(
  deps: Pick<Deps, 'log' | 'client' | 'repository'>,
  build: BuildWithCommitInfo
): Promise<{ changedFiles: string[]; replacementBuild?: BuildWithCommitInfo }> {
  try {
    if (build.isLocalBuild && build.uncommittedHash) {
      throw new BaselineDirtyError(build.commit);
    }

    const changedFiles = (await getChangedFilesSinceBuild(deps.repository, build.commit)) || [];
    return { changedFiles };
  } catch (err) {
    deps.log.debug(
      `Got error fetching commit for #${build.number}(${build.commit}): ${err.message}`
    );

    if (err instanceof AncestorMissingError || err instanceof BaselineDirtyError) {
      const replacementBuild = await findAncestorBuildWithCommit(deps, build.number);

      if (replacementBuild) {
        deps.log.debug(
          `Found replacement build for #${build.number}(${build.commit}): #${replacementBuild.number}(${replacementBuild.commit})`
        );
        const changedFiles =
          (await getChangedFilesSinceBuild(deps.repository, replacementBuild.commit)) || [];
        return { changedFiles, replacementBuild };
      }
      deps.log.debug(`Couldn't find replacement for #${build.number}(${build.commit})`);
    }

    throw err;
  }
}
