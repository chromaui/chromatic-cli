import { FileHash, FilePath, TurboSnapFile } from '../graph';

// The config dir most tests don't care about; only the configDir-specific tests vary it.
export const DEFAULT_CONFIG_DIR = './.storybook';

// Most tests exercise the fallback for graphs without a detected composition root. Tests that need
// a composition root pass one explicitly.
export const NO_GLOBAL_ROOTS = new Set<FilePath>();

// Most graphs have no untraced file; the one suite about the wall passes its subtrees explicitly.
export const NO_UNTRACED = new Set<FilePath>();

// An identity "hash" so a roll-up is readable as the set of paths that went into it, which is what
// makes the contents of the shared `preview` roll-up visible.
export function identity(input: string): string {
  return input;
}

export function makeFiles(graph: Record<FilePath, FilePath[]>): Map<FilePath, TurboSnapFile> {
  return new Map(
    Object.entries(graph).map(([filePath, dependencies]) => [
      filePath,
      { hash: `hash-${filePath}`, dependencies: new Set(dependencies) },
    ])
  );
}

export function makeHashes(filePaths: FilePath[]): Map<FilePath, FileHash> {
  return new Map(filePaths.map((filePath) => [filePath, `hash-${filePath}`]));
}

// The story files of a graph, standing in for the set the caller reads from the stats file.
export function storiesIn(files: Map<FilePath, TurboSnapFile>): Set<FilePath> {
  return new Set([...files.keys()].filter((filePath) => filePath.includes('.stories.')));
}
