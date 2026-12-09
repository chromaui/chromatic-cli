import path from 'path';

import { AbsolutePath } from '../../../types';
import { FileHash, FilePath, rollUpEntryHashes } from './graph';
import { ManifestInput } from './manifestInput';
import { gitRootGlobMatcher, isInstalledPackagePath } from './paths';

/**
 * The part of `ManifestInput` hashing a package needs: where paths are anchored, what the user
 * untraced, and the disk.
 */
export type PackageContext = Pick<
  ManifestInput,
  'projectRoot' | 'gitRoot' | 'untraced' | 'projectFiles'
>;

/**
 * The installed package a path lies in: the path up to and including its last
 * `node_modules/<pkg>` (or `node_modules/@scope/pkg`) segment. A path whose last `node_modules`
 * segment leads into a dot directory (`.vite`, `.cache`) or a generated one (`.federation`) is in no
 * package. Works on canonical and folded roll-up paths alike (see `buildRollUpPath`), so a file's
 * package and its package's roll-up name are cut by one rule.
 *
 * @param filePath A canonical or roll-up path.
 *
 * @returns The package's root path, or undefined when the path is in no installed package.
 */
export function installedPackageRoot(filePath: FilePath): FilePath | undefined {
  if (!isInstalledPackagePath(filePath)) return undefined;
  const segments = filePath.split('/');
  const index = segments.lastIndexOf('node_modules');
  const name = segments[index + 1];
  if (index === -1 || !name || name.startsWith('.')) return undefined;
  const end = name.startsWith('@') ? index + 3 : index + 2;
  // The package root itself is a directory, so a file must lie below it.
  if (segments.length <= end) return undefined;
  return segments.slice(0, end).join('/');
}

/**
 * Hashes each installed package by everything it ships: every file under its root except nested
 * `node_modules`, which hold other packages, and except the files the user untraced. The hash names
 * each file by its path inside the package, so it moves when the package's version, contents or
 * patches change, and not when a bundler keeps a different subset of its files.
 *
 * A root that is not a package on disk, or whose real path is not an installed package, such as a
 * workspace package linked into `node_modules`, gets no hash, and the caller rolls its files up one by
 * one as before: a workspace package's sources change without a version bump, and its untracked
 * build output is skipped by the usual rules.
 *
 * @param roots Canonical package roots; see `installedPackageRoot`.
 * @param context Where canonical paths are anchored, what the user untraced, and the disk.
 * @param h64ToString The hash function.
 *
 * @returns The hash of each root that is an installed package on disk.
 */
export async function hashInstalledPackages(
  roots: Iterable<FilePath>,
  context: PackageContext,
  h64ToString: (input: string) => string
): Promise<Map<FilePath, FileHash>> {
  const { projectRoot, projectFiles } = context;
  // Matched on the real path, as `buildSkipRule` matches it. An installed package is never untracked.
  const isUntraced = gitRootGlobMatcher(context.gitRoot, context.untraced);
  const filesByRoot = new Map<FilePath, Map<FilePath, AbsolutePath>>();
  for (const root of roots) {
    const directory = path.resolve(projectRoot, root);
    if (
      !projectFiles.isFile(path.join(directory, 'package.json')) ||
      !isInstalledPackagePath(projectFiles.realPath(directory))
    ) {
      continue;
    }
    const files = new Map<FilePath, AbsolutePath>();
    for (const absolutePath of projectFiles.listTree(directory)) {
      const relativePath = path.relative(directory, absolutePath).split(path.sep).join('/');
      if (relativePath.split('/').includes('node_modules')) continue;
      if (isUntraced(projectFiles.realPath(absolutePath))) continue;
      files.set(relativePath, absolutePath);
    }
    filesByRoot.set(root, files);
  }

  const fileHashes = await projectFiles.hashAll(
    [...filesByRoot.values()].flatMap((files) => [...files.values()])
  );
  return new Map(
    [...filesByRoot].map(([root, files]) => [
      root,
      rollUpEntryHashes(
        [...files].map(([relativePath, absolutePath]) => [relativePath, fileHashes[absolutePath]]),
        h64ToString
      ),
    ])
  );
}
