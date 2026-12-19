// Everything git can do for the CLI. This file only re-exports.
export { getRepositoryRoot } from './checkoutFacts';
export { DEFAULT_GIT_TIMEOUT_SECONDS, MINIMUM_GIT_TIMEOUT_SECONDS } from './constants';
export { describeCheckout } from './facts';
export {
  copyFileAt,
  findFilesFromRepositoryRoot,
  listTrackedFiles,
  pathExistsAt,
  readFileAt,
} from './files';
export {
  commitExists,
  commitsExist,
  findMergeBase,
  getChangedFilesSince,
  getCommit,
  getVisitedCommitDetails,
  listCommits,
} from './history';
export { GitTimeout, openRepository, type Repository } from './repository';
export { MissingReferenceError, Reference, Sha } from './revisions';
export { getUntrackedPaths, NoTrackedFilesError, type UntrackedPaths } from './untrackedPaths';
export {
  checkoutMergeBase,
  discardChanges,
  getUpdateMessage,
  isUpToDate,
  isWorkspaceClean,
  type RestorePoint,
  restoreWorkspace,
} from './worktree';
