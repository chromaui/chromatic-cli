/* eslint max-lines: ["error", 575] */

import pLimit from 'p-limit';

import { faultOf, recordBuildOutcome, userFailure } from '../failure';
import {
  assertRepository,
  getCloneDepth,
  getCloneFilter,
  getCommittedFileCount,
  getNumberOfCommitters,
  getRepositoryCreationDate,
  getRepositoryRoot,
  getShallowBoundaryCommits,
  getSlug,
  getStorybookCreationDate,
  getUncommittedHash,
  getUserEmail,
  getVersion,
} from '../git';
import { getBaselineBuilds } from '../lib/baselines/getBaselineBuilds';
import { getChangedFilesWithReplacement } from '../lib/baselines/getChangedFilesWithReplacement';
import { getParentCommits } from '../lib/baselines/getParentCommits';
import getCommitAndBranch from '../lib/getCommitAndBranch';
import { getHasRouter } from '../lib/getHasRouter';
import { resolveOnlyChanged } from '../lib/turbosnap/onlyChanged';
import { classifyInvalidChangedFilesDetail } from '../lib/turbosnap/v1/classifyBailDetail';
import { isPackageMetadataFile, matchesFile } from '../lib/utilities';
import {
  type BranchDecisions,
  branchGlobMatcher,
  decideBranchOptions,
  keepBranchDecisions,
} from '../options';
import { clackTaskLogRenderer } from '../renderer/engine/clack/taskLogRenderer';
import { step } from '../renderer/steps';
import {
  BaselineBuild,
  Context,
  Deps,
  Git,
  ProjectMetadata,
  TaskResult,
  TurboSnap,
} from '../types';
import gitUserEmailNotFound from '../ui/messages/errors/gitUserEmailNotFound';
import forceRebuildHint from '../ui/messages/info/forceRebuildHint';
import replacedBuild from '../ui/messages/info/replacedBuild';
import externalsChanged from '../ui/messages/warnings/externalsChanged';
import invalidChangedFiles from '../ui/messages/warnings/invalidChangedFiles';
import isRebuild from '../ui/messages/warnings/isRebuild';
import turboSnapOffByDefault from '../ui/messages/warnings/turboSnapOffByDefault';
import undefinedBranchOwner from '../ui/messages/warnings/undefinedBranchOwner';
import {
  initial,
  pending,
  skipFailed,
  skippedForCommit,
  skippedRebuild,
  skippingBuild,
  success,
} from '../ui/tasks/gitInfo';
import { testType } from '../ui/tasks/utilities';

/** @internal Exported for its unit tests, which build this deps for the task's hooks. */
export type GitInfoDeps = Pick<
  Deps,
  'log' | 'client' | 'repository' | 'options' | 'runtime' | 'packageJson' | 'report'
>;

/** @internal Exported for its unit tests, which build this input for the task's hooks. */
export interface GitInfoInput {
  branchName?: string;
  ownerName?: string;
  repositorySlug?: string;
  patchBaseRef?: string;
  fromCI: boolean;
  interactive: boolean;
  isLocalBuild: boolean;
  // The onlyChanged the build uses: the user's, or whether TurboSnap is on by default.
  onlyChanged: boolean | string;
  // Whether onlyChanged is on only because the user left it unset.
  turboSnapByDefault: boolean;
  externals?: string[];
  untraced?: string[];
}

type LastBuild = NonNullable<Context['rebuildForBuild']>;

/** @internal Exported for its unit tests, which build this output for the task's hooks. */
export interface GitInfoOutput {
  git: Git;
  projectMetadata: ProjectMetadata;
  branchDecisions: BranchDecisions;
  isOnboarding: boolean;
  turboSnap?: TurboSnap;
  build?: BaselineBuild;
  setForceRebuild: boolean;
  rebuildForBuildId?: string;
}

type GitInfoPartial =
  | {
      phase: 'skip-commit';
      git: Git;
      projectMetadata: ProjectMetadata;
      branchDecisions: BranchDecisions;
    }
  | {
      phase: 'rebuild-noop';
      git: Git;
      projectMetadata: ProjectMetadata;
      branchDecisions: BranchDecisions;
      isOnboarding: boolean;
      rebuildForBuildId: string;
      rebuildForBuild: LastBuild;
      storybookUrl: string;
      setForceRebuild: boolean;
    };

const UNDEFINED_BRANCH_PREFIX_REGEXP = /^undefined:/;

// Each baseline diff is a git process that can hold hundreds of MB in a large repository. Two at
// once gave most of the speedup of running them all in parallel, at a fraction of the memory.
const BASELINE_DIFF_CONCURRENCY = 2;

const SkipBuildMutation = `
  mutation SkipBuildMutation($commit: String!, $branch: String, $slug: String) {
    skipBuild(commit: $commit, branch: $branch, slug: $slug)
  }
`;

const LastBuildQuery = `
  query LastBuildQuery($commit: String!, $branch: String!) {
    app {
      isOnboarding
      lastBuild(ref: $commit, branch: $branch) {
        id
        status(legacy: false)
        storybookUrl
        webUrl
        specCount
        componentCount
        testCount
        changeCount
        errorCount: testCount(statuses: [BROKEN])
        pendingCount: testCount(statuses: [PENDING])
        ignoredCount: testCount(statuses: [IGNORED])
        actualTestCount: testCount(statuses: [IN_PROGRESS])
        actualCaptureCount
        inheritedCaptureCount
        interactionTestFailuresCount
      }
    }
  }
`;
interface LastBuildQueryResult {
  app: {
    isOnboarding: boolean;
    // The index has no build at the commit on the branch.
    lastBuild: LastBuild | null;
  };
}

/**
 * Gather all the git information needed for the build.
 *
 * @param deps Narrow set of cross-cutting dependencies the task needs.
 * @param input Per-pipeline-run input extracted from Context at the seam.
 *
 * @returns A TaskResult conveying the produced git/projectMetadata/turboSnap
 * state, or a partial outcome (skip-for-commit or rebuild-noop).
 */
// eslint-disable-next-line complexity, max-statements
async function gatherGitInfo(
  deps: GitInfoDeps,
  input: GitInfoInput
): Promise<TaskResult<GitInfoOutput, GitInfoPartial>> {
  const { log, client, repository, options, runtime, packageJson, report } = deps;
  const {
    branchName,
    ownerName,
    repositorySlug,
    patchBaseRef,
    fromCI,
    interactive,
    isLocalBuild,
    onlyChanged,
    turboSnapByDefault,
    externals,
    untraced,
  } = input;

  await assertRepository(repository);
  const version = await getVersion(repository);
  const commitAndBranchInfo = await getCommitAndBranch(
    { log, repository },
    { branchName, patchBaseRef, ci: fromCI }
  );
  const gitUserEmail = await getUserEmail(repository);
  const uncommittedHash = await getUncommittedHash(repository, [
    options.logFile,
    options.diagnosticsFile,
    options.storybookLogFile,
  ]);
  const rootPath = await getRepositoryRoot(repository);

  const git: Git = { version, gitUserEmail, uncommittedHash, rootPath, ...commitAndBranchInfo };

  const projectMetadata: ProjectMetadata = {
    hasRouter: getHasRouter(packageJson),
    creationDate: await getRepositoryCreationDate(repository),
    storybookCreationDate: await getStorybookCreationDate(repository, options.storybookConfigDir),
    numberOfCommitters: await getNumberOfCommitters(repository),
    numberOfAppFiles: await getCommittedFileCount(
      repository,
      ['page', 'screen'],
      ['js', 'jsx', 'ts', 'tsx']
    ),
  };

  if (isLocalBuild && !git.gitUserEmail) {
    throw userFailure('UNKNOWN_ERROR', gitUserEmailNotFound());
  }

  // CI variables, such as GITHUB_REPOSITORY, may already name the slug.
  if (!git.slug) {
    git.slug = await getSlug(repository);
  }

  if (ownerName) {
    git.branch = git.branch.replace(/[^:]+:/, '');
    git.slug = repositorySlug || git.slug?.replace(/[^/]+/, ownerName);
  } else if (UNDEFINED_BRANCH_PREFIX_REGEXP.test(git.branch)) {
    // Strip off `undefined:` owner prefix that we have seen in some CI systems.
    log.warn(undefinedBranchOwner());
    git.branch = git.branch.replace(UNDEFINED_BRANCH_PREFIX_REGEXP, '');
  }

  const [cloneDepth, cloneFilter] = await Promise.all([
    getCloneDepth(repository),
    getCloneFilter(repository),
  ]);
  // Only a shallow clone has a boundary, so a full clone, or one whose depth is unknown, runs no git.
  const shallowBoundaryCommits =
    cloneDepth === 'shallow' ? ((await getShallowBoundaryCommits(repository)) ?? []) : [];

  log.debug(
    `Git clone type: ${JSON.stringify({
      cloneDepth,
      cloneFilter,
      shallowBoundaryCommitCount: shallowBoundaryCommits.length,
      firstShallowBoundaryCommits: shallowBoundaryCommits.slice(0, 50),
    })}`
  );

  git.cloneDepth = cloneDepth;
  git.cloneFilter = cloneFilter;
  if (shallowBoundaryCommits.length > 0) git.shallowBoundaryCommits = shallowBoundaryCommits;

  const { branch, commit, slug } = git;

  // Runtime overrides options mid-pipeline, so its forceRebuild wins.
  const branchDecisions = decideBranchOptions({ ...options, ...runtime, onlyChanged }, branch);
  git.matchesBranch = branchGlobMatcher(branch);

  if (branchDecisions.skip) {
    const { title, output } = skippingBuild(git);
    report({ title, output });
    // The SkipBuildMutation ensures the commit is tagged properly.
    if (await client.runQuery(SkipBuildMutation, { commit, branch, slug })) {
      return {
        kind: 'partial',
        output: { phase: 'skip-commit', git, projectMetadata, branchDecisions },
        reason: 'skipped-for-commit',
      };
    }
    throw new Error(skipFailed().output);
  }

  const { ancestorCommits: parentCommits, visitedCommits } = await getParentCommits(
    { log, client, options, repository },
    {
      git,
      ignoreLastBuildOnBranch: branchDecisions.ignoreLastBuildOnBranch,
    }
  );
  git.parentCommits = parentCommits;
  git.visitedCommits = visitedCommits;
  log.debug(`Found parentCommits: ${parentCommits.join(', ')}`);

  const result = await client.runQuery<LastBuildQueryResult>(LastBuildQuery, {
    commit,
    branch,
  });
  const isOnboarding = result.app.isOnboarding;

  // If we're running against the same commit as the sole parent, then this is likely a rebuild (rerun of CI job).
  // If the MRA is all green, there's no need to rerun the build, we just want the CLI to exit 0 so the CI job succeeds.
  // This is especially relevant for (unlinked) projects that don't use --exit-zero-on-changes.
  // There's no need for a SkipBuildMutation because we don't have to tag the commit again.
  let rebuildForBuildId: string | undefined;
  if (parentCommits.length === 1 && parentCommits[0] === commit) {
    const mostRecentAncestor = result.app.lastBuild;
    if (mostRecentAncestor) {
      rebuildForBuildId = mostRecentAncestor.id;
      if (
        ['PASSED', 'ACCEPTED'].includes(mostRecentAncestor.status) &&
        !(isOnboarding || branchDecisions.forceRebuild)
      ) {
        log.info(forceRebuildHint());
        return {
          kind: 'partial',
          output: {
            phase: 'rebuild-noop',
            git,
            projectMetadata,
            branchDecisions,
            isOnboarding,
            rebuildForBuildId,
            rebuildForBuild: mostRecentAncestor,
            storybookUrl: mostRecentAncestor.storybookUrl,
            setForceRebuild: isOnboarding,
          },
          reason: 'rebuild-noop',
        };
      }
    }
  }

  const turboSnap: TurboSnap | undefined = branchDecisions.onlyChanged
    ? { ...(turboSnapByDefault && { byDefault: true }) }
    : undefined;
  let build: BaselineBuild | undefined;

  // Retrieve a list of changed file paths since the actual baseline commit(s), which will be used
  // to determine affected story files later.
  // In the unlikely scenario that this list is empty (and not a rebuild), we can skip the build
  // since we know for certain it wouldn't have any effect. We do want to tag the commit.
  if (turboSnap) {
    if (parentCommits.length === 0) {
      turboSnap.bailReason = { noAncestorBuild: true };
      // Log warning after checking for isOnboarding
      return {
        kind: 'continue',
        output: {
          git,
          projectMetadata,
          branchDecisions,
          isOnboarding,
          turboSnap,
          build,
          setForceRebuild: isOnboarding,
          rebuildForBuildId,
        },
      };
    }

    if (rebuildForBuildId) {
      turboSnap.bailReason = { rebuild: true };
      log.warn(isRebuild());
      return {
        kind: 'continue',
        output: {
          git,
          projectMetadata,
          branchDecisions,
          isOnboarding,
          turboSnap,
          build,
          setForceRebuild: isOnboarding,
          rebuildForBuildId,
        },
      };
    }

    let baselineBuilds: BaselineBuild[];
    try {
      baselineBuilds = await getBaselineBuilds({ options, client }, { branch, parentCommits, git });
    } catch (err) {
      // A build that didn't ask for TurboSnap captures everything instead of failing.
      if (!turboSnap.byDefault) throw err;
      log.warn(turboSnapOffByDefault({ reason: err.message, testType: testType(deps) }));
      return {
        kind: 'continue',
        output: {
          git,
          projectMetadata,
          branchDecisions,
          isOnboarding,
          turboSnap: undefined,
          build,
          setForceRebuild: isOnboarding,
          rebuildForBuildId,
        },
      };
    }
    git.baselineCommits = baselineBuilds.map((build) => build.commit);
    log.debug(`Found baselineCommits: ${git.baselineCommits.join(', ')}`);

    // Use the most recent baseline to determine final CLI output if we end up skipping the build.
    // Note this will get overwritten if we end up not skipping the build.
    build = baselineBuilds.sort((a, b) => b.committedAt - a.committedAt)[0];

    try {
      // Map the baseline builds to their changed files, falling back to an earlier "replacement"
      // build if the baseline commit no longer exists or the baseline had uncommitted changes.
      const limitDiffs = pLimit(BASELINE_DIFF_CONCURRENCY);
      const changedFilesWithInfo = await Promise.all(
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
      git.changedFiles = [
        ...new Set(changedFilesWithInfo.flatMap(({ changedFiles }) => changedFiles)),
      ];

      // Track changed package manifest files along with the commit they were changed in.
      const untracedList = untraced ?? [];
      git.packageMetadataChanges = changedFilesWithInfo.flatMap(
        ({ build, changedFiles, replacementBuild }) => {
          const metadataFiles = changedFiles
            .filter((f) => !untracedList.some((glob) => matchesFile(glob, f)))
            .filter((f) => isPackageMetadataFile(f));

          return metadataFiles.length > 0
            ? [{ changedFiles: metadataFiles, commit: replacementBuild?.commit ?? build.commit }]
            : [];
        }
      );

      // Track replacement build info to pass along when we create the new build later on.
      git.replacementBuildIds = changedFilesWithInfo
        .filter((r) => !!r.replacementBuild)
        .map(({ build, replacementBuild }) => {
          log.info('');
          log.info(replacedBuild({ replacedBuild: build, replacementBuild }));
          // `replacementBuild` is filtered above
          // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
          return [build.id, replacementBuild!.id];
        });

      if (!interactive) {
        const list =
          git.changedFiles.length > 0
            ? `:\n${git.changedFiles.map((f) => `  ${f}`).join('\n')}`
            : '';
        log.info(`Found ${git.changedFiles.length} changed files${list}`);
      }
    } catch (err) {
      const { bailSubreason } = classifyInvalidChangedFilesDetail(err);
      turboSnap.bailReason = { invalidChangedFiles: true, bailSubreason };
      git.changedFiles = undefined;
      git.replacementBuildIds = undefined;
      log.warn(invalidChangedFiles());
      log.debug(err);
    }

    if (externals && git.changedFiles && git.changedFiles.length > 0) {
      for (const glob of externals) {
        const matches = git.changedFiles.filter((filepath) => matchesFile(glob, filepath));
        if (matches.length > 0) {
          turboSnap.bailReason = { changedExternalFiles: matches };
          log.warn(externalsChanged(matches));
          git.changedFiles = undefined;
          git.replacementBuildIds = undefined;
          break;
        }
      }
    }
  }

  return {
    kind: 'continue',
    output: {
      git,
      projectMetadata,
      branchDecisions,
      isOnboarding,
      turboSnap,
      build,
      setForceRebuild: isOnboarding,
      rebuildForBuildId,
    },
  };
}

const extractGitInfoInput = (ctx: Context): GitInfoInput => ({
  branchName: ctx.options.branchName,
  ownerName: ctx.options.ownerName,
  repositorySlug: ctx.options.repositorySlug,
  patchBaseRef: ctx.options.patchBaseRef,
  fromCI: ctx.options.fromCI,
  interactive: ctx.options.interactive,
  isLocalBuild: ctx.options.isLocalBuild,
  // With hash collection turned off, main adds no stats flag to the build, so TurboSnap stays off
  // by default rather than add one.
  onlyChanged:
    ctx.options.onlyChanged === undefined && ctx.env.CHROMATIC_TURBOSNAP_DISABLE_HASHES
      ? false
      : resolveOnlyChanged(ctx.options),
  turboSnapByDefault: ctx.options.onlyChanged === undefined,
  externals: ctx.options.externals,
  untraced: ctx.options.untraced,
});

// Keeps the run's decisions for branchOption. An onboarding project's builds are always new, so
// gitInfo turns forceRebuild on for the rest of the run, in the decisions and in Context.runtime,
// which stays set for chromatic/node callers until 20.0.0.
const keepDecisions = (ctx: Context, decisions: BranchDecisions, setForceRebuild: boolean) => {
  if (setForceRebuild) ctx.runtime.forceRebuild = true;
  keepBranchDecisions(ctx, setForceRebuild ? { ...decisions, forceRebuild: true } : decisions);
};

const applyGitInfoOutput = (ctx: Context, output: GitInfoOutput) => {
  ctx.git = output.git;
  ctx.projectMetadata = output.projectMetadata;
  keepDecisions(ctx, output.branchDecisions, output.setForceRebuild);
  ctx.isOnboarding = output.isOnboarding;
  if (output.turboSnap) ctx.turboSnap = output.turboSnap;
  // The baseline build has too few of a build's fields to cast directly. Could be worth a refactor
  // to split out these types.
  // eslint-disable-next-line cast/no-double-cast -- A placeholder from the baseline build: a skipped or --dry-run build keeps it, and verify merges the started build over it.
  if (output.build) ctx.build = output.build as unknown as Context['build'];
  if (output.rebuildForBuildId) ctx.rebuildForBuildId = output.rebuildForBuildId;
};

const applyGitInfoPartial = (ctx: Context, partial: GitInfoPartial) => {
  ctx.git = partial.git;
  ctx.projectMetadata = partial.projectMetadata;
  keepDecisions(
    ctx,
    partial.branchDecisions,
    partial.phase === 'rebuild-noop' && partial.setForceRebuild
  );
  recordBuildOutcome(ctx, 'OK');
  if (partial.phase === 'rebuild-noop') {
    ctx.isOnboarding = partial.isOnboarding;
    ctx.rebuildForBuildId = partial.rebuildForBuildId;
    ctx.rebuildForBuild = partial.rebuildForBuild;
    ctx.storybookUrl = partial.storybookUrl;
  }
};

export const gitInfoStep = step({
  name: 'gitInfo',
  title: initial.title,
  renderer: clackTaskLogRenderer,
  transitions: {
    pending,
    success,
    partial: (ctx, partial) =>
      partial.phase === 'skip-commit' ? skippedForCommit(ctx) : skippedRebuild(),
  },
  extractInput: extractGitInfoInput,
  // A user's failure prints no debug box, and the failed step shows only its title in a terminal, so
  // its message is logged where it ends the step. Not in getCommitAndBranch, whose failures --skip's
  // branch lookup ignores.
  run: (deps: GitInfoDeps, input: GitInfoInput) =>
    gatherGitInfo(deps, input).catch((err) => {
      if (faultOf(err) === 'user') deps.log.error(err.message);
      throw err;
    }),
  applyOutput: applyGitInfoOutput,
  applyPartial: applyGitInfoPartial,
});
