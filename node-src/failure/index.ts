// How a run fails: its exit code, who caused it, whether Sentry gets it, and what settles it. A
// throw site names its code and its fault with `userFailure`, `environmentFailure` or `ourFailure`;
// settle.ts is the only writer of a run's exit code and reports through `reportToSentry`. Code
// outside this folder imports only this file.
export { shouldReport } from './decide';
export {
  ArgumentError,
  environmentFailure,
  faultOf,
  markEnvironmentFault,
  ourFailure,
  userFailure,
} from './failures';
export {
  type BuildOutcome,
  endRunWithoutPackageJson,
  presentBuildFailure,
  recordBuildOutcome,
  reportToSentry,
  settleActionFailure,
  settleBuildFailure,
  settleCliFailure,
  settleOptionsFailure,
  settleTaskFailure,
} from './settle';
