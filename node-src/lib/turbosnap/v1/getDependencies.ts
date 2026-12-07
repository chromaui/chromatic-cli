import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync } from 'fs';
import os from 'os';
import path from 'path';
import {
  getPnpmLockfileParser,
  parsePnpmProject,
  parsePnpmWorkspaceProject,
} from 'snyk-nodejs-lockfile-parser';
import { inspect } from 'snyk-nodejs-plugin';

import { posix } from '../../posix';
import { BUN_LOCK_FILE, PNPM_LOCK_FILE } from '../../utilities';
import { TurboSnapV1Input } from '../types';
import { LockFileParseFailedError, LockFileSizeExceededError } from './errors';
import { parseBunLockfile } from './parseBunLockfile';

const MAX_LOCK_FILE_SIZE = 10_485_760; // 10 MB

// The same options `snyk-nodejs-plugin` uses when it drives the pnpm parser for us.
const PNPM_PARSE_OPTIONS = {
  includeDevDeps: true,
  includeOptionalDeps: true,
  includePeerDeps: true,
  pruneWithinTopLevelDeps: true,
  strictOutOfSync: false,
};

/**
 * Build the dependency graph for a manifest and the lockfile it is installed from.
 *
 * @param ctx The context set when executing the CLI.
 * @param options Where to find the files.
 * @param options.rootPath The directory the other paths are relative to. Its layout must mirror
 * the repository, because the manifest's position relative to the lockfile identifies it.
 * @param options.manifestPath The path to a `package.json`, relative to `rootPath`.
 * @param options.lockfilePath The path to the lockfile it is installed from, relative to `rootPath`.
 *
 * @returns The dependency graph.
 */
export const getDependencies = async (
  ctx: TurboSnapV1Input,
  {
    rootPath,
    manifestPath,
    lockfilePath,
  }: {
    rootPath: string;
    manifestPath: string;
    lockfilePath: string;
  }
) => {
  const absoluteLockfilePath = path.resolve(rootPath, lockfilePath);
  const absoluteManifestPath = path.resolve(rootPath, manifestPath);

  // We can run into OOM errors if the lock file is too large. Therefore, we bail early and skip
  // lock file parsing because some TurboSnap is better than no TurboSnap.
  ensureLockFileSize(ctx, absoluteLockfilePath);

  try {
    const lockfileName = path.basename(absoluteLockfilePath);
    if (lockfileName === PNPM_LOCK_FILE) {
      return await parsePnpmLockfile(absoluteManifestPath, absoluteLockfilePath);
    }
    if (lockfileName === BUN_LOCK_FILE) {
      return parseBunLockfile(absoluteManifestPath, absoluteLockfilePath);
    }
    return await inspectLockfile(absoluteManifestPath, absoluteLockfilePath);
  } catch (err) {
    ctx.log.debug({ rootPath, manifestPath, lockfilePath }, 'Failed to get dependencies');
    throw err;
  }
};

/**
 * Get a workspace's own package name from its manifest. The parsers name the root of a graph whose
 * manifest has no `name` `package.json`, so the graph root can't stand for the workspace.
 *
 * @param manifest The parsed `package.json`.
 *
 * @returns The name the manifest sets, or undefined when it sets none.
 */
export function getWorkspaceName(manifest: Record<string, any>) {
  return typeof manifest.name === 'string' && manifest.name ? manifest.name : undefined;
}

// `snyk-nodejs-plugin` always resolves a pnpm manifest against the root importer, which leaves
// `catalog:` and `workspace:` specifiers of nested packages unresolved. Drive the parser directly
// so each manifest is resolved against its own importer table.
async function parsePnpmLockfile(absoluteManifestPath: string, absoluteLockfilePath: string) {
  const importer = getImporter(absoluteManifestPath, absoluteLockfilePath);
  try {
    const manifest = readFileSync(absoluteManifestPath, 'utf8');
    const lockfile = readFileSync(absoluteLockfilePath, 'utf8');

    // Parsing the YAML here and again inside the parser below is cheap at our 10 MB cap, and
    // simpler than catching the workspace parser's failure and retrying.
    const isWorkspaceMember = Object.hasOwn(getPnpmLockfileParser(lockfile).importers, importer);

    // The workspace parser throws when the importer has no entry: standalone lockfiles before v9
    // have no importers table, and a `package.json` outside the workspace globs is never
    // installed. Fall back to the single-project parser, which resolves against the root importer
    // when there is one and otherwise keeps the manifest's raw specifiers. That matches how the
    // yarn and npm parsers treat manifests the lockfile can't place, rather than failing.
    return isWorkspaceMember
      ? await parsePnpmWorkspaceProject(manifest, lockfile, PNPM_PARSE_OPTIONS, importer)
      : await parsePnpmProject(manifest, lockfile, PNPM_PARSE_OPTIONS);
  } catch (error) {
    throw new LockFileParseFailedError(absoluteLockfilePath, { cause: error });
  }
}

// The pnpm lockfile keys each workspace package by its directory relative to the lockfile, which
// pnpm calls the importer. `.` when they share a directory. The key always uses forward slashes,
// on every OS, so convert the OS-native relative path into the lockfile's key format.
const getImporter = (manifestPath: string, lockfilePath: string) =>
  posix(path.relative(path.dirname(lockfilePath), path.dirname(manifestPath))) || '.';

async function inspectLockfile(absoluteManifestPath: string, absoluteLockfilePath: string) {
  const tmpdir = mkdtempSync(path.join(os.tmpdir(), 'chromatic'));
  let result: Awaited<ReturnType<typeof inspect>>;
  try {
    // `inspect` ignores the manifest path it is given and reads the `package.json` next to the
    // lockfile, so copy the pair into a directory of their own before handing them over. For
    // baselines this copies files that were just checked out into another temporary directory.
    // That is two small files per baseline, which we accept to keep this function's contract the
    // same for every lockfile type.
    const temporaryLockfilePath = path.join(tmpdir, path.basename(absoluteLockfilePath));
    copyFileSync(absoluteManifestPath, path.join(tmpdir, path.basename(absoluteManifestPath)));
    copyFileSync(absoluteLockfilePath, temporaryLockfilePath);

    result = await inspect(tmpdir, temporaryLockfilePath, {
      dev: true, // Include dev dependencies
      strictOutOfSync: false, // Don't throw an error if the lock file is out of sync
    });
  } catch (error) {
    throw new LockFileParseFailedError(absoluteLockfilePath, { cause: error });
  } finally {
    rmSync(tmpdir, { recursive: true, force: true });
  }

  if (result.scannedProjects.length !== 1 || !result.scannedProjects[0].depGraph) {
    throw new LockFileParseFailedError(absoluteLockfilePath);
  }

  return result.scannedProjects[0].depGraph;
}

function ensureLockFileSize(ctx: TurboSnapV1Input, fullPath: string) {
  const maxLockFileSize =
    Number.parseInt(process.env.MAX_LOCK_FILE_SIZE ?? '') || MAX_LOCK_FILE_SIZE;

  const stats = statSync(fullPath);
  if (stats.size > maxLockFileSize) {
    ctx.log.warn({ fullPath }, 'Lock file too large to parse, skipping');
    throw new LockFileSizeExceededError(fullPath, stats.size);
  }
}
