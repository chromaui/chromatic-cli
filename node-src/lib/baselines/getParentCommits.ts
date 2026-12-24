import gql from 'fake-tag';

import {
  commitExists,
  commitsExist,
  getVisitedCommitDetails,
  listCommits,
  Reference,
  type Repository,
  Sha,
} from '../../git';
import { Deps, Git, VisitedCommit } from '../../types';
import { localBuildsSpecifier } from '../localBuildsSpecifier';

const FETCH_N_INITIAL_BUILD_COMMITS = 20;

const FirstCommittedAtQuery = gql`
  query FirstCommittedAtQuery($branch: String!, $localBuilds: LocalBuildsSpecifierInput!) {
    app {
      firstBuild(sortByCommittedAt: true, localBuilds: $localBuilds) {
        committedAt
      }
      lastBuild(branch: $branch, sortByCommittedAt: true, localBuilds: $localBuilds) {
        commit
        committedAt
      }
    }
  }
`;
// The index sends null for an app without builds, and for a branch without one.
interface FirstCommittedAtQueryResult {
  app: {
    firstBuild: {
      committedAt: number;
    } | null;
    lastBuild: {
      commit: string;
      committedAt: number;
    } | null;
  };
}

const HasBuildsWithCommitsQuery = gql`
  query HasBuildsWithCommitsQuery($commits: [String!]!, $localBuilds: LocalBuildsSpecifierInput!) {
    app {
      hasBuildsWithCommits(commits: $commits, localBuilds: $localBuilds)
    }
  }
`;
interface HasBuildsWithCommitsQueryResult {
  app: {
    hasBuildsWithCommits: string[];
  };
}

const MergeCommitsQuery = gql`
  query MergeCommitsQuery($mergeInfoList: [MergedInfoInput]!) {
    app {
      mergedPullRequests(mergeInfoList: $mergeInfoList) {
        mergeCommitSha
        lastHeadBuild {
          commit
        }
      }
    }
  }
`;
// The index sends null for a pull request without a head build, or without a merge commit.
export interface MergeCommitsQueryResult {
  app: {
    mergedPullRequests: [
      {
        mergeCommitSha: string | null;
        lastHeadBuild: {
          commit: string;
        } | null;
      },
    ];
  };
}

// git rev-list in a basic form gives us a list of commits reaching back to
// `firstCommittedAtSeconds` (i.e. when the first build of this app happened)
// in reverse chronological order.
//
// A simplified version of what we are doing here is just finding the first
// commit in that list that has a build. We only want to send `limit` to
// the server in this pass (although we may already know some commits that do
// or do not have builds from earlier passes). So we just pick the first `limit`
// commits from the command, filtering out `commitsWith[out]Builds`.
//
// However, it's not quite that simple -- because of branching. However,
// excluding commits from `git rev-list` *occludes* all the ancestors
// of those commits. This is exactly what we need once we find one or more commits
// that do have builds: a list of the ancestors of HEAD that are not accestors of
// `commitsWithBuilds`.
//
async function nextCommits(
  repository: Repository,
  limit: number,
  {
    firstCommittedAtSeconds,
    commitsWithBuilds,
    commitsWithoutBuilds,
  }: {
    firstCommittedAtSeconds: number;
    commitsWithBuilds: Sha[];
    commitsWithoutBuilds: Sha[];
  }
) {
  // We want the next limit commits that aren't "covered" by `commitsWithBuilds`
  // This will print out all commits in `commitsWithoutBuilds` (except if they are covered),
  // so we ask enough that we'll definitely get `limit` unknown commits
  const commits = await listCommits(repository, {
    from: [Reference.from('HEAD')],
    since: firstCommittedAtSeconds,
    max: limit + commitsWithoutBuilds.length,
    exclude: commitsWithBuilds,
  });

  // Later on we want to know which commits we visited on the way to finding the ancestor commits
  // The output of the above rev-list commit includes possibly commits with builds so filter them.
  // NOTE: this list can include irrelevant commits during earlier iterations of step() when we
  // don't yet have an accurate list of commitsWithBuilds, however we only use it in the final step.
  const commitsWithBuildsSet = new Set(commitsWithBuilds);
  const visitedCommitsWithoutBuilds = commits.filter((c) => !commitsWithBuildsSet.has(c));

  // No sense in checking commits we already know about
  const commitsWithoutBuildsSet = new Set(commitsWithoutBuilds);
  const candidateCommits = visitedCommitsWithoutBuilds
    .filter((c) => !commitsWithoutBuildsSet.has(c))
    .slice(0, limit);

  return { visitedCommitsWithoutBuilds, candidateCommits };
}

// Exponentially iterate `limit` up to infinity to find a "covering" set of commits with builds
async function step(
  deps: Pick<Deps, 'options' | 'client' | 'log' | 'repository'>,
  git: Git,
  limit: number,
  {
    firstCommittedAtSeconds,
    commitsWithBuilds,
    commitsWithoutBuilds,
  }: {
    firstCommittedAtSeconds: number;
    commitsWithBuilds: Sha[];
    commitsWithoutBuilds: Sha[];
  }
) {
  const { options, client, log, repository } = deps;
  log.debug(`step: checking ${limit} up to ${firstCommittedAtSeconds}`);
  log.debug(`step: commitsWithBuilds: ${commitsWithBuilds}`);
  log.debug(`step: commitsWithoutBuilds: ${commitsWithoutBuilds}`);

  const { candidateCommits, visitedCommitsWithoutBuilds } = await nextCommits(repository, limit, {
    firstCommittedAtSeconds,
    commitsWithBuilds,
    commitsWithoutBuilds,
  });

  log.debug(
    `step: candidateCommits: ${candidateCommits}, visitedCommitsWithoutBuilds: ${visitedCommitsWithoutBuilds}`
  );

  const hitBoundaries = candidateCommits.filter((c) => git.shallowBoundaryCommits?.includes(c));
  if (hitBoundaries.length > 0) {
    log.debug({ hitBoundaries }, `step: reached shallow boundary commit(s) during walk`);
  }

  if (candidateCommits.length === 0) {
    log.debug('step: no candidateCommits; we are done');
    return { commitsWithBuilds, visitedCommitsWithoutBuilds };
  }

  const {
    app: { hasBuildsWithCommits },
  } = await client.runQuery<HasBuildsWithCommitsQueryResult>(HasBuildsWithCommitsQuery, {
    commits: candidateCommits,
    localBuilds: localBuildsSpecifier({ options }, git),
  });
  const newCommitsWithBuilds = hasBuildsWithCommits.flatMap((commit) => Sha.parse(commit) ?? []);
  log.debug(`step: newCommitsWithBuilds: ${newCommitsWithBuilds}`);

  const newCommitsWithoutBuilds = candidateCommits.filter(
    (commit) => !newCommitsWithBuilds.includes(commit)
  );

  return step(deps, git, limit * 2, {
    firstCommittedAtSeconds,
    commitsWithBuilds: [...commitsWithBuilds, ...newCommitsWithBuilds],
    commitsWithoutBuilds: [...commitsWithoutBuilds, ...newCommitsWithoutBuilds],
  });
}

// Which of the listed commits are "maximally descendent":
// ie c in commits such that there are no descendents of c in commits.
async function maximallyDescendentCommits(repository: Repository, commits: Sha[]) {
  if (commits.length === 0) {
    return commits;
  }

  // <commit>^@ expands to all parents of commit
  const parentCommits = commits.map((c) => Reference.from(`${c}^@`));
  // List the tree from <commits> not including the tree from <parentCommits>
  // This just filters any commits that are ancestors of other commits
  return listCommits(repository, { from: commits, exclude: parentCommits });
}

// Build commits the index names but the walk didn't find: the ones git has join the commits with
// builds, and the rest go to the build as parents unchecked.
interface BuildCommits {
  commitsWithBuilds: Sha[];
  extraParentCommits: string[];
}

// Sort one build commit the index named into `buildCommits` by whether git has it, which
// `existingCommit` says, logging which build (`name`, such as `last branch build`) it came from.
function sortBuildCommit(
  { log }: Pick<Deps, 'log'>,
  git: Git,
  build: { name: string; commit: string; existingCommit: Sha | undefined },
  buildCommits: BuildCommits
) {
  const { name, commit, existingCommit } = build;
  if (existingCommit) {
    log.debug(`Adding ${name} commit ${commit} to commits with builds`);
    buildCommits.commitsWithBuilds.push(existingCommit);
    return;
  }
  const isShallowBoundary = git.shallowBoundaryCommits?.includes(commit);
  log.debug(
    `${name[0].toUpperCase()}${name.slice(1)} commit ${commit} not in index${isShallowBoundary ? ' (shallow boundary)' : ''}, blindly appending to parents`
  );
  buildCommits.extraParentCommits.push(commit);
}

/**
 * Add the most recent build on the branch as a parent build, unless:
 *   - the user opts out with `--ignore-last-build-on-branch`
 *   - the commit is newer than the build we are running, in which case we doing this build out
 *     of order and that could lead to problems.
 *   - the current branch is `HEAD`; this is fairly meaningless
 *     (CI systems that have been pushed tags can not set a branch)
 *
 * @see https://www.chromatic.com/docs/branching-and-baselines#rebasing
 */
async function addLastBuildOnBranch(
  deps: Pick<Deps, 'log' | 'repository'>,
  git: Git,
  {
    lastBuild,
    ignoreLastBuildOnBranch,
  }: {
    lastBuild: FirstCommittedAtQueryResult['app']['lastBuild'];
    ignoreLastBuildOnBranch: boolean | string;
  },
  buildCommits: BuildCommits
) {
  if (
    git.branch === 'HEAD' ||
    ignoreLastBuildOnBranch ||
    !lastBuild ||
    // Not `>`: a commit time that isn't a number skips the last build, as it always has.
    !(lastBuild.committedAt <= git.committedAt)
  ) {
    return;
  }
  const lastBuildCommit = Sha.parse(lastBuild.commit);
  const exists = !!lastBuildCommit && (await commitExists(deps.repository, lastBuildCommit));
  sortBuildCommit(
    deps,
    git,
    {
      name: 'last branch build',
      commit: lastBuild.commit,
      existingCommit: exists ? lastBuildCommit : undefined,
    },
    buildCommits
  );
}

/**
 * Add the most recent build on a (merged) branch as an ancestor if we visit a commit during our
 * ancestor selection that was the merge commit for that PR.
 *
 * @returns The merge commits of the pull requests whose head builds were added.
 *
 * @see https://www.chromatic.com/docs/branching-and-baselines#squash-and-rebase-merging
 */
function addMergedPullRequestBuilds(
  deps: Pick<Deps, 'log'>,
  git: Git,
  {
    mergedPullRequests,
    existingHeadBuildCommits,
  }: {
    mergedPullRequests: MergeCommitsQueryResult['app']['mergedPullRequests'];
    existingHeadBuildCommits: Set<Sha>;
  },
  buildCommits: BuildCommits
) {
  const mergePointCommits = new Set<string>();
  for (const { lastHeadBuild, mergeCommitSha } of mergedPullRequests) {
    if (!lastHeadBuild?.commit) continue;
    const headBuildCommit = Sha.parse(lastHeadBuild.commit);
    sortBuildCommit(
      deps,
      git,
      {
        name: 'merged PR build',
        commit: lastHeadBuild.commit,
        existingCommit:
          headBuildCommit && existingHeadBuildCommits.has(headBuildCommit)
            ? headBuildCommit
            : undefined,
      },
      buildCommits
    );
    if (mergeCommitSha) mergePointCommits.add(mergeCommitSha);
  }
  return mergePointCommits;
}

/**
 * Every commit the walk inspected, annotated with its parents, whether it has a build, and whether
 * it is a pull request's merge point or at the shallow boundary.
 *
 * @returns The visited commits. Empty if git can't read the commit details.
 */
async function describeVisitedCommits(
  { log, repository }: Pick<Deps, 'log' | 'repository'>,
  git: Git,
  {
    visitedCommitsWithoutBuilds,
    commitsWithBuilds,
    mergePointCommits,
  }: {
    visitedCommitsWithoutBuilds: Sha[];
    commitsWithBuilds: Sha[];
    mergePointCommits: Set<string>;
  }
) {
  const allVisitedShas = [...new Set([...visitedCommitsWithoutBuilds, ...commitsWithBuilds])];
  const commitsWithBuildsSet = new Set<string>(commitsWithBuilds);
  const details = await getVisitedCommitDetails(repository, allVisitedShas);
  const visitedCommits: VisitedCommit[] = details.map(
    ({ commit, parentCommits, isProbableSquashMerge }) => ({
      commit,
      parentCommits,
      hasBuild: commitsWithBuildsSet.has(commit),
      // BitBucket returns 10 char prefixes for merge commit shas :shrug:
      isMergePoint: [...mergePointCommits].some((sha) => commit.startsWith(sha)),
      isProbableSquashMerge,
      isShallowBoundary: !!git.shallowBoundaryCommits?.includes(commit),
    })
  );

  log.debug(
    `visitedCommits: total=${allVisitedShas.length}, withBuilds=${commitsWithBuildsSet.size}, mergePoints=${mergePointCommits.size}`
  );
  return visitedCommits;
}

/**
 * Gather the parent commits from Git.
 *
 * @returns An object with:
 *   - `ancestorCommits` – the baseline parent commits to pass to the Chromatic build.
 *   - `visitedCommits` – every commit inspected during the walk, annotated with parent SHAs,
 *     build presence, and PR merge-point status. Empty if git can't read the commit details.
 */
export async function getParentCommits(
  deps: Pick<Deps, 'options' | 'client' | 'log' | 'repository'>,
  { git, ignoreLastBuildOnBranch = false }: { git: Git; ignoreLastBuildOnBranch?: boolean | string }
) {
  const { options, client, log, repository } = deps;
  const { branch } = git;

  const { app } = await client.runQuery<FirstCommittedAtQueryResult>(
    FirstCommittedAtQuery,
    { branch, localBuilds: localBuildsSpecifier({ options }, git) },
    { retries: 5 }
  );
  const { firstBuild, lastBuild } = app;
  log.debug(`App firstBuild: %o, lastBuild: %o`, firstBuild, lastBuild);

  if (!firstBuild) {
    log.debug('App has no builds, returning []');
    return { ancestorCommits: [], visitedCommits: [] as VisitedCommit[] };
  }

  const initialCommitsWithBuilds: Sha[] = [];
  const extraParentCommits: string[] = [];
  await addLastBuildOnBranch(
    deps,
    git,
    { lastBuild, ignoreLastBuildOnBranch },
    { commitsWithBuilds: initialCommitsWithBuilds, extraParentCommits }
  );

  // Get a "covering" set of commits that have builds. This is a set of commits
  // such that any ancestor of HEAD is either:
  //   - in commitsWithBuilds
  //   - an ancestor of a commit in commitsWithBuilds
  //   - has no build
  const { commitsWithBuilds, visitedCommitsWithoutBuilds } = await step(
    deps,
    git,
    FETCH_N_INITIAL_BUILD_COMMITS,
    {
      firstCommittedAtSeconds: firstBuild.committedAt && firstBuild.committedAt / 1000,
      commitsWithBuilds: initialCommitsWithBuilds,
      commitsWithoutBuilds: [],
    }
  );

  const mergeInfoList = visitedCommitsWithoutBuilds.map((commit) => {
    return { commit, baseRefName: branch };
  });
  const {
    app: { mergedPullRequests },
  } = await client.runQuery<MergeCommitsQueryResult>(
    MergeCommitsQuery,
    // Only the first 100 visited commits go to the index; merge commits further back aren't found.
    { mergeInfoList: mergeInfoList.slice(0, 100) },
    { retries: 5 } // This query requires a request to an upstream provider which may fail
  );

  const existingHeadBuildCommits = await commitsExist(repository, [
    ...new Set(
      mergedPullRequests.flatMap((pr) =>
        pr.lastHeadBuild ? (Sha.parse(pr.lastHeadBuild.commit) ?? []) : []
      )
    ),
  ]);
  const mergePointCommits = addMergedPullRequestBuilds(
    deps,
    git,
    { mergedPullRequests, existingHeadBuildCommits },
    { commitsWithBuilds, extraParentCommits }
  );

  log.debug(`Final commitsWithBuilds: ${commitsWithBuilds}`);

  // For any pair A,B of builds, there is no point in using B if it is an ancestor of A.
  const descendentCommits = await maximallyDescendentCommits(repository, commitsWithBuilds);

  const ancestorCommits = [...extraParentCommits, ...descendentCommits];
  const visitedCommits = await describeVisitedCommits(deps, git, {
    visitedCommitsWithoutBuilds,
    commitsWithBuilds,
    mergePointCommits,
  });

  return { ancestorCommits, visitedCommits };
}
