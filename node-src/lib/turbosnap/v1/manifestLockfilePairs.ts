import path from 'path';

import { findFilesFromRepositoryRoot } from '../../../git';
import { matchesFile, SUPPORTED_LOCK_FILES } from '../../utilities';
import { TurboSnapV1Input } from '../types';

const PACKAGE_JSON = 'package.json';

type ManifestLockfilePair = [manifestPath: string, lockfilePath: string | undefined];

/**
 * Pairs every manifest in the repository with its lockfile, the root pair first.
 *
 * @param ctx The context set when executing the CLI.
 * @param rootPath The absolute repository root.
 *
 * @returns Each manifest's repository-relative path with its lockfile's, or `undefined` for a nested
 * manifest with no lockfile in its own directory or above it.
 */
export async function findManifestLockfilePairs(ctx: TurboSnapV1Input, rootPath: string) {
  // List every manifest and lockfile, at the root and in nested packages (monorepos), with one
  // call, since each call reads the whole git index. Paths use forward slashes, even on Windows.
  const metadataFiles = await findFilesFromRepositoryRoot(
    ctx.repository,
    rootPath,
    ...[PACKAGE_JSON, ...SUPPORTED_LOCK_FILES].flatMap((file) => [file, `**/${file}`])
  );
  const { rootManifestPath, nestedManifestPaths, lockfilesByDirectory } =
    sortMetadataFiles(metadataFiles);

  const rootLockfilePath = lockfilesByDirectory.get('.');
  if (!rootManifestPath || !rootLockfilePath) {
    ctx.log.debug(
      { rootPath, rootManifestPath, rootLockfilePath },
      'No manifest or lockfile found at the root of the repository'
    );
  }

  ctx.log.debug({ rootPath, rootManifestPath, rootLockfilePath }, `Found manifest and lockfile`);
  ctx.log.debug({ nestedManifestPaths: nestedManifestPaths.length }, 'Found nested manifest paths');

  // Pair each manifest with the nearest lockfile in its own directory or above it. In the default
  // layouts that is the workspace root's lockfile, even when that root isn't the repository root;
  // settings that move the lockfile, such as pnpm's `lockfileDir`, aren't read. With none up to the
  // repository root, there is no lockfile, and we throw below if this manifest changed.
  const findLockfile = (manifestPath: string) => {
    let directory = path.posix.dirname(manifestPath);
    while (!lockfilesByDirectory.has(directory) && directory !== '.') {
      directory = path.posix.dirname(directory);
    }
    return lockfilesByDirectory.get(directory);
  };
  const metadataPathPairs: ManifestLockfilePair[] = nestedManifestPaths.map((manifestPath) => [
    manifestPath,
    findLockfile(manifestPath),
  ]);

  if (rootManifestPath && rootLockfilePath) {
    metadataPathPairs.unshift([rootManifestPath, rootLockfilePath]);
  } else if (metadataPathPairs.length === 0) {
    throw new Error(
      `Could not find any pairs of ${PACKAGE_JSON} + ${SUPPORTED_LOCK_FILES.join(' / ')}`
    );
  }

  ctx.log.debug(
    { pathPairs: metadataPathPairs },
    `Found ${metadataPathPairs.length} manifest/lockfile pairs to check`
  );
  return metadataPathPairs;
}

function sortMetadataFiles(metadataFiles: string[]) {
  let rootManifestPath: string | undefined;
  const nestedManifestPaths: string[] = [];
  const lockfilesByDirectory = new Map<string, string>();
  for (const file of metadataFiles) {
    const dirname = path.posix.dirname(file);
    if (file === PACKAGE_JSON) {
      rootManifestPath = file;
    } else if (path.posix.basename(file) === PACKAGE_JSON) {
      nestedManifestPaths.push(file);
    } else if (!lockfilesByDirectory.has(dirname)) {
      // `git ls-files` prints paths in index order, so this prefers package-lock.json, then
      // pnpm-lock.yaml, then yarn.lock, as a lookup of one directory's lockfiles would.
      lockfilesByDirectory.set(dirname, file);
    }
  }
  return { rootManifestPath, nestedManifestPaths, lockfilesByDirectory };
}

// Keeps the pairs that changed since a baseline, with those baselines, unless `--untraced` matches
// the manifest.
export function filterChangedPairs(
  ctx: TurboSnapV1Input,
  metadataPathPairs: ManifestLockfilePair[]
) {
  const { packageMetadataChanges } = ctx.git;
  const { untraced = [] } = ctx.options;
  const filteredPathPairs = metadataPathPairs
    .map(([manifestPath, lockfilePath]) => {
      const commits = packageMetadataChanges
        ?.filter(({ changedFiles }) =>
          changedFiles.some((file) => file === lockfilePath || file === manifestPath)
        )
        .map(({ commit }) => commit);

      return [manifestPath, lockfilePath, [...new Set(commits)]] as const;
    })
    .filter(
      ([manifestPath, , commits]) =>
        !untraced.some((glob) => matchesFile(glob, manifestPath)) && commits.length > 0
    );

  ctx.log.debug(
    { filteredPathPairs },
    `Found ${filteredPathPairs.length} manifest/lockfile pairs to diff`
  );
  return filteredPathPairs;
}
