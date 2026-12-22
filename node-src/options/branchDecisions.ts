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

// Each run's decisions, keyed by its context. Kept here rather than on `Context`, which
// `chromatic/node` publishes, so only the build reads them, as patchBuildRestorePoint.ts keeps the
// restore point. The key is any object, so this module needn't import the context's type.
const decisionsByRun = new WeakMap<object, BranchDecisions>();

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
 * Keeps what gitInfo decided for this run, for `branchOption` to read. gitInfo is the only caller,
 * and stores `forceRebuild: true` in them when an onboarding project forces a rebuild.
 *
 * @param ctx The run's context.
 * @param decisions What `decideBranchOptions` returned for the run's branch.
 */
export function keepBranchDecisions(ctx: object, decisions: BranchDecisions) {
  decisionsByRun.set(ctx, decisions);
}

/**
 * Whether a branch-glob option is on for the branch this run builds, as gitInfo decided it.
 *
 * @param ctx The run's context.
 * @param key The option.
 *
 * @returns Whether the option is on for the run's branch.
 */
export function branchOption(ctx: object, key: keyof BranchDecisions): boolean {
  const decisions = decisionsByRun.get(ctx);
  if (!decisions) {
    throw new Error(
      `branchOption(ctx, '${key}') was read before gitInfo decided the branch options. Read it in a step that runs after gitInfo.`
    );
  }
  return decisions[key];
}

/**
 * The matcher `Context.git.matchesBranch` hands `chromatic/node` callers. Nothing in the CLI reads
 * it: steps call `branchOption`. It goes away with that field in 20.0.0.
 *
 * @param branch The branch the build runs on.
 *
 * @returns Whether a glob, or a boolean, is on for the branch.
 */
export function branchGlobMatcher(branch: string) {
  return (glob: boolean | string) => matchesBranch(branch, glob);
}
