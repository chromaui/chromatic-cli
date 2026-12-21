import path from 'path';

import { AbsolutePath } from '../../../types';
import { FileHash } from './graph';
import { ProjectFiles } from './projectFiles';
import { TypeStripper } from './typeStripper';

/**
 * A disk described as a value, for the in-memory adapter. Every field is optional, so a suite
 * describes only the part of the disk its assertion turns on.
 */
export interface InMemoryDisk {
  /** Entry names per absolute directory. A path a key exists for is a directory. */
  directories?: Record<AbsolutePath, string[]>;
  /** Content hash per absolute file path. A file with no entry here hashes as `x`. */
  fileHashes?: Record<AbsolutePath, FileHash>;
  /** Installed version per package name, whatever directory it is resolved from. */
  packageVersions?: Record<string, string>;
  /**
   * Installed version per package name, per absolute directory it is resolved from, for a suite
   * whose assertion turns on which directory was asked. A directory with no entry for the package
   * falls through to `packageVersions`.
   */
  packageVersionsByDirectory?: Record<AbsolutePath, Record<string, string>>;
  /**
   * Whether a path has no file on disk. Everything else is a file, which is what keeps a suite from
   * having to list every source file its stats fixture names. The one exception is a `package.json`,
   * which is a file only when its directory lists it: one marks the boundary of a package, so a
   * suite says where the packages are.
   */
  isAbsent?: (absolutePath: AbsolutePath) => boolean;
  /** The absolute paths in the git index, whatever repository root is asked. Empty when unset. */
  trackedFiles?: AbsolutePath[];
  /** Text contents per absolute file path, for `readFile`. A file with no entry here cannot be read. */
  fileContents?: Record<AbsolutePath, string>;
  /** Contents written by `writeFile`, keyed by absolute path, so a suite can read them back. */
  writtenFiles?: Record<AbsolutePath, string>;
  /** Whether git does not track a path. Everything is tracked unless a suite says so. */
  isUntracked?: (absolutePath: AbsolutePath) => boolean;
  /** The project's esbuild, whatever directory it is resolved from. None is installed when unset. */
  typeStripper?: TypeStripper;
}

/**
 * The adapter backed by a disk supplied as a value, so a suite describes its disk instead of mocking
 * `fs`. Symlinks, cycles and unreadable directories are not modelled: those are rules of the real
 * disk, and pinning them against a fake only proves the fake follows them. See projectFiles.test.ts,
 * which pins them against real temporary directories.
 *
 * @param disk The disk to read, read on each call so a test can set it after the adapter is
 * constructed.
 *
 * @returns The in-memory adapter.
 */
export function inMemoryProjectFiles(disk: InMemoryDisk): ProjectFiles {
  function isDirectory(absolutePath: AbsolutePath): boolean {
    return Boolean(disk.directories?.[absolutePath]);
  }

  // A path is a file for the purposes of listing only when its parent directory names it. The
  // "everything else is a file" default is for source files the stats fixture names; applying it here
  // would turn a configured-but-missing static directory into a file.
  function isListedFile(absolutePath: AbsolutePath): boolean {
    return Boolean(
      disk.directories?.[path.dirname(absolutePath)]?.includes(path.basename(absolutePath))
    );
  }

  function isFile(absolutePath: AbsolutePath): boolean {
    if (path.basename(absolutePath) === 'package.json') return isListedFile(absolutePath);
    return !isDirectory(absolutePath) && !disk.isAbsent?.(absolutePath);
  }

  function listTree(absolutePath: AbsolutePath): AbsolutePath[] {
    const entries = disk.directories?.[absolutePath];
    if (!entries) {
      return isListedFile(absolutePath) ? [absolutePath] : [];
    }

    return entries.flatMap((name) => {
      const entryPath = path.join(absolutePath, name);
      return disk.directories?.[entryPath] ? listTree(entryPath) : [entryPath];
    });
  }

  return {
    isFile,
    isDirectory,
    packageVersion: (fromDirectory: AbsolutePath, packageName: string) =>
      disk.packageVersionsByDirectory?.[fromDirectory]?.[packageName] ??
      disk.packageVersions?.[packageName],
    hashAll: async (absolutePaths: AbsolutePath[]) => {
      // The real reader throws for anything it cannot read, so refusing here too keeps the callers'
      // "don't hash a directory" guards honest: a suite that lost one sees this instead of a hash.
      const unreadable = absolutePaths.find((absolutePath) => !isFile(absolutePath));
      if (unreadable) {
        throw new Error(`Could not hash ${unreadable}`);
      }

      return Object.fromEntries(
        absolutePaths.map((absolutePath) => [absolutePath, disk.fileHashes?.[absolutePath] ?? 'x'])
      );
    },
    listTree,
    trackedFiles: async function* () {
      yield* disk.trackedFiles ?? [];
    },
    readFile: (absolutePath: AbsolutePath) => {
      const contents = disk.fileContents?.[absolutePath];
      if (contents === undefined) throw new Error(`Could not read ${absolutePath}`);
      return contents;
    },
    writeFile: (absolutePath: AbsolutePath, contents: string) => {
      disk.writtenFiles ??= {};
      disk.writtenFiles[absolutePath] = contents;
    },
    // Symlinks are not modelled, so every path is already the real one.
    realPath: (absolutePath: AbsolutePath) => absolutePath,
    untrackedPaths: async (realPaths) => {
      const candidates = realPaths && new Set(realPaths);
      return {
        has: (absolutePath) => {
          if (candidates && !candidates.has(absolutePath)) {
            throw new Error(`Untracked lookup outside the file inventory: ${absolutePath}`);
          }
          return disk.isUntracked?.(absolutePath) ?? false;
        },
      };
    },
    typeStripper: () => disk.typeStripper,
  };
}
