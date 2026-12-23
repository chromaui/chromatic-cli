export type FilePath = string;
export type FileHash = string;

/**
 * The hash of a real file v2 deliberately did not content-hash; see `buildSkipRule`. It can never
 * collide with a real hash, because xxh64 output is 16 hex characters.
 *
 * A skipped file contributes nothing to any roll-up, not even its path: a generated file is often
 * renamed every build, so its path alone would move the roll-up each time. It stays in the graph so a
 * skipped story file is still a story file and, for an untracked file, so the edges through it
 * survive, which is how a tracked file imported through a generated barrel still rolls up into the
 * story. An untraced file keeps no edges; see `SkipReason`.
 */
export const SKIPPED_HASH: FileHash = '<skipped>';

/**
 * Whether a file has a content hash: it is on disk and v2 did not skip it. Synthetic nodes, which
 * have no entry in `hashes`, and skipped files both fail it.
 */
export function hasContentHash(hashes: Map<FilePath, FileHash>, filePath: FilePath): boolean {
  const hash = hashes.get(filePath);
  return hash !== undefined && hash !== SKIPPED_HASH;
}

export interface TurboSnapFile {
  hash: FileHash;
  dependencies: Set<FilePath>;
}

/**
 * Rolls a set of files up into a single hash, looking each file's content hash up by path. A file v2
 * skipped is left out entirely; see `SKIPPED_HASH`.
 *
 * @param hashes The hash of every on-disk file, keyed by canonical path, or `SKIPPED_HASH` for a file v2 skipped.
 */
export function rollUpFileHashes(
  hashes: Map<FilePath, FileHash>,
  filePaths: Iterable<FilePath>,
  h64ToString: (input: string) => string,
  rollUpPath: (filePath: FilePath) => FilePath
): FileHash {
  const entries = [...filePaths].flatMap((filePath): [FilePath, FileHash][] => {
    const hash = hashes.get(filePath) ?? '';
    return hash === SKIPPED_HASH ? [] : [[rollUpPath(filePath), hash]];
  });
  return rollUpEntryHashes(entries, h64ToString);
}

/**
 * Rolls path/content-hash pairs up into a single hash. Entries are sorted so the result doesn't
 * depend on iteration order.
 *
 * The path is part of each entry, so moving a file moves the roll-up even when its bytes don't: a
 * story file's path can set its title and ID in Storybook, as when `src/Button.stories.tsx` moves
 * to `src/Components/Button.stories.tsx`.
 */
export function rollUpEntryHashes(
  entries: Iterable<[FilePath, FileHash]>,
  h64ToString: (input: string) => string
): FileHash {
  return h64ToString(hashEntryIdentities(entries));
}

/**
 * Encodes a set of key/value pairs as one string, sorted so the result doesn't depend on iteration
 * order.
 */
export function hashEntryIdentities(entries: Iterable<[FilePath, FileHash]>): string {
  return [...entries]
    .map((entry) => hashEntryIdentity(entry))
    .sort()
    .join('');
}

/**
 * Encodes a key and value as a single string. JSON is a self-delimiting encoding: the quotes and
 * brackets bound each side and every path/hash character, so no pair of entries can concatenate into
 * the same string as a different pair, and a change to either side still moves the result.
 */
export function hashEntryIdentity([path, hash]: [FilePath, FileHash]): string {
  return JSON.stringify([path, hash]);
}

/**
 * Walks the dependency graph from a file, collecting it and every file it transitively depends on.
 * The walk neither includes a file in `stopAt` nor walks past it.
 *
 * @returns `dependencies`, with the file and everything it reaches added.
 */
export function collectTransitiveDependencies(
  files: Map<FilePath, TurboSnapFile>,
  filePath: FilePath,
  dependencies = new Set<FilePath>(),
  stopAt = new Set<FilePath>()
) {
  const unvisited: FilePath[] = [filePath];

  while (unvisited.length > 0) {
    const current = unvisited.pop();
    if (current === undefined || dependencies.has(current) || stopAt.has(current)) {
      continue;
    }

    dependencies.add(current);
    unvisited.push(...(files.get(current)?.dependencies ?? []));
  }

  return dependencies;
}
