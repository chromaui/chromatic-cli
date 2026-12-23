// How a run fails: its exit code, who caused it, and what settles it. A throw site names its code
// and its fault with `userFailure`, `environmentFailure` or `ourFailure`; settle.ts is the only
// writer of a run's exit code. Code outside this folder imports only this file.
export { exitCodes } from './exitCodes';
export {
  environmentFailure,
  faultOf,
  isNotOurBug,
  markNotOurBug,
  ourFailure,
  userFailure,
} from './failures';
export {
  type BuildOutcome,
  endRunWithoutPackageJson,
  presentBuildFailure,
  recordBuildOutcome,
  settleBuildFailure,
  settleOptionsFailure,
  settleTaskFailure,
} from './settle';
