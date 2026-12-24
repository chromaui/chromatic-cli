import pLimit from 'p-limit';

import { BaselineBuild, Deps, Git, TurboSnap } from '../../types';
import replacedBuild from '../../ui/messages/info/replacedBuild';
import externalsChanged from '../../ui/messages/warnings/externalsChanged';
import invalidChangedFiles from '../../ui/messages/warnings/invalidChangedFiles';
import isRebuild from '../../ui/messages/warnings/isRebuild';
import turboSnapOffByDefault from '../../ui/messages/warnings/turboSnapOffByDefault';
import { testType } from '../../ui/tasks/utilities';
import { getBaselineBuilds } from '../baselines/getBaselineBuilds';
import { getChangedFilesWithReplacement } from '../baselines/getChangedFilesWithReplacement';
import { isPackageMetadataFile, matchesFile } from '../utilities';
import { classifyInvalidChangedFilesDetail } from './v1/classifyBailDetail';

// Each baseline diff is a git process that can hold hundreds of MB in a large repository. Two at
// once gave most of the speedup of running them all in parallel, at a fraction of the memory.
const BASELINE_DIFF_CONCURRENCY = 2;

type BaselineDiffDeps = Pick<Deps, 'log' | 'client' | 'repository'>;

type BaselineDiff = { build: BaselineBuild } & Awaited<
  ReturnType<typeof getChangedFilesWithReplacement>
>;

/** What gitInfo knows when it asks for the files changed since the build's baselines. */
interface ChangedFilesInput {
  git: Git;
  parentCommits: string[];
  rebuildForBuildId?: string;
  turboSnapByDefault: boolean;
  interactive: boolean;
  externals?: string[];
  untraced?: string[];
}

/**
 * The changed package manifests and lock files of each baseline, at the commit its diff started
 * from, leaving out untraced files.
 */
function findPackageMetadataChanges(diffs: BaselineDiff[], untraced: string[]) {
  return diffs.flatMap(({ build, changedFiles, replacementBuild }) => {
    const metadataFiles = changedFiles
      .filter((f) => !untraced.some((glob) => matchesFile(glob, f)))
      .filter((f) => isPackageMetadataFile(f));

    return metadataFiles.length > 0
      ? [{ changedFiles: metadataFiles, commit: replacementBuild?.commit ?? build.commit }]
      : [];
  });
}

/**
 * Diff each baseline build against the checkout, falling back to an earlier "replacement" build
 * when the baseline commit no longer exists or the baseline had uncommitted changes, and record the
 * union of changed files, the changed package files and the replacements on `git`.
 */
async function diffBaselines(
  deps: BaselineDiffDeps,
  input: Pick<ChangedFilesInput, 'git' | 'interactive' | 'untraced'>,
  baselineBuilds: BaselineBuild[]
) {
  const { log, client, repository } = deps;
  const { git } = input;
  const limitDiffs = pLimit(BASELINE_DIFF_CONCURRENCY);
  const diffs: BaselineDiff[] = await Promise.all(
    baselineBuilds.map((build) =>
      limitDiffs(async () => {
        const changedFilesWithReplacement = await getChangedFilesWithReplacement(
          { log, client, repository },
          build
        );
        return { build, ...changedFilesWithReplacement };
      })
    )
  );

  // Take the distinct union of changed files across all baselines.
  git.changedFiles = [...new Set(diffs.flatMap(({ changedFiles }) => changedFiles))];
  git.packageMetadataChanges = findPackageMetadataChanges(diffs, input.untraced ?? []);
  // Track replacement build info to pass along when we create the new build later on.
  git.replacementBuildIds = diffs.flatMap(({ build, replacementBuild }): [string, string][] => {
    if (!replacementBuild) return [];
    log.info('');
    log.info(replacedBuild({ replacedBuild: build, replacementBuild }));
    return [[build.id, replacementBuild.id]];
  });

  if (!input.interactive) {
    const list =
      git.changedFiles.length > 0 ? `:\n${git.changedFiles.map((f) => `  ${f}`).join('\n')}` : '';
    log.info(`Found ${git.changedFiles.length} changed files${list}`);
  }
}

/** Bail TurboSnap on the first `--externals` glob that matches a changed file. */
function bailOnChangedExternals(
  deps: Pick<Deps, 'log'>,
  git: Git,
  turboSnap: TurboSnap,
  externals: string[]
) {
  const changedFiles = git.changedFiles ?? [];
  for (const glob of externals) {
    const matches = changedFiles.filter((filepath) => matchesFile(glob, filepath));
    if (matches.length > 0) {
      turboSnap.bailReason = { changedExternalFiles: matches };
      deps.log.warn(externalsChanged(matches));
      git.changedFiles = undefined;
      git.replacementBuildIds = undefined;
      return;
    }
  }
}

/**
 * Find the files changed since the build's baseline builds, which TurboSnap traces to the affected
 * story files later, and record them, with the baselines' commits, on `input.git`.
 *
 * @param deps The logger, GraphQL client, checkout and options the lookups need.
 * @param input The git info so far, the build's parent commits and the build it reruns, if any.
 *
 * @returns The build's TurboSnap state, with a bail reason when it can't use the changed files,
 * and the most recent baseline build, which stands in for the build until verify replaces it.
 * TurboSnap is undefined when the baseline lookup fails for TurboSnap that is on only by default.
 */
export async function findChangedFilesSinceBaselines(
  deps: BaselineDiffDeps & Pick<Deps, 'options'>,
  input: ChangedFilesInput
): Promise<{ turboSnap?: TurboSnap; build?: BaselineBuild }> {
  const { log, client, options } = deps;
  const { git, parentCommits } = input;
  const turboSnap: TurboSnap = { ...(input.turboSnapByDefault && { byDefault: true }) };

  if (parentCommits.length === 0) {
    turboSnap.bailReason = { noAncestorBuild: true };
    // Log warning after checking for isOnboarding
    return { turboSnap };
  }

  if (input.rebuildForBuildId) {
    turboSnap.bailReason = { rebuild: true };
    log.warn(isRebuild());
    return { turboSnap };
  }

  let baselineBuilds: BaselineBuild[];
  try {
    baselineBuilds = await getBaselineBuilds(
      { options, client },
      { branch: git.branch, parentCommits, git }
    );
  } catch (err) {
    // A build that didn't ask for TurboSnap captures everything instead of failing.
    if (!turboSnap.byDefault) throw err;
    log.warn(turboSnapOffByDefault({ reason: err.message, testType: testType(deps) }));
    return {};
  }
  git.baselineCommits = baselineBuilds.map((build) => build.commit);
  log.debug(`Found baselineCommits: ${git.baselineCommits.join(', ')}`);

  // Use the most recent baseline to determine final CLI output if we end up skipping the build.
  // Note this will get overwritten if we end up not skipping the build. Sorting in place also makes
  // the diffs below run newest baseline first.
  const build = baselineBuilds.sort((a, b) => b.committedAt - a.committedAt)[0];

  try {
    await diffBaselines(deps, input, baselineBuilds);
  } catch (err) {
    const { bailSubreason } = classifyInvalidChangedFilesDetail(err);
    turboSnap.bailReason = { invalidChangedFiles: true, bailSubreason };
    git.changedFiles = undefined;
    git.replacementBuildIds = undefined;
    log.warn(invalidChangedFiles());
    log.debug(err);
  }

  if (input.externals) bailOnChangedExternals(deps, git, turboSnap, input.externals);
  return { turboSnap, build };
}
