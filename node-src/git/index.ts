// Everything git can do for the CLI. This file only re-exports.
export {
  assertRepository,
  getBranch,
  getRepositoryRoot,
  getSlug,
  getUncommittedHash,
  getUserEmail,
  getVersion,
  hasPreviousCommit,
} from './checkout';
export { DEFAULT_GIT_TIMEOUT_SECONDS, MINIMUM_GIT_TIMEOUT_SECONDS } from './constants';
export {
  BaselineCheckoutFailedError,
  copyFileAt,
  findFilesFromRepositoryRoot,
  isIgnored,
  isTracked,
  listFilesChangedByCommit,
  listTrackedFiles,
  listUnignoredFiles,
  pathExistsAt,
  readFileAt,
} from './files';
export { GitError } from './gitError';
export {
  AncestorMissingError,
  commitExists,
  commitsExist,
  findMergeBase,
  getChangedFilesSince,
  getCommit,
  getVisitedCommitDetails,
  GitCommandError,
  listCommits,
} from './history';
export {
  getCloneDepth,
  getCloneFilter,
  getCommittedFileCount,
  getNumberOfCommitters,
  getRepositoryCreationDate,
  getShallowBoundaryCommits,
  getStorybookCreationDate,
} from './metadata';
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
