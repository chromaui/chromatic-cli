// Everything git can do for the CLI. This file only re-exports.
export { describeCheckout } from './facts';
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
export { Reference, Sha } from './revisions';
export {
  checkoutMergeBase,
  discardChanges,
  getUpdateMessage,
  isUpToDate,
  isWorkspaceClean,
  type RestorePoint,
  restoreWorkspace,
} from './worktree';
