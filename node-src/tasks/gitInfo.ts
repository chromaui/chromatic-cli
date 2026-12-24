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
import { getParentCommits } from '../lib/baselines/getParentCommits';
import getCommitAndBranch from '../lib/getCommitAndBranch';
import { getHasRouter } from '../lib/getHasRouter';
import { findChangedFilesSinceBaselines } from '../lib/turbosnap/findChangedFilesSinceBaselines';
import { resolveOnlyChanged } from '../lib/turbosnap/onlyChanged';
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

/** The git facts and project metadata every build sends, read in the order git runs them. */
async function readGitAndProjectMetadata(
  deps: GitInfoDeps,
  input: GitInfoInput
): Promise<{ git: Git; projectMetadata: ProjectMetadata }> {
  const { log, repository, options, packageJson } = deps;

  await assertRepository(repository);
  const version = await getVersion(repository);
  const commitAndBranchInfo = await getCommitAndBranch(
    { log, repository },
    { branchName: input.branchName, patchBaseRef: input.patchBaseRef, ci: input.fromCI }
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

  return { git, projectMetadata };
}

/**
 * Set the slug from git unless CI named it, then apply the owner that `--branch-name <owner>:<branch>`
 * or `--repository-slug` names to the slug and branch.
 */
async function nameSlugAndBranch(deps: GitInfoDeps, input: GitInfoInput, git: Git) {
  // CI variables, such as GITHUB_REPOSITORY, may already name the slug.
  if (!git.slug) {
    git.slug = await getSlug(deps.repository);
  }

  if (input.ownerName) {
    git.branch = git.branch.replace(/[^:]+:/, '');
    git.slug = input.repositorySlug || git.slug?.replace(/[^/]+/, input.ownerName);
  } else if (UNDEFINED_BRANCH_PREFIX_REGEXP.test(git.branch)) {
    // Strip off `undefined:` owner prefix that we have seen in some CI systems.
    deps.log.warn(undefinedBranchOwner());
    git.branch = git.branch.replace(UNDEFINED_BRANCH_PREFIX_REGEXP, '');
  }
}

/** Record how the checkout was cloned: its depth, its filter and a shallow clone's boundary. */
async function readCloneType({ log, repository }: GitInfoDeps, git: Git) {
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
}

/** Tag the commit as skipped, for `--skip`, or throw when the index refuses. */
async function skipCommit(
  deps: GitInfoDeps,
  output: Omit<Extract<GitInfoPartial, { phase: 'skip-commit' }>, 'phase'>
): Promise<TaskResult<GitInfoOutput, GitInfoPartial>> {
  const { commit, branch, slug } = output.git;
  const { title, output: reportOutput } = skippingBuild(output.git);
  deps.report({ title, output: reportOutput });
  // The SkipBuildMutation ensures the commit is tagged properly.
  if (await deps.client.runQuery(SkipBuildMutation, { commit, branch, slug })) {
    return {
      kind: 'partial',
      output: { phase: 'skip-commit', ...output },
      reason: 'skipped-for-commit',
    };
  }
  throw new Error(skipFailed().output);
}

/** Find the build's parent commits, which hold its ancestor builds, and record them on `git`. */
async function findParentCommits(
  { log, client, options, repository }: GitInfoDeps,
  git: Git,
  branchDecisions: BranchDecisions
) {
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
  return parentCommits;
}

/**
 * The build this run reruns: the last build at this commit, when the commit is its own only parent,
 * as when CI reruns a job.
 */
function findRerunBuild(commit: string, parentCommits: string[], lastBuild: LastBuild | null) {
  return parentCommits.length === 1 && parentCommits[0] === commit ? lastBuild : undefined;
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
async function gatherGitInfo(
  deps: GitInfoDeps,
  input: GitInfoInput
): Promise<TaskResult<GitInfoOutput, GitInfoPartial>> {
  const { log, client, options, runtime } = deps;
  const { git, projectMetadata } = await readGitAndProjectMetadata(deps, input);

  if (input.isLocalBuild && !git.gitUserEmail) {
    throw userFailure('UNKNOWN_ERROR', gitUserEmailNotFound());
  }

  await nameSlugAndBranch(deps, input, git);
  await readCloneType(deps, git);

  const { branch, commit } = git;

  // Runtime overrides options mid-pipeline, so its forceRebuild wins.
  const branchDecisions = decideBranchOptions(
    { ...options, ...runtime, onlyChanged: input.onlyChanged },
    branch
  );
  git.matchesBranch = branchGlobMatcher(branch);

  if (branchDecisions.skip) return skipCommit(deps, { git, projectMetadata, branchDecisions });

  const parentCommits = await findParentCommits(deps, git, branchDecisions);

  const result = await client.runQuery<LastBuildQueryResult>(LastBuildQuery, {
    commit,
    branch,
  });
  const isOnboarding = result.app.isOnboarding;

  // If we're running against the same commit as the sole parent, then this is likely a rebuild (rerun of CI job).
  // If the MRA is all green, there's no need to rerun the build, we just want the CLI to exit 0 so the CI job succeeds.
  // This is especially relevant for (unlinked) projects that don't use --exit-zero-on-changes.
  // There's no need for a SkipBuildMutation because we don't have to tag the commit again.
  const rerunBuild = findRerunBuild(commit, parentCommits, result.app.lastBuild);
  if (
    rerunBuild &&
    ['PASSED', 'ACCEPTED'].includes(rerunBuild.status) &&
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
        rebuildForBuildId: rerunBuild.id,
        rebuildForBuild: rerunBuild,
        storybookUrl: rerunBuild.storybookUrl,
        setForceRebuild: isOnboarding,
      },
      reason: 'rebuild-noop',
    };
  }
  const rebuildForBuildId = rerunBuild?.id;

  // Retrieve a list of changed file paths since the actual baseline commit(s), which will be used
  // to determine affected story files later.
  const { turboSnap, build } = branchDecisions.onlyChanged
    ? await findChangedFilesSinceBaselines(deps, {
        ...input,
        git,
        parentCommits,
        rebuildForBuildId,
      })
    : {};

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
  // The most recent baseline build stands in for the build until verify merges the started build
  // over it, and a --dry-run or bypassed build keeps it. It has too few fields for Context['build'].
  // eslint-disable-next-line cast/no-double-cast -- Context['build'] is public in chromatic/node, so it can't widen to the placeholder, and dropping the placeholder changes what dry runs report (CAP-6400).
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
