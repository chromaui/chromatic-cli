import gql from 'fake-tag';

import { BaselineBuild, Deps, Git } from '../../types';
import { localBuildsSpecifier } from '../localBuildsSpecifier';

const BaselineCommitsQuery = gql`
  query BaselineCommitsQuery(
    $branch: String!
    $parentCommits: [String!]!
    $localBuilds: LocalBuildsSpecifierInput!
  ) {
    app {
      baselineBuilds(branch: $branch, parentCommits: $parentCommits, localBuilds: $localBuilds) {
        id
        number
        status(legacy: false)
        commit
        committedAt
        uncommittedHash
        isLocalBuild
        changeCount
      }
    }
  }
`;
interface BaselineCommitsQueryResult {
  app: {
    baselineBuilds: BaselineBuild[];
  };
}

export async function getBaselineBuilds(
  deps: Pick<Deps, 'options' | 'client'>,
  { branch, parentCommits, git }: { branch: string; parentCommits: string[]; git: Git }
) {
  const { app } = await deps.client.runQuery<BaselineCommitsQueryResult>(BaselineCommitsQuery, {
    branch,
    parentCommits,
    localBuilds: localBuildsSpecifier(deps, git),
  });
  return app.baselineBuilds;
}
