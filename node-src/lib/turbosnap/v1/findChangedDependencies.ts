import { DepGraph } from '@snyk/dep-graph';
import fs from 'fs';
import os from 'os';
import pLimit from 'p-limit';
import path from 'path';
import semver from 'semver';

import {
  copyFileAt,
  findFilesFromRepositoryRoot,
  getRepositoryRoot,
  pathExistsAt,
  Reference,
} from '../../../git';
import { Stats } from '../../../types';
import { matchesFile, SUPPORTED_LOCK_FILES } from '../../utilities';
import { getStatsProjectRoot } from '../statsPaths';
import { TurboSnapV1Input } from '../types';
import { compareBaseline } from './compareBaseline';
import {
  BaselineCheckoutFailedError,
  LockFileMissingError,
  LockFileUnresolvedError,
} from './errors';
import { getDependencies, getWorkspaceName } from './getDependencies';
import { getStatsScope } from './getStatsScope';

const PACKAGE_JSON = 'package.json';
const PACKAGE_LOCK = 'package-lock.json';

// Yields a list of dependency names which have changed since the baseline.
// E.g. ['react', 'react-dom', '@storybook/react']
// TODO: refactor this function
// eslint-disable-next-line complexity,max-statements
export const findChangedDependencies = async (ctx: TurboSnapV1Input, stats: Stats) => {
  const { packageMetadataChanges } = ctx.git;
  const { untraced = [] } = ctx.options;

  if (packageMetadataChanges?.length === 0) {
    ctx.log.debug('No package metadata changed found');
    return [];
  }

  ctx.log.debug(
    { packageMetadataChanges },
    `Finding changed dependencies for ${packageMetadataChanges?.length} baselines`
  );

  const rootPath = (await getRepositoryRoot(ctx.repository)) || '';

  // List every manifest and lockfile, at the root and in nested packages (monorepos), with one
  // call, since each call reads the whole git index. Paths use forward slashes, even on Windows.
  const metadataFiles =
    (await findFilesFromRepositoryRoot(
      ctx.repository,
      rootPath,
      ...[PACKAGE_JSON, ...SUPPORTED_LOCK_FILES].flatMap((file) => [file, `**/${file}`])
    )) || [];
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
  const metadataPathPairs: [string, string | undefined][] = nestedManifestPaths.map(
    (manifestPath) => [manifestPath, findLockfile(manifestPath)]
  );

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

  // Now filter out any pairs that don't have git changes, or for which the manifest is untraced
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

  // Short circuit
  if (filteredPathPairs.length === 0) {
    return [];
  }

  // The names of the dependencies that changed in each pair, compared to any baseline.
  const changesByManifest = new Map<string, Set<string>>();
  const headGraphs = new Map<string, DepGraph>();

  const packageConcurrency = ctx.env.CHROMATIC_TURBOSNAP_PACKAGE_CONCURRENCY;
  const headDependenciesLimit = pLimit(packageConcurrency);
  const baseDependenciesLimit = pLimit(packageConcurrency);

  const results = await Promise.allSettled(
    filteredPathPairs.map(([manifestPath, lockfilePath, commits]) =>
      headDependenciesLimit(async () => {
        if (!lockfilePath) throw new LockFileMissingError(manifestPath);

        const headDependencies = await getDependencies(ctx, {
          rootPath,
          manifestPath,
          lockfilePath,
        });

        ctx.log.debug({ manifestPath, lockfilePath }, `Found HEAD dependencies`);
        headGraphs.set(manifestPath, headDependencies);

        // The npm parser keeps the declared range for a dependency it can't resolve, such as a copy
        // npm installs under a workspace rather than hoisting. The range stays the same however
        // that copy changes, so it would hide an upgrade. Bail rather than trace nothing.
        if (path.posix.basename(lockfilePath) === PACKAGE_LOCK) {
          const unresolved = headDependencies.getDepPkgs().filter((p) => !semver.valid(p.version));
          if (unresolved.length > 0) {
            ctx.log.debug(
              { manifestPath, unresolved },
              'Found dependencies with unresolved versions'
            );
            throw new LockFileUnresolvedError(manifestPath, lockfilePath);
          }
        }

        // Retrieve the union of dependencies which changed compared to each baseline.
        await Promise.all(
          commits.map((reference) =>
            baseDependenciesLimit(async () => {
              const baselineChanges = await getBaselineChanges(ctx, {
                rootPath,
                reference,
                manifestPath,
                lockfilePath,
                headDependencies,
              });
              const changes = changesByManifest.get(manifestPath) ?? new Set();
              for (const change of baselineChanges) changes.add(change);
              changesByManifest.set(manifestPath, changes);
            })
          )
        );
      })
    )
  );
  // Another pair's failure falls back to package.json, which can't see an npm upgrade that only
  // changes the lockfile, so an unresolved entry in any pair decides first.
  const errors = results.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
  if (errors.length > 0) {
    throw errors.find((error) => error instanceof LockFileUnresolvedError) ?? errors[0];
  }

  const lockfilePaths = new Map(
    metadataPathPairs.map(([manifest, lockfile]) => [manifest, lockfile])
  );
  return keepChangesInScope(ctx, {
    stats,
    rootPath,
    manifestPaths: [...lockfilePaths.keys()],
    changesByManifest,
    // A loaded workspace whose own pair didn't change still has to show which copy it resolves.
    getHeadGraph: (manifestPath) =>
      headGraphs.get(manifestPath) ??
      headDependenciesLimit(() => {
        const lockfilePath = lockfilePaths.get(manifestPath);
        if (!lockfilePath) throw new LockFileMissingError(manifestPath);
        return getDependencies(ctx, { rootPath, manifestPath, lockfilePath });
      }),
  });
};

/**
 * Keeps the dependency changes that can reach the Storybook. A workspace the Storybook loads
 * reports every change. Another workspace's change to a package can't reach the Storybook when a
 * loaded workspace declares that package and so does every loaded workspace whose own files import
 * it, and each of those declaring workspaces resolves it to an exact version: their own pairs
 * report any change to their copies. Otherwise the Storybook may import a
 * hoisted copy, so the change stays. This trusts that a declaring workspace's files get its own
 * copy; a bundler `resolve.alias` or Vite `resolve.dedupe` that points them at another copy isn't
 * visible in the stats.
 *
 * @param ctx The context set when executing the CLI.
 * @param options The changes and what to scope them with.
 * @param options.stats The parsed stats file of the Storybook build.
 * @param options.rootPath The absolute repository root.
 * @param options.manifestPaths Repository-relative paths of every `package.json` in the repository.
 * @param options.changesByManifest The names of the changed dependencies of each changed pair.
 * @param options.getHeadGraph Returns a loaded workspace's dependency graph at HEAD.
 *
 * @returns The distinct names of the changes to keep.
 */
async function keepChangesInScope(
  ctx: TurboSnapV1Input,
  {
    stats,
    rootPath,
    manifestPaths,
    changesByManifest,
    getHeadGraph,
  }: {
    stats: Stats;
    rootPath: string;
    manifestPaths: string[];
    changesByManifest: Map<string, Set<string>>;
    getHeadGraph: (manifestPath: string) => DepGraph | Promise<DepGraph>;
  }
) {
  const { untraced = [] } = ctx.options;
  const scope = getStatsScope(stats, {
    rootPath,
    projectRoot: getStatsProjectRoot(ctx),
    manifestPaths,
  });
  // An untraced manifest's own changes aren't reported, so its declarations cover nothing.
  const declaredBy = new Map(
    [...scope.loadedManifestPaths]
      .filter((manifestPath) => !untraced.some((glob) => matchesFile(glob, manifestPath)))
      .map((manifestPath) => [
        manifestPath,
        new Set(readDeclaredDependencies(rootPath, manifestPath)),
      ])
  );
  const declaredInScope = new Set([...declaredBy.values()].flatMap((declared) => [...declared]));
  const isDeclaredByImporters = (name: string) =>
    declaredInScope.has(name) &&
    !scope.unattributedPackages.has(name) &&
    [...(scope.importersByPackage.get(name) ?? [])].every((importer) =>
      declaredBy.get(importer)?.has(name)
    );

  // A declaring workspace's own pair only reports a change to its copy when its graph resolves
  // that copy to an exact version. When the lockfile parser can't place the copy, such as a copy
  // nested under an npm workspace or one moved by Yarn's root `resolutions`, it falls back to the
  // declared range, which stays the same however the installed copy changes.
  const candidates = new Set(
    [...changesByManifest]
      .filter(([manifestPath]) => !scope.loadedManifestPaths.has(manifestPath))
      .flatMap(([, names]) => [...names].filter((name) => isDeclaredByImporters(name)))
  );
  const resolvedExactly = new Map<string, Set<string>>();
  for (const [manifestPath, declared] of declaredBy) {
    const names = [...candidates].filter((name) => declared.has(name));
    if (names.length === 0) continue;
    const graph = await Promise.resolve(getHeadGraph(manifestPath)).catch(() => undefined);
    resolvedExactly.set(
      manifestPath,
      new Set(graph ? names.filter((name) => isExact(graph, name)) : [])
    );
  }
  const isCovered = (name: string) =>
    candidates.has(name) &&
    [...declaredBy]
      .filter(([, declared]) => declared.has(name))
      .every(([manifestPath]) => resolvedExactly.get(manifestPath)?.has(name));

  const allNames = new Set([...changesByManifest.values()].flatMap((names) => [...names]));
  const keptNames = new Set(
    [...changesByManifest].flatMap(([manifestPath, names]) =>
      [...names].filter((name) => scope.loadedManifestPaths.has(manifestPath) || !isCovered(name))
    )
  );
  ctx.log.debug(
    {
      scopedManifestPaths: [...scope.loadedManifestPaths],
      ignoredDependencyNames: [...allNames].filter((name) => !keptNames.has(name)),
    },
    'Ignoring changes by other workspaces to dependencies the Storybook declares'
  );
  return [...keptNames];
}

/**
 * Finds the dependencies of a manifest/lockfile pair that changed since a baseline. A change means
 * either the version number is different or the dependency was added or removed. A manifest added
 * since the baseline makes everything it installs, and the workspace itself, a change; the tracer
 * then decides which stories that reaches.
 *
 * @param ctx The context set when executing the CLI.
 * @param options The pair and the baseline to compare it with.
 * @param options.rootPath The absolute repository root.
 * @param options.reference The baseline commit.
 * @param options.manifestPath The repository-relative path of the `package.json`.
 * @param options.lockfilePath The repository-relative path of its lockfile.
 * @param options.headDependencies The pair's dependency graph at HEAD.
 *
 * @returns The names of the changed dependencies. Throws when the baseline lockfile, or a manifest
 * that exists at the baseline, can't be checked out, which makes the caller bail.
 */
async function getBaselineChanges(
  ctx: TurboSnapV1Input,
  {
    rootPath,
    reference,
    manifestPath,
    lockfilePath,
    headDependencies,
  }: {
    rootPath: string;
    reference: string;
    manifestPath: string;
    lockfilePath: string;
    headDependencies: DepGraph;
  }
) {
  // Check the baseline pair out into a temporary directory that mirrors the repository layout, so
  // the manifest keeps its position relative to the lockfile.
  const tmpdir = fs.mkdtempSync(path.join(os.tmpdir(), 'chromatic'));
  try {
    const [manifestCheckout, lockfileCheckout] = await Promise.allSettled([
      copyFileAt(ctx.repository, reference, manifestPath, tmpdir),
      copyFileAt(ctx.repository, reference, lockfilePath, tmpdir),
    ]);
    if (manifestCheckout.status === 'rejected') {
      // Only a manifest git confirms is missing counts as added. Any other failure bails. A bail
      // reports the manifest whenever its checkout failed, as it did before added manifests were
      // handled.
      const { reason } = manifestCheckout;
      const isAdded = reason instanceof BaselineCheckoutFailedError && reason.fileMissing;
      if (!isAdded || lockfileCheckout.status === 'rejected') throw reason;
      // A manifest added to a folder that already existed can change what that folder resolves
      // to, which the tracer can't see, so only a new folder counts as an added workspace. When
      // git can't tell, bail rather than guess.
      // The checkouts above already failed for a reference that starts with `-`.
      const directoryExisted = await pathExistsAt(
        ctx.repository,
        Reference.from(reference),
        path.posix.dirname(manifestPath)
      ).catch(() => true);
      if (directoryExisted) throw reason;

      ctx.log.debug({ reference, manifestPath }, 'Workspace was added since the baseline');
      const name = getWorkspaceName(readManifest(rootPath, manifestPath));
      return new Set([
        ...(name ? [name] : []),
        ...headDependencies.getDepPkgs().map(({ name }) => name),
      ]);
    }
    if (lockfileCheckout.status === 'rejected') throw lockfileCheckout.reason;

    const baselineDependencies = await getDependencies(ctx, {
      rootPath: tmpdir,
      manifestPath,
      lockfilePath,
    });
    ctx.log.debug({ reference }, `Found baseline dependencies`);

    return await compareBaseline(headDependencies, baselineDependencies);
  } finally {
    fs.rmSync(tmpdir, { recursive: true, force: true });
  }
}

// Whether every entry the graph returns for a package has an exact version. When the parser can't
// place a copy in the lockfile, it keeps the range the manifest declares instead.
const isExact = (graph: DepGraph, name: string) => {
  const pkgs = graph.getDepPkgs().filter((pkg) => pkg.name === name);
  return pkgs.length > 0 && pkgs.every((pkg) => semver.valid(pkg.version));
};

/**
 * Reads and parses a manifest.
 *
 * @param rootPath The absolute repository root.
 * @param manifestPath The repository-relative path of the `package.json`.
 *
 * @returns The parsed manifest, or an empty object when it can't be read.
 */
function readManifest(rootPath: string, manifestPath: string): Record<string, any> {
  try {
    return JSON.parse(fs.readFileSync(path.join(rootPath, manifestPath), 'utf8'));
  } catch {
    return {};
  }
}

/**
 * Lists the packages a manifest declares as its own dependencies. Peer dependencies are left out,
 * because the copy a peer resolves to belongs to whoever installs it.
 *
 * @param rootPath The absolute repository root.
 * @param manifestPath The repository-relative path of the `package.json`.
 *
 * @returns The package names, or none when the manifest can't be read.
 */
function readDeclaredDependencies(rootPath: string, manifestPath: string) {
  const manifest = readManifest(rootPath, manifestPath);
  return ['dependencies', 'devDependencies', 'optionalDependencies'].flatMap((field) =>
    Object.keys(manifest[field] ?? {})
  );
}
