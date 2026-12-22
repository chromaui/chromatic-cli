import matchesBranch from './matchesBranch';
import type { Options } from './types.generated';

/**
 * A branch decision is what an option that takes `true`, `false` or a branch glob means for the
 * branch a build runs on. Each field is `true` when the option is on for that branch:
 * `onlyChanged` when TurboSnap is on, after `noOnlyChanged`, and every other field when the option
 * of the same name is on.
 */
export type BranchDecisions = Readonly<{
  onlyChanged: boolean;
  skip: boolean;
  autoAcceptChanges: boolean;
  exitZeroOnChanges: boolean;
  exitOnceUploaded: boolean;
  forceRebuild: boolean;
  ignoreLastBuildOnBranch: boolean;
}>;

type BranchOptions = Partial<Pick<Options, keyof BranchDecisions | 'noOnlyChanged'>>;

/**
 * Decides every branch-glob option for one branch, so the steps that read these options read
 * booleans instead of matching globs themselves. This is the only place that matches a branch
 * against an option's glob: gitInfo calls it once it knows the branch, and `run()`'s `--skip` check
 * before auth and doctor call it with the branch they found.
 *
 * Text such as `"true"` is a glob here, as `KNOWN_QUIRKS.branchFlagsKeepText` describes, except for
 * `exitZeroOnChanges`, which has read `"true"` as true since 11.12.5.
 *
 * @param options The options. Pass `onlyChanged` as the build uses it, from `resolveOnlyChanged`,
 * because an unset `onlyChanged` turns TurboSnap on for some builds and is off here.
 * @param branch The branch the build runs on.
 *
 * @returns Whether each branch-glob option is on for the branch.
 */
export function decideBranchOptions(options: BranchOptions, branch: string): BranchDecisions {
  const matches = (glob: boolean | string | undefined) => matchesBranch(branch, glob ?? false);
  return {
    // Match noOnlyChanged and invert the result; negating the glob text misreads some globs.
    onlyChanged:
      matches(options.onlyChanged) && !(options.noOnlyChanged && matches(options.noOnlyChanged)),
    skip: matches(options.skip),
    autoAcceptChanges: matches(options.autoAcceptChanges),
    exitZeroOnChanges: options.exitZeroOnChanges === 'true' || matches(options.exitZeroOnChanges),
    exitOnceUploaded: matches(options.exitOnceUploaded),
    forceRebuild: matches(options.forceRebuild),
    ignoreLastBuildOnBranch: matches(options.ignoreLastBuildOnBranch),
  };
}

/**
 * The matcher `Context.git.matchesBranch` hands `chromatic/node` callers. Nothing in the CLI reads
 * it: steps read `ctx.branchDecisions`. It goes away with that field in 20.0.0.
 *
 * @param branch The branch the build runs on.
 *
 * @returns Whether a glob, or a boolean, is on for the branch.
 */
export function branchGlobMatcher(branch: string) {
  return (glob: boolean | string) => matchesBranch(branch, glob);
}
