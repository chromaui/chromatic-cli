import { DepGraph } from '@snyk/dep-graph';
import fs from 'fs';
import os from 'os';
import pLimit from 'p-limit';
import path from 'path';
import semver from 'semver';

import {
  BaselineCheckoutFailedError,
  copyFileAt,
  getRepositoryRoot,
  pathExistsAt,
  Reference,
} from '../../../git';
import { Stats } from '../../../types';
import { matchesFile } from '../../utilities';
import { TurboSnapV1Input } from '../types';
import { compareBaseline } from './compareBaseline';
import { LockFileMissingError, LockFileUnresolvedError } from './errors';
import { getDependencies, getWorkspaceName } from './getDependencies';
import { getStatsScope } from './getStatsScope';
import { filterChangedPairs, findManifestLockfilePairs } from './manifestLockfilePairs';

const PACKAGE_LOCK = 'package-lock.json';

type LimitFunction = ReturnType<typeof pLimit>;

// Returns the names of the dependencies that changed since any baseline, such as ['react'],
// leaving out changes that can't reach the Storybook (see `keepChangesInScope`).
export const findChangedDependencies = async (ctx: TurboSnapV1Input, stats: Stats) => {
  const { packageMetadataChanges } = ctx.git;

  if (packageMetadataChanges?.length === 0) {
    ctx.log.debug('No package metadata changed found');
    return [];
  }

  ctx.log.debug(
    { packageMetadataChanges },
    `Finding changed dependencies for ${packageMetadataChanges?.length} baselines`
  );

  const rootPath = (await getRepositoryRoot(ctx.repository)) || '';
  const metadataPathPairs = await findManifestLockfilePairs(ctx, rootPath);
  const filteredPathPairs = filterChangedPairs(ctx, metadataPathPairs);
  if (filteredPathPairs.length === 0) {
    return [];
  }

  const packageConcurrency = ctx.env.CHROMATIC_TURBOSNAP_PACKAGE_CONCURRENCY;
  const headDependenciesLimit = pLimit(packageConcurrency);
  const { changesByManifest, headGraphs } = await diffChangedPairs(ctx, {
    rootPath,
    filteredPathPairs,
    headDependenciesLimit,
    baseDependenciesLimit: pLimit(packageConcurrency),
  });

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
 * Compares each changed pair with its baselines.
 *
 * @param ctx The context set when executing the CLI.
 * @param options The pairs to compare and how many to compare at once.
 * @param options.rootPath The absolute repository root.
 * @param options.filteredPathPairs The changed pairs, each with the baselines it changed since.
 * @param options.headDependenciesLimit Limits how many HEAD dependency graphs load at once.
 * @param options.baseDependenciesLimit Limits how many baseline dependency graphs load at once.
 *
 * @returns The names of the changed dependencies of each pair, and each pair's graph at HEAD.
 * Throws the first failure, or an unresolved npm lockfile entry in any pair before it.
 */
async function diffChangedPairs(
  ctx: TurboSnapV1Input,
  {
    rootPath,
    filteredPathPairs,
    headDependenciesLimit,
    baseDependenciesLimit,
  }: {
    rootPath: string;
    filteredPathPairs: ReturnType<typeof filterChangedPairs>;
    headDependenciesLimit: LimitFunction;
    baseDependenciesLimit: LimitFunction;
  }
) {
  // The names of the dependencies that changed in each pair, compared to any baseline.
  const changesByManifest = new Map<string, Set<string>>();
  const headGraphs = new Map<string, DepGraph>();

  const results = await Promise.allSettled(
    filteredPathPairs.map(([manifestPath, lockfilePath, commits]) =>
      headDependenciesLimit(async () => {
        if (!lockfilePath) throw new LockFileMissingError(manifestPath);

        const headDependencies = await getHeadDependencies(ctx, {
          rootPath,
          manifestPath,
          lockfilePath,
        });
        headGraphs.set(manifestPath, headDependencies);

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
  return { changesByManifest, headGraphs };
}

// Loads a pair's dependency graph at HEAD. The npm parser keeps the declared range for a dependency
// it can't resolve, such as a copy npm installs under a workspace rather than hoisting. The range
// stays the same however that copy changes, so it would hide an upgrade. Bail rather than trace
// nothing.
async function getHeadDependencies(
  ctx: TurboSnapV1Input,
  {
    rootPath,
    manifestPath,
    lockfilePath,
  }: { rootPath: string; manifestPath: string; lockfilePath: string }
) {
  const headDependencies = await getDependencies(ctx, {
    rootPath,
    manifestPath,
    lockfilePath,
  });

  ctx.log.debug({ manifestPath, lockfilePath }, `Found HEAD dependencies`);

  if (path.posix.basename(lockfilePath) === PACKAGE_LOCK) {
    const unresolved = headDependencies.getDepPkgs().filter((p) => !semver.valid(p.version));
    if (unresolved.length > 0) {
      ctx.log.debug({ manifestPath, unresolved }, 'Found dependencies with unresolved versions');
      throw new LockFileUnresolvedError(manifestPath, lockfilePath);
    }
  }
  return headDependencies;
}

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
    projectRoot: ctx.storybook.projectRoot,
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

/** Parses a manifest, or returns an empty object when it can't be read or parsed. */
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
 * @returns The package names, or none when the manifest can't be read.
 */
function readDeclaredDependencies(rootPath: string, manifestPath: string) {
  const manifest = readManifest(rootPath, manifestPath);
  return ['dependencies', 'devDependencies', 'optionalDependencies'].flatMap((field) =>
    Object.keys(manifest[field] ?? {})
  );
}
