import envCi from 'env-ci';

import { userFailure } from '../failure';
import { getBranch, getCommit, hasPreviousCommit, type Repository } from '../git';
import forksUnsupported from '../ui/messages/errors/forksUnsupported';
import gitOneCommit from '../ui/messages/errors/gitOneCommit';
import missingGitHubInfo from '../ui/messages/errors/missingGitHubInfo';
import missingTravisInfo from '../ui/messages/errors/missingTravisInfo';
import customGitHubAction from '../ui/messages/info/customGitHubAction';
import noCommitDetails from '../ui/messages/warnings/noCommitDetails';
import travisInternalBuild from '../ui/messages/warnings/travisInternalBuild';
import type { Logger } from './log';

const ORIGIN_PREFIX_REGEXP = /^origin\//;
const notHead = (branch?: string) => (branch && branch !== 'HEAD' ? branch : false);

interface CommitInfo {
  commit: string;
  committedAt: number;
  committerEmail?: string;
  committerName?: string;
  mergeCommit?: string;
}

function getBranchDetailsFromEnvironmentCI(log) {
  try {
    return envCi();
  } catch (err) {
    log.debug('Error while parsing CI environment variables', err);
    return {};
  }
}

interface Deps {
  log: Logger;
  repository: Repository;
}

// What a CI's own variables say the build is: its commit, branch and repository slug, and whether
// they are our CHROMATIC_* variables, whose branch is used as is.
interface CommitFromVariables {
  commit: CommitInfo;
  branch: string;
  slug: string | undefined;
  isFromEnvironmentVariable?: boolean;
}

/**
 * The commit git reads at `reference`, or, when git can't read it, the commit `missing` names,
 * dated now, after warning that it is missing.
 */
function getCommitOrPlaceholder(
  { log, repository }: Deps,
  reference: string | undefined,
  missing: Parameters<typeof noCommitDetails>[0]
): Promise<CommitInfo> {
  return getCommit(repository, reference).catch((err) => {
    log.warn(noCommitDetails(missing));
    log.debug(err);
    return { commit: missing.sha, committedAt: Date.now() };
  });
}

/**
 * `ci` is the resolved fromCI option: --ci or --no-ci, else the CI variable. env-ci names a
 * provider it finds by that provider's own variables, such as JENKINS_URL. Without one, its isCi
 * is only the CI variable again, which would undo --no-ci. Woodpecker is found by CI=woodpecker,
 * the CI variable again, so it counts only through `ci`. It decides both whether a repository
 * with one commit stops the build and the fromCI gitInfo sends the index.
 */
function isFromCI(ci: boolean | undefined, service: string | undefined) {
  return (
    !!ci ||
    (!!service && service !== 'woodpecker') ||
    !!process.env.REPOSITORY_URL || // https://www.netlify.com/docs/continuous-deployment/
    !!process.env.GITHUB_REPOSITORY
  );
}

// In CI, a repository with one commit stops the build; elsewhere it only warns.
function stopOrWarnOnOneCommit(log: Logger, fromCI: boolean) {
  const message = gitOneCommit(process.env.GITHUB_ACTIONS === 'true');
  if (fromCI) {
    throw userFailure('UNKNOWN_ERROR', message);
  } else {
    log.warn(message);
  }
}

function ciServiceName(service: string | undefined) {
  return process.env.CHROMATIC_ACTION ? 'chromaui/action' : service;
}

async function commitFromChromaticVariables(
  deps: Deps,
  { sha, branch }: { sha: string; branch: string }
): Promise<CommitFromVariables> {
  const { CHROMATIC_PULL_REQUEST_SHA, CHROMATIC_SLUG } = process.env;
  const commit = await getCommitOrPlaceholder(deps, sha, { sha, env: 'CHROMATIC_SHA' });
  if (CHROMATIC_PULL_REQUEST_SHA) {
    commit.mergeCommit = CHROMATIC_PULL_REQUEST_SHA;
  }
  return { commit, branch, slug: CHROMATIC_SLUG, isFromEnvironmentVariable: true };
}

async function commitFromTravisPullRequest(
  deps: Deps,
  TRAVIS_EVENT_TYPE: string
): Promise<CommitFromVariables> {
  const {
    TRAVIS_COMMIT,
    TRAVIS_PULL_REQUEST_SLUG,
    TRAVIS_REPO_SLUG,
    TRAVIS_PULL_REQUEST_SHA,
    TRAVIS_PULL_REQUEST_BRANCH,
  } = process.env;
  if (TRAVIS_PULL_REQUEST_SLUG === TRAVIS_REPO_SLUG) {
    deps.log.warn(travisInternalBuild());
  }
  if (!TRAVIS_PULL_REQUEST_SHA || !TRAVIS_PULL_REQUEST_BRANCH) {
    throw userFailure('UNKNOWN_ERROR', missingTravisInfo({ TRAVIS_EVENT_TYPE }));
  }

  // Travis PR builds are weird, we want to ensure we mark build against the commit that was
  // merged from, rather than the resulting "ephemeral" merge commit that doesn't stick around in the
  // history of the project (so approvals will get lost). We also have to ensure we use the right branch.
  const commit = await getCommitOrPlaceholder(deps, TRAVIS_PULL_REQUEST_SHA, {
    sha: TRAVIS_PULL_REQUEST_SHA,
    env: 'TRAVIS_PULL_REQUEST_SHA',
  });
  if (TRAVIS_COMMIT) {
    commit.mergeCommit = TRAVIS_COMMIT;
  }
  return { commit, branch: TRAVIS_PULL_REQUEST_BRANCH, slug: TRAVIS_PULL_REQUEST_SLUG };
}

async function commitFromGitHubPullRequest(
  deps: Deps,
  GITHUB_EVENT_NAME: string
): Promise<CommitFromVariables> {
  const { GITHUB_REPOSITORY, GITHUB_BASE_REF, GITHUB_HEAD_REF, GITHUB_SHA } = process.env;
  deps.log.info(customGitHubAction());

  if (!GITHUB_HEAD_REF || !GITHUB_SHA) {
    throw userFailure('UNKNOWN_ERROR', missingGitHubInfo({ GITHUB_EVENT_NAME }));
  }
  if (GITHUB_BASE_REF === GITHUB_HEAD_REF) {
    throw userFailure('UNKNOWN_ERROR', forksUnsupported());
  }

  // GitHub PR builds run against a "virtual merge commit" with a SHA unknown to Chromatic and an
  // invalid branch name, so we override these using environment variables available in the action.
  // This does not apply to our GitHub Action, because it'll set CHROMATIC_SHA, -BRANCH and -SLUG.
  // We intentionally use the GITHUB_HEAD_REF (branch name) here, to retrieve the last commit on
  // the head branch rather than the merge commit (GITHUB_SHA).
  const commit = await getCommitOrPlaceholder(deps, GITHUB_HEAD_REF, {
    ref: GITHUB_HEAD_REF,
    sha: GITHUB_SHA,
    env: 'GITHUB_HEAD_REF',
  });
  commit.mergeCommit = GITHUB_SHA;
  return { commit, branch: GITHUB_HEAD_REF, slug: GITHUB_REPOSITORY };
}

// The commit and branch a CI's own variables name, if any: ours (CHROMATIC_*), or those of a Travis
// or GitHub pull request build, which runs on a merge commit.
function commitFromVariables(deps: Deps): Promise<CommitFromVariables> | undefined {
  const { CHROMATIC_SHA, CHROMATIC_BRANCH, TRAVIS_EVENT_TYPE, GITHUB_EVENT_NAME } = process.env;
  if (CHROMATIC_SHA && CHROMATIC_BRANCH) {
    return commitFromChromaticVariables(deps, { sha: CHROMATIC_SHA, branch: CHROMATIC_BRANCH });
  }
  if (TRAVIS_EVENT_TYPE === 'pull_request') {
    return commitFromTravisPullRequest(deps, TRAVIS_EVENT_TYPE);
  }
  if (GITHUB_EVENT_NAME === 'pull_request') {
    return commitFromGitHubPullRequest(deps, GITHUB_EVENT_NAME);
  }
  return undefined;
}

/**
 * On certain CI systems, a branch is not checked out (instead a detached head is used for the
 * commit), so the commit and branch come from the CI's variables.
 */
async function commitFromDetachedHead(
  deps: Deps,
  { ciCommit, prBranch, ciBranch }: { ciCommit: string; prBranch?: string; ciBranch?: string }
) {
  const commit = await getCommitOrPlaceholder(deps, ciCommit, { sha: ciCommit });
  const branch =
    notHead(prBranch) ||
    notHead(ciBranch) ||
    notHead(process.env.HEAD) || // https://www.netlify.com/docs/continuous-deployment/
    notHead(process.env.GERRIT_BRANCH) || // https://wiki.jenkins.io/display/JENKINS/Gerrit+Trigger
    notHead(process.env.GITHUB_REF) || // https://docs.github.com/en/free-pro-team@latest/actions/reference/environment-variables#default-environment-variables
    notHead(process.env.CI_BRANCH) ||
    'HEAD';
  return { commit, branch };
}

// Strip off any `origin/` prefix that's added sometimes, unless the branch was named by
// --branch-name or CHROMATIC_BRANCH.
function withoutOriginPrefix(
  log: Logger,
  branch: string,
  { branchName, fromVariables }: { branchName?: string; fromVariables?: CommitFromVariables }
) {
  if (
    branchName ||
    fromVariables?.isFromEnvironmentVariable ||
    !ORIGIN_PREFIX_REGEXP.test(branch)
  ) {
    return branch;
  }
  log.warn(`Ignoring 'origin/' prefix in branch name.`);
  return branch.replace(ORIGIN_PREFIX_REGEXP, '');
}

export default async function getCommitAndBranch(
  { log, repository }: { log: Logger; repository: Repository },
  {
    branchName,
    patchBaseRef,
    ci,
  }: { branchName?: string; patchBaseRef?: string; ci?: boolean } = {}
) {
  const namedBranch = notHead(branchName) || notHead(patchBaseRef);
  let commit: CommitInfo = await getCommit(repository);
  // `HEAD`, like an empty branch, means no branch is checked out.
  let branch = namedBranch || (await getBranch(repository)) || 'HEAD';

  const {
    service,
    prBranch,
    branch: ciBranch,
    commit: ciCommit,
    slug: ciSlug,
  } = getBranchDetailsFromEnvironmentCI(log);
  const fromCI = isFromCI(ci, service);

  if (!(await hasPreviousCommit(repository))) {
    stopOrWarnOnOneCommit(log, fromCI);
  }

  const fromVariables = await commitFromVariables({ log, repository });
  if (fromVariables) {
    ({ commit, branch } = fromVariables);
  }

  const ciService = ciServiceName(service);
  const slug = fromVariables?.slug || ciSlug;

  if (!notHead(branch)) {
    ({ commit, branch } = await commitFromDetachedHead(
      { log, repository },
      { ciCommit, prBranch, ciBranch }
    ));
  }
  branch = withoutOriginPrefix(log, branch, { branchName, fromVariables });

  log.debug(
    `git info: ${JSON.stringify({
      commit,
      branch,
      slug,
      fromCI,
      ciService,
    })}`
  );

  return {
    ...commit,
    branch,
    slug,
    fromCI,
    ciService,
  };
}
