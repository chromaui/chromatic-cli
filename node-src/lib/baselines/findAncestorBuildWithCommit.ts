import gql from 'fake-tag';

import { commitExists, Sha } from '../../git';
import { Deps } from '../../types';
import { isNetworkError, NetworkError, ReplacementFailedError } from '../turbosnap/v1/errors';

const AncestorBuildsQuery = gql`
  query AncestorBuildsQuery($buildNumber: Int!, $skip: Int!, $limit: Int!) {
    app {
      build(number: $buildNumber) {
        ancestorBuilds(skip: $skip, limit: $limit) {
          id
          number
          commit
          uncommittedHash
          isLocalBuild
        }
      }
    }
  }
`;

export interface AncestorBuildsQueryResult {
  app: {
    build: {
      ancestorBuilds: {
        id: string;
        number: number;
        commit: string;
        uncommittedHash: string;
        isLocalBuild: boolean;
      }[];
    };
  };
}

/**
 * Find an ancestor build to stand in for TurboSnap when a build's commit is gone from the
 * repository (as after a rebase and force-push) or was a local build with uncommitted changes.
 *
 * The index's `Build.ancestorBuilds` walks build ancestry breadth-first, newest first within each
 * step back, so the first one whose commit this repository has, and that isn't a local build with
 * uncommitted changes, is the fewest builds back in Chromatic's history. Each query asks for up to
 * `page` builds, and the search stops after `limit` builds in all.
 */
export async function findAncestorBuildWithCommit(
  deps: Pick<Deps, 'client' | 'repository'>,
  buildNumber: number,
  { page = 10, limit = 80 } = {}
): Promise<AncestorBuildsQueryResult['app']['build']['ancestorBuilds'][0] | undefined> {
  let skip = 0;
  while (skip < limit) {
    let app: AncestorBuildsQueryResult['app'];
    try {
      ({ app } = await deps.client.runQuery<AncestorBuildsQueryResult>(AncestorBuildsQuery, {
        buildNumber,
        skip,
        limit: Math.min(page, limit - skip),
      }));
    } catch (error) {
      if (isNetworkError(error)) {
        throw new NetworkError({ cause: error });
      }
      throw new ReplacementFailedError({ cause: error });
    }

    const results = await Promise.all(
      app.build.ancestorBuilds.map(async (build) => {
        const commit = Sha.parse(build.commit);
        const exists = !!commit && (await commitExists(deps.repository, commit));
        return [build, exists] as const;
      })
    );
    const result = results.find(
      ([build, exists]) => !(build.isLocalBuild && build.uncommittedHash) && exists
    );

    if (result) return result[0];

    if (results.length < page) return;

    skip += page;
  }
  return;
}
