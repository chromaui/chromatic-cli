import { AbsolutePath, Module, Stats } from '../../../types';
import { moduleFileNames } from '../statsPaths';
import {
  collectTransitiveDependencies,
  FileHash,
  FilePath,
  SKIPPED_HASH,
  TurboSnapFile,
} from './graph';
import { ManifestInput } from './manifestInput';
import {
  canonicalFileNames,
  canonicalImporters,
  foldStatsId,
  isSyntheticFile,
  ModuleKeyOf,
  moduleKeys,
  normalizeStatsPath,
  resolveStatsPath,
  StatsRoots,
} from './paths';
import { ProjectFiles } from './projectFiles';
import { partitionSkipped, SkipReason, SkipRule } from './skippedFiles';
import { CONFIG_ENTRY_FILES, detectStoryFiles } from './storyDetection';

/** The part of `ManifestInput` reading the stats file needs: the two roots and the disk. */
export type StatsContext = Pick<ManifestInput, 'projectRoot' | 'statsRoot' | 'projectFiles'>;

/**
 * What the builder's stats file says it emitted, read into one canonical graph. Builder spellings —
 * webpack, rspack and Vite each name the same file differently — stop mattering at this value; every
 * roll-up downstream sees canonical paths only.
 *
 * The graph is *unpruned*: synthetic nodes with no file on disk (require-context globs, externals,
 * virtual modules) are still members, because they are members of the subtrees the roll-ups walk.
 * `serializeManifest` filters them only when the manifest is written. Files v2 skips are
 * members too, hashed as `SKIPPED_HASH`, which is what tells them apart from synthetic nodes.
 */
export interface StatsGraph {
  /** Every module path, with its content hash and the paths it depends on. */
  files: Map<FilePath, TurboSnapFile>;
  /**
   * An entry for every on-disk file, keyed by canonical path: its content hash, or
   * `SKIPPED_HASH` when v2 skipped the file (see `buildSkipRule`). A missing entry
   * means there is no file on disk.
   */
  hashes: Map<FilePath, FileHash>;
  /** The on-disk files v2 skipped hashing, keyed by canonical path, each with its reason. */
  skippedFiles: Map<FilePath, SkipReason>;
  /**
   * The untraced files and every path they imported, directly or through further imports, before
   * their edges were severed. A file reached only this way is untraced by inheritance: it is in no
   * story's subtree, and the globals fallback must not adopt it either, or an edit behind the wall
   * would recapture every story instead of none; see `collectStorybookFiles`.
   */
  untracedSubtrees: Set<FilePath>;
  /** The canonical paths the builder's entries identify as story files. */
  storyFiles: Set<FilePath>;
  /** Whether the stats hold a stories entry we recognize; see `detectStoryFiles`. */
  foundStoriesEntry: boolean;
  /**
   * Known builder-generated modules that load preview annotations for every story. The paths are
   * canonical and include only roots present in this graph; see `detectGlobalRoots`.
   */
  globalRoots: Set<FilePath>;
}

// Vite uses virtual composition roots instead of `storybook-config-entry.js`. Storybook 8 and 9
// load annotations from `vite-app.js`; Storybook 10 loads them through `project-annotations.js`.
// Include both the raw virtual IDs and the resolved IDs that begin with `/virtual:`.
//
// Storybook 10.3.0 up to the release that includes storybookjs/storybook#36345 omits
// `project-annotations.js` and its edges from the stats. There, the globals fallback can still find
// a disconnected annotation, but not one that a story also imports; the graph contains no evidence
// that the file is global.
const VITE_COMPOSITION_ROOTS = new Set([
  '/virtual:/@storybook/builder-vite/vite-app.js',
  'virtual:@storybook/builder-vite/vite-app.js',
  '/virtual:/@storybook/builder-vite/project-annotations.js',
  'virtual:@storybook/builder-vite/project-annotations.js',
]);

/**
 * Reads a stats file into the graph the manifest rolls up: what each module is, what it depends on,
 * what it hashes to and which modules are story files.
 *
 * Locating files on disk happens here rather than in the caller because story detection depends on
 * it: telling a story file apart from a require-context glob is asking whether there is a real file
 * on disk. Hashing follows from the same lookup.
 *
 * @param stats The stats file to parse.
 * @param context The context the stats file was built in, which is needed to resolve module paths to
 * absolute files; see `StatsContext`.
 * @param skipRule Which on-disk files to leave unhashed; see `buildSkipRule`.
 * @param onDiskFiles The graph's files on disk, from `locateOnDiskFiles`; the same inventory
 * the skip rule was built from.
 *
 * @returns The unpruned graph; see `StatsGraph`.
 */
export async function readStatsGraph(
  stats: Stats,
  context: StatsContext,
  skipRule: SkipRule,
  onDiskFiles: Map<FilePath, AbsolutePath>
): Promise<StatsGraph> {
  const { projectRoot, statsRoot = projectRoot, projectFiles } = context;
  const roots = { projectRoot, statsRoot };
  const { hashes, skippedFiles } = await hashOnDiskFiles(onDiskFiles, skipRule, projectFiles);

  // Story detection sees every file on disk, skipped or not: a generated story file is still a
  // story file, so its stories keep a hash that moves with the tracked files they import.
  const keyOf = moduleKeys(stats, roots);
  const { storyFiles, foundStoriesEntry } = detectStoryFiles(
    { ...roots, onDiskFiles, keyOf },
    stats
  );

  const droppedFiles = findDroppedFiles(stats, roots);
  const files = new Map<FilePath, TurboSnapFile>();
  for (const module of stats.modules) {
    // A module may bundle several real files (webpack/rspack module concatenation), so resolve its
    // canonical file paths, root first. Modules with no usable name (e.g. externals) are skipped.
    const fileNames = canonicalFileNames(module, roots);
    if (fileNames.length === 0) continue;
    const [sourceFilePath, ...concatenated] = fileNames;

    // Canonicalised so a dependency edge names the same key wherever the builder spells it.
    const importers = liveImporters(module, sourceFilePath, droppedFiles, keyOf);

    linkConcatenatedFiles(files, sourceFilePath, concatenated, hashes);

    for (const importer of importers) {
      // Folding can make the importer and the imported the same file (Foo.vue importing its own
      // script block): a self-edge carries no information and would survive serialization.
      if (importer === sourceFilePath) continue;
      ensureFile(files, importer, hashes).dependencies.add(sourceFilePath);
    }
  }

  const untracedSubtrees = wallOffUntracedFiles(files, skippedFiles);

  return {
    files,
    hashes,
    storyFiles,
    foundStoriesEntry,
    globalRoots: detectGlobalRoots(files, keyOf),
    skippedFiles,
    untracedSubtrees,
  };
}

/**
 * The files webpack dropped from the build: files whose every module has no id and sits in no
 * concatenated module. With `sideEffects` declared, a barrel that only re-exports is one of them;
 * webpack then links each story straight to the members it uses and marks the barrel's own imports
 * inactive. Production builds also list each concatenated file on its own with no id, and a
 * `?query` request can give a built file a second, dropped module, so those files are left out.
 * A builder that omits `id` instead of writing `null` (rspack) drops nothing here, so its barrels
 * keep every edge, as before.
 *
 * @param stats The stats file.
 * @param roots The roots to anchor against. See `StatsRoots`.
 *
 * @returns The canonical root paths of the dropped modules.
 */
function findDroppedFiles(stats: Stats, roots: StatsRoots): Set<FilePath> {
  const builtFiles = new Set(
    stats.modules
      .filter((module) => module.id !== null || module.modules?.length)
      .flatMap((module) => canonicalFileNames(module, roots))
  );
  return new Set(
    stats.modules
      .filter((module) => module.id === null && !module.modules?.length)
      .flatMap((module) => canonicalFileNames(module, roots).slice(0, 1))
      .filter((file) => !builtFiles.has(file))
  );
}

/**
 * The importers of a module that become dependency edges. An importer webpack dropped is not in the
 * build, so its imports of a module still in the build reach no story through it; when every reason
 * it gives is inactive, its edge is cut, and the stories reach the module through the direct edges webpack adds.
 * An edge between two dropped modules stays: a file only a dropped barrel imports keeps rolling up
 * into the stories that import the barrel, instead of falling to the globals hash.
 *
 * @param module The stats module.
 * @param sourceFilePath The canonical path of the module's root file.
 * @param droppedFiles The files of the modules webpack dropped; see `findDroppedFiles`.
 * @param keyOf The module keys of the stats file; see `moduleKeys`.
 *
 * @returns The canonical importer paths to link.
 */
function liveImporters(
  module: Module,
  sourceFilePath: FilePath,
  droppedFiles: Set<FilePath>,
  keyOf: ModuleKeyOf
): FilePath[] {
  const importers = canonicalImporters(module, keyOf);
  if (droppedFiles.has(sourceFilePath)) return importers;
  const activeImporters = new Set(
    canonicalImporters(
      { reasons: module.reasons?.filter((reason) => reason.active !== false) },
      keyOf
    )
  );
  return importers.filter(
    (importer) => !droppedFiles.has(importer) || activeImporters.has(importer)
  );
}

/**
 * Severs the dependency edges of every untraced file, making it the wall v1 makes it: v1 stops its
 * trace at an untraced importer, which is what the documented recipes rely on, untracing a barrel to
 * untrace what it re-exports and untracing a global decorator to untrace the utilities it imports.
 * The node itself stays, so an untraced story file is still a story file and an importer's edge to
 * it is still recorded. An untracked file keeps its edges; see `SkipReason`.
 *
 * @param files The graph, mutated in place.
 * @param skippedFiles The skipped files with their reasons, keyed by canonical path.
 *
 * @returns The untraced files and everything the severed edges led to; see
 * `StatsGraph.untracedSubtrees`.
 */
function wallOffUntracedFiles(
  files: Map<FilePath, TurboSnapFile>,
  skippedFiles: Map<FilePath, SkipReason>
): Set<FilePath> {
  const untracedFiles = [...skippedFiles]
    .filter(([, reason]) => reason === 'untraced')
    .map(([filePath]) => filePath);

  const subtrees = new Set<FilePath>();
  for (const filePath of untracedFiles) {
    collectTransitiveDependencies(files, filePath, subtrees);
  }
  for (const filePath of untracedFiles) {
    files.get(filePath)?.dependencies.clear();
  }
  return subtrees;
}

/**
 * Finds known builder-generated modules that load preview annotations for every story. Walking from
 * these roots identifies global files by reachability instead of by filename: an annotation can live
 * anywhere, and an unrelated story dependency can also be named `preview.ts`.
 *
 * Only known root names qualify. Other synthetic modules do not necessarily affect every story.
 *
 * @param files The unpruned canonical graph. Composition roots are usually synthetic and therefore
 * absent from the content hashes, but they are retained in this graph.
 * @param keyOf The module keys of the stats file, which name each builder-specific module by the
 * same key as its graph node; see `moduleKeys`.
 *
 * @returns The canonical paths of the global composition roots present in the graph.
 */
function detectGlobalRoots(files: Map<FilePath, TurboSnapFile>, keyOf: ModuleKeyOf): Set<FilePath> {
  // The config entry loads the preview annotations on webpack/rspack, so it is a global root here
  // as well as the locator of the story require-context in story detection. The Vite roots load
  // preview annotations only, so they stay out of story detection and the two sets are not merged.
  //
  // Look the known builder-specific names up as the keys of the modules the stats give them, which
  // is what the graph keys them by, even when Storybook was built outside the project.
  const known = [...CONFIG_ENTRY_FILES, ...VITE_COMPOSITION_ROOTS].map((name) => keyOf(name));
  return new Set(known.filter((filePath) => files.has(filePath)));
}

/**
 * Records the internal edges of a concatenated module: webpack/rspack bundle several real files into
 * one module, so the other files become dependencies of the concatenation root. Each of them also gets
 * an entry of its own, so no dependency reference names a file the serialized graph omits.
 *
 * @param files The map of files to their hashes and dependencies, mutated in place.
 * @param rootPath The canonical path of the concatenation root.
 * @param concatenated The canonical paths of the other files bundled into the same module.
 * @param hashes The hash of every on-disk file, keyed by canonical path, or `SKIPPED_HASH` for a file v2 skipped.
 */
function linkConcatenatedFiles(
  files: Map<FilePath, TurboSnapFile>,
  rootPath: FilePath,
  concatenated: FilePath[],
  hashes: Map<FilePath, FileHash>
) {
  const rootFile = ensureFile(files, rootPath, hashes);
  for (const dependency of concatenated) {
    // A member may fold onto the root (the root names the block, a member its NUL proxy): skip the
    // self-edge the same way the importer linking does.
    if (dependency === rootPath) continue;
    rootFile.dependencies.add(dependency);
    ensureFile(files, dependency, hashes);
  }
}

/**
 * Gets the graph entry for a file, creating it (seeded with the file's content hash) if absent.
 *
 * @param files The map of files to their hashes and dependencies.
 * @param filePath The file to get or create an entry for.
 * @param hashes The hash of every on-disk file, keyed by canonical path, or `SKIPPED_HASH` for a file v2 skipped.
 *
 * @returns The file's graph entry.
 */
function ensureFile(
  files: Map<FilePath, TurboSnapFile>,
  filePath: FilePath,
  hashes: Map<FilePath, FileHash>
): TurboSnapFile {
  let file = files.get(filePath);
  if (!file) {
    file = { hash: hashes.get(filePath) ?? '', dependencies: new Set() };
    files.set(filePath, file);
  }
  return file;
}

/**
 * Resolves a stats module path to the absolute on-disk file to hash, or undefined when there is
 * nothing hashable there.
 *
 * Synthetic modules (e.g. Vite's `virtual:` entries and inline `data:` URLs) have no on-disk
 * location. Skipping them is stats policy, which is why it is asked here rather than of the disk.
 * Beyond that, only a regular file is hashable, and what counts as one is the module's rule; see
 * `ProjectFiles.isFile`. Skipping a name with no file loses no evidence, because such a name is
 * never a source file and so can never be edited as one.
 *
 * @param id The folded stats id; see `foldStatsId`.
 * @param statsRoot The directory relative stats paths are named from.
 * @param projectFiles How to read the disk.
 *
 * @returns The absolute path to hash, or undefined if there is no hashable file.
 */
function hashableAbsolutePath(
  id: FilePath,
  statsRoot: string,
  projectFiles: ProjectFiles
): string | undefined {
  if (isSyntheticFile(id)) return undefined;
  const absolutePath = resolveStatsPath(id, statsRoot);
  return projectFiles.isFile(absolutePath) ? absolutePath : undefined;
}

/**
 * Finds the file on disk behind every path the stats file names, keyed by canonical path.
 *
 * @param stats The stats file to parse.
 * @param context The roots and disk for this build.
 *
 * @returns The absolute on-disk path of each hashable file, keyed by its canonical path.
 */
export function locateOnDiskFiles(
  stats: Stats,
  context: StatsContext
): Map<FilePath, AbsolutePath> {
  const { projectRoot, statsRoot = projectRoot, projectFiles } = context;
  // Collect every referenced stats id once, folded onto the file it stands for and expanded into
  // concatenated real files, skipping importers with a null moduleName. Folding at insertion makes
  // the dedupe canonical: every spelling of one file stats the disk and keys the node once.
  const fileIds = new Set<FilePath>();
  for (const module of stats.modules) {
    for (const name of moduleFileNames(module)) {
      fileIds.add(foldStatsId(name));
    }
    // Folded rather than keyed through `moduleKeys` on purpose: when `nameForCondition` names a match
    // resource's alias, its node is keyed by the resource before `!=!`, and only this fold keeps the
    // file after it hashed.
    for (const reason of module.reasons ?? []) {
      if (reason.moduleName) fileIds.add(foldStatsId(reason.moduleName));
    }
  }

  const onDiskFiles = new Map<FilePath, AbsolutePath>();
  for (const id of fileIds) {
    const absolutePath = hashableAbsolutePath(id, statsRoot, projectFiles);
    if (absolutePath) {
      onDiskFiles.set(normalizeStatsPath(id, projectRoot, statsRoot), absolutePath);
    }
  }
  return onDiskFiles;
}

/**
 * Hashes every on-disk file, keyed by canonical path. A file v2 skips gets `SKIPPED_HASH` in
 * place of a content hash, so the one invariant the graph relies on, an entry per on-disk file, is
 * established where the skip is decided rather than by every caller.
 *
 * @param onDiskFiles The absolute path of each on-disk file, keyed by canonical path.
 * @param skipRule Which files to skip; see `buildSkipRule`.
 * @param projectFiles How to read the disk.
 *
 * @returns The hash of every on-disk file, and the skipped files with their reasons, both keyed by
 * canonical path.
 */
async function hashOnDiskFiles(
  onDiskFiles: Map<FilePath, AbsolutePath>,
  skipRule: SkipRule,
  projectFiles: ProjectFiles
): Promise<{ hashes: Map<FilePath, FileHash>; skippedFiles: Map<FilePath, SkipReason> }> {
  const { hashable, skipped } = partitionSkipped(onDiskFiles.values(), skipRule);
  const fileHashes = await projectFiles.hashAll(hashable);

  const hashes = new Map<FilePath, FileHash>();
  const skippedFiles = new Map<FilePath, SkipReason>();
  for (const [filePath, absolutePath] of onDiskFiles) {
    const reason = skipped.get(absolutePath);
    if (reason === undefined) {
      hashes.set(filePath, fileHashes[absolutePath]);
    } else {
      hashes.set(filePath, SKIPPED_HASH);
      skippedFiles.set(filePath, reason);
    }
  }
  return { hashes, skippedFiles };
}
