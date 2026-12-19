// Everything git can do for the CLI. This file only re-exports.
export { describeCheckout } from './facts';
export { getCommit } from './history';
export { GitTimeout, openRepository, type Repository } from './repository';
export {
  checkoutMergeBase,
  discardChanges,
  getUpdateMessage,
  isUpToDate,
  isWorkspaceClean,
  type RestorePoint,
  restoreWorkspace,
} from './worktree';
