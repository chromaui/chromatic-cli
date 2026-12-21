import path from 'path';
import xxHashWasm from 'xxhash-wasm';

import { AbsolutePath, Stats } from '../../../types';
import { rebaseBuildDirectory } from './buildDirectory';
import { FileHash, FilePath, hasContentHash, hashEntryIdentities, TurboSnapFile } from './graph';
import { ManifestInput } from './manifestInput';
import {
  hashOutOfGraphFiles,
  listConfigAndStaticFiles,
  OutOfGraphFiles,
  rollUpOutOfGraphFiles,
} from './outOfGraphFiles';
import { buildRollUpPath, gitRootGlobMatcher, normalizeStatsPath } from './paths';
import { loadPnpRuntime } from './pnpRuntime';
import { ProjectFiles } from './projectFiles';
import { buildSkipRule, SkipReason } from './skippedFiles';
import { readStatsGraph } from './statsGraph';
import { STORYBOOK_VERSION_KEY, StorybookFileKey } from './storybookFileKeys';
import { collectStorybookFiles, FileAttribution } from './storybookFiles';
import { resolveStorybookVersion } from './storybookVersion';
import { hashStorySubtrees } from './storyHashes';
import { locateGraphFiles, TypeStrippingReport } from './typeStripping';

type StorybookVersion = string;

/**
 * The TurboSnap manifest holds the hash of every file in the Storybook project and the dependencies
 * of each file, along with the derived per-story, Storybook-config and whole-Storybook hashes. This
 * is uploaded as a static file to S3 for debugging purposes.
 */
export interface TurboSnapManifest {
  /* The rolled-up hash of the entire Storybook, covering every file located in the manifest. */
  storybookHash: string;
  /**
   * A rolled-up hash for each Storybook-wide category: the `preview` subtree, the `storybookGlobals`
   * roll-up, the `storybookConfigFiles`, `staticFiles` and `externals` out-of-graph sweeps, and the
   * Storybook version (the plain version string, not a hash of it).
   */
  storybookConfigHashes: Map<StorybookFileKey, FileHash | StorybookVersion>;
  /** Rolled-up hash per story file, covering only that story's own transitive subtree. */
  storyFileHashes: Map<FilePath, FileHash>;
  /**
   * Which hashing home each real file landed in (story subtree, preview subtree, or the globals
   * roll-up). A diagnostic record for the S3 manifest; it feeds no hash.
   */
  attribution: FileAttribution;
  /**
   * The per-file detail behind the out-of-graph roll-ups, serialized as the top-level
   * `storybookConfigFiles`, `staticFiles` and `externals` maps.
   */
  outOfGraphFiles: OutOfGraphFiles;
  /**
   * The unpruned graph parsed from `preview-stats.json`, including synthetic transit nodes used by
   * roll-ups. Synthetic nodes are omitted only when the manifest is serialized; files v2 skipped
   * stay, hashed as `SKIPPED_HASH`, so the written graph keeps the edges that run through them.
   */
  files: Map<FilePath, TurboSnapFile>;
  /**
   * The on-disk files, in the graph or swept, that v2 skipped hashing, each with its reason; see
   * `buildSkipRule`. A diagnostic record for the S3 manifest; it feeds no hash.
   */
  skippedFiles: Map<FilePath, SkipReason>;
  /**
   * How TypeScript files were hashed when `CHROMATIC_TURBOSNAP_STRIP_TYPES` asked for their types to
   * be stripped. A diagnostic record for the S3 manifest; it feeds no hash. Unset when not asked.
   */
  typeStripping?: TypeStrippingReport;
}

/**
 * The manifest shape written to disk: the whole-Storybook hash, the per-story hashes, the
 * Storybook-config hashes, and the hash and dependencies of every source file.
 *
 * Note: This is a separate type than TurboSnapManifest because we're writing to a file and need to
 * use JSON-safe types like arrays and objects instead of sets and maps.
 */
interface ManifestFile {
  storybookHash: string;
  storybookConfigHashes: Record<FilePath, FileHash | StorybookVersion>;
  storybookConfigFiles: Record<FilePath, FileHash>;
  staticFiles: Record<FilePath, FileHash>;
  externals: Record<FilePath, FileHash>;
  storyFiles: Record<FilePath, FileHash>;
  attribution: Record<keyof FileAttribution, FilePath[]>;
  files: Record<FilePath, { hash: FileHash; dependencies: FilePath[] }>;
  skippedFiles: Record<FilePath, SkipReason>;
  typeStripping?: TypeStrippingReport;
}

/**
 * Thrown when the stats hold a stories entry we recognize, but no story file on disk relative to the
 * project root. Storybook may have no stories, or it may have been built in another directory than the one the CLI
 * resolves the stats paths from, which the user fixes with `--storybook-base-dir`. Both are the
 * user's, so it is not reported as a CLI bug.
 */
export class StoryFilesNotFoundError extends Error {
  constructor(public readonly projectRoot: string) {
    super(
      `Found no story files in the stats file for the project at ${projectRoot}. The stats file has a stories entry, but no story file on disk under that directory. Storybook may have no stories, or it may have been built in another directory; if so, pass --storybook-base-dir <dir> pointing at it.`
    );
    this.name = 'StoryFilesNotFoundError';
  }
}

/**
 * Thrown when an E2E build has story files that reach no tracked file, as when some or all of a
 * project's Vitest projects run without `chromaticPlugin({ turboSnap: true })`. A change to the code
 * those stories test would not move their hashes, so the user has to fix the configuration; it is
 * not reported as a CLI bug.
 */
export class UninstrumentedStoriesError extends Error {
  constructor(public readonly storyFiles: FilePath[]) {
    const [first, ...rest] = storyFiles;
    const others =
      rest.length === 0 ? '' : ` and ${rest.length} more story file${rest.length === 1 ? '' : 's'}`;
    super(
      `Found no tracked files behind the E2E story file ${first}${others}, so TurboSnap 2.0 cannot tell when a change affects ${rest.length === 0 ? 'it' : 'them'}. For Vitest, make sure you've enabled chromaticPlugin({ turboSnap: true }) in every Vitest project before running tests.`
    );
    this.name = 'UninstrumentedStoriesError';
  }
}

/**
 * The part of `ManifestInput` the `index.json` comparison reads: the index's story files, and where
 * the project and its `--untraced` globs are.
 */
type IndexedStoriesInput = Pick<
  ManifestInput,
  'indexedStoryFiles' | 'projectRoot' | 'gitRoot' | 'untraced' | 'projectFiles'
>;

/**
 * Rolls the graph a stats file describes up into a TurboSnap manifest: the per-story hashes, the
 * Storybook-wide hashes and the whole-Storybook gate. Reading the stats file is
 * `readStatsGraph`'s job; everything here works in canonical paths.
 *
 * @param stats The stats file to parse.
 * @param input Where the project is and what to read it with; see `ManifestInput`.
 *
 * @returns The manifest containing the file hashes, story file hashes, Storybook config file hashes,
 * and Storybook hash.
 *
 * @throws {StoryFilesNotFoundError} When the stats hold a stories entry we recognize, but no story
 * file on disk.
 * @throws {UninstrumentedStoriesError} For an E2E build, when a story file reaches no tracked file,
 * or `index.json` lists a story file the stats lack.
 * @throws {Error} When the stats hold no stories entry we recognize; see the checks below.
 */
export async function buildManifest(
  stats: Stats,
  input: ManifestInput
): Promise<TurboSnapManifest> {
  // A Storybook built in another directory names its files there; see `rebaseBuildDirectory`.
  return buildManifestFromStats(
    rebaseBuildDirectory(
      stats,
      input.statsRoot ?? input.projectRoot,
      input.gitRoot,
      (absolutePath) => input.projectFiles.isFile(absolutePath)
    ),
    input
  );
}

async function buildManifestFromStats(
  stats: Stats,
  input: ManifestInput
): Promise<TurboSnapManifest> {
  // Collect the graph and sweep inputs before asking Git which files are untracked. The sweep reads
  // no dependency, so it goes first and reports a wrong config directory as such.
  const swept = listConfigAndStaticFiles(input);
  // Before anything resolves or reads a dependency, which under Plug'n'Play only its runtime can.
  loadPnpRuntime(stats, input);
  const { graphFiles, hashingInput, typeStripping } = await locateGraphFiles(stats, input);
  const skipRule = await buildSkipRule(input, [
    ...graphFiles.values(),
    ...swept.configTree,
    ...swept.staticTree,
  ]);
  const {
    files,
    hashes,
    storyFiles,
    foundStoriesEntry,
    globalRoots,
    skippedFiles: skippedGraphFiles,
    untracedSubtrees,
  } = await readStatsGraph(stats, hashingInput, skipRule, graphFiles);
  input.log.debug(`Found ${storyFiles.size} story files from preview-stats.json`);
  // An E2E build's story files are generated and usually gitignored, so a story's hash only moves through
  // the tracked files its edges reach. A story with none, as from a Vitest project without
  // chromaticPlugin({ turboSnap: true }), hashes the same on every build, so every story must have one.
  // Checked before the stats are required to hold stories, so a build with no instrumented project,
  // whose stats may hold none, is reported as uninstrumented rather than as missing its stories.
  if (input.e2ePackage) {
    assertEveryStoryReachesSources(files, hashes, skippedGraphFiles, storyFiles, input);
  }
  // The Index compares each story by its key in both builds, so a manifest without story files would
  // look unchanged for every story and recapture nothing.
  if (storyFiles.size === 0) {
    // Without a stories entry we recognize, the builder may name its entry in a way we don't know yet,
    // which is ours to fix. The message leaves out the project root so all projects share one Sentry
    // issue; the root is in the scope's context instead.
    if (!foundStoriesEntry) {
      throw new Error(
        `Found no stories entry TurboSnap recognizes in the stats file, so it cannot tell which modules are story files.`
      );
    }
    throw new StoryFilesNotFoundError(input.projectRoot);
  }
  const hasher = await xxHashWasm();
  const { h64ToString } = hasher;
  // Counted over every on-disk file once, so each roll-up sees the same copies; see buildRollUpPath.
  const rollUpPath = buildRollUpPath(hashes.keys());
  const storyFileHashes = hashStorySubtrees(files, hashes, storyFiles, rollUpPath, hasher);

  const { storybookConfigHashes, attribution } = collectStorybookFiles(
    files,
    hashes,
    storyFiles,
    normalizeStatsPath(input.configDir, input.projectRoot),
    globalRoots,
    untracedSubtrees,
    h64ToString,
    rollUpPath
  );
  input.log.debug(
    `Attributed ${attribution.previewSubtree.size} files to the preview config subtree`
  );
  input.log.debug(
    `Found ${attribution.storybookGlobals.size} files in Storybook globals (files that could impact rendering across the entire Storybook)`
  );

  // Storybook's config directory, static assets and the user's externals are never bundler inputs, so
  // nothing above can see them change. They get their own roll-ups; see rollUpOutOfGraphFiles.
  const { files: outOfGraphFiles, skippedFiles: skippedSweptFiles } = await hashOutOfGraphFiles(
    hashingInput,
    skipRule,
    swept
  );

  // The preview core runtime may not exist in the module graph, so no file hash can see a Storybook
  // upgrade there. Track the version instead; it is a plain string, not a hash. A Storybook project
  // resolves it from the config directory, so it runs after the sweep above has confirmed that
  // directory holds a main config: a wrong config directory is then reported as such instead of as
  // missing dependencies. An E2E build resolves its package from the project root instead.
  storybookConfigHashes.set(STORYBOOK_VERSION_KEY, resolveStorybookVersion(input));

  for (const [key, hash] of rollUpOutOfGraphFiles(outOfGraphFiles, h64ToString)) {
    storybookConfigHashes.set(key, hash);
  }
  input.log.debug(
    `Hashed ${outOfGraphFiles.staticFiles.size} static files in ${input.staticDirs.join(', ')}`
  );
  input.log.debug(
    `Hashed ${outOfGraphFiles.storybookConfigFiles.size} storybook config files in ${input.configDir}`
  );
  input.log.debug(
    `Hashed ${outOfGraphFiles.externals.size} external files from ${input.externals.length} --externals globs`
  );
  const skippedFiles = new Map([...skippedGraphFiles, ...skippedSweptFiles]);
  input.log.debug(
    `Skipped hashing ${skippedFiles.size} files; the manifest's skippedFiles lists each with its reason`
  );

  // The backend's top-level "did Storybook change at all?" gate: the key and hash of every story
  // file plus every `storybookConfigHashes` entry, so additions, removals and renames are all visible
  // before the backend drills into the maps.
  const storybookHash = h64ToString(
    hashEntryIdentities(storyFileHashes) + hashEntryIdentities(storybookConfigHashes)
  );

  return {
    storybookHash,
    storybookConfigHashes,
    storyFileHashes,
    attribution,
    outOfGraphFiles,
    files,
    skippedFiles,
    ...(typeStripping && { typeStripping }),
  };
}

/**
 * Converts the in-memory manifest (which uses Maps and Sets) into the JSON-safe shape written to
 * disk. Shared by writeManifest and the `turbosnap-manifest` CLI command so both emit an identical
 * structure.
 *
 * @param manifest The manifest to serialize.
 *
 * @returns The JSON-safe manifest object.
 */
export function serializeManifest(manifest: TurboSnapManifest): ManifestFile {
  return {
    storybookHash: manifest.storybookHash,
    storybookConfigHashes: sortByKey(Object.fromEntries(manifest.storybookConfigHashes)),
    storybookConfigFiles: sortByKey(
      Object.fromEntries(manifest.outOfGraphFiles.storybookConfigFiles)
    ),
    staticFiles: sortByKey(Object.fromEntries(manifest.outOfGraphFiles.staticFiles)),
    externals: sortByKey(Object.fromEntries(manifest.outOfGraphFiles.externals)),
    storyFiles: sortByKey(Object.fromEntries(manifest.storyFileHashes)),
    attribution: sortByKey(
      Object.fromEntries(
        Object.entries(manifest.attribution).map(([key, filePaths]) => [
          key,
          [...filePaths].sort(comparePaths),
        ])
      )
    ) as ManifestFile['attribution'],
    files: sortByKey(serializeFiles(manifest.files)),
    skippedFiles: sortByKey(Object.fromEntries(manifest.skippedFiles)),
    ...(manifest.typeStripping && { typeStripping: manifest.typeStripping }),
  };
}

/**
 * Serializes the graph without its synthetic nodes: an empty hash means there is no file on disk. A
 * skipped file keeps its sentinel hash and stays: it is a real file that a story can import tracked
 * files through, so the written graph keeps that path visible.
 *
 * @param files The unpruned graph.
 *
 * @returns The graph of real files, each with its hash and the real files it depends on.
 */
function serializeFiles(files: Map<FilePath, TurboSnapFile>): ManifestFile['files'] {
  const isRealFile = (filePath: FilePath) => Boolean(files.get(filePath)?.hash);

  const serialized: ManifestFile['files'] = {};
  for (const [filePath, file] of files) {
    if (!isRealFile(filePath)) continue;
    serialized[filePath] = {
      hash: file.hash,
      dependencies: [...file.dependencies]
        .filter((dependency) => isRealFile(dependency))
        .sort(comparePaths),
    };
  }
  return serialized;
}

/**
 * Checks that every story file reaches a file with a content hash or a file the user untraced.
 * `--untraced` severs edges before this runs, so reaching an untraced file stands in for the edges
 * it cut, and a story file the user untraced is not checked at all: its hash is constant by the
 * user's choice. The story file itself doesn't count: its bytes are generated, even when someone
 * commits them.
 *
 * @param files The graph, with the edges of untraced files already severed.
 * @param hashes The hash of every on-disk file, keyed by canonical path.
 * @param skippedFiles The graph files v2 skipped, with their reasons.
 * @param storyFiles The story files to check.
 * @param input The stories `index.json` lists, which reach nothing when the stats lack them; see
 * `findStoriesMissingFromStats`.
 *
 * @throws {UninstrumentedStoriesError} Naming the story files that reach no tracked file.
 */
function assertEveryStoryReachesSources(
  files: Map<FilePath, TurboSnapFile>,
  hashes: Map<FilePath, FileHash>,
  skippedFiles: Map<FilePath, SkipReason>,
  storyFiles: Set<FilePath>,
  input: IndexedStoriesInput
) {
  const isUntraced = (filePath: FilePath) => skippedFiles.get(filePath) === 'untraced';
  const isSource = (filePath: FilePath) => hasContentHash(hashes, filePath) || isUntraced(filePath);
  const withoutSources = [...storyFiles].filter(
    (storyFile) => !isUntraced(storyFile) && !reachesSource(files, storyFile, isSource)
  );
  // `@chromatic-com/vitest` 1.1.0 ships its reporter's stats as they are, and the reporter records
  // only the Vitest projects with chromaticPlugin({ turboSnap: true }), so another project's stories
  // are in `index.json` but not in the stats.
  withoutSources.push(...findStoriesMissingFromStats(input, storyFiles));
  if (withoutSources.length > 0) {
    throw new UninstrumentedStoriesError(withoutSources);
  }
}

/**
 * Lists the story files `index.json` names that the stats have no story file for. A story file the
 * user untraced is left out, as `assertEveryStoryReachesSources` leaves it out: its hash is constant
 * by the user's choice.
 *
 * @param input The index's story files, and where the project and its `--untraced` globs are.
 * @param storyFiles The story files found in the stats.
 *
 * @returns The missing story files as canonical paths, each once, in index order.
 */
function findStoriesMissingFromStats(
  input: IndexedStoriesInput,
  storyFiles: Set<FilePath>
): FilePath[] {
  const isUntraced = gitRootGlobMatcher(input.gitRoot, input.untraced);
  const missing = new Set<FilePath>();
  for (const importPath of input.indexedStoryFiles ?? []) {
    const filePath = normalizeStatsPath(importPath, input.projectRoot);
    const absolutePath = path.resolve(input.projectRoot, importPath);
    // A story file not on disk under the project root is no sign of missing instrumentation, and
    // most likely of a wrong project root, so it is left to the checks for stats without stories.
    if (storyFiles.has(filePath) || !input.projectFiles.isFile(absolutePath)) continue;
    if (!isUntraced(input.projectFiles.realPath(absolutePath))) missing.add(filePath);
  }
  return [...missing];
}

/**
 * Walks a story file's dependencies until one is a source, so a story that imports its test file
 * stops after one step instead of walking everything the test imports. The story file itself never
 * counts, even when an import cycle leads back to it.
 *
 * @param files The graph.
 * @param storyFile The story file to start from.
 * @param isSource Whether a file counts as a source.
 *
 * @returns Whether any file the story reaches is a source.
 */
function reachesSource(
  files: Map<FilePath, TurboSnapFile>,
  storyFile: FilePath,
  isSource: (filePath: FilePath) => boolean
): boolean {
  const visited = new Set<FilePath>([storyFile]);
  const unvisited = [...(files.get(storyFile)?.dependencies ?? [])];
  while (unvisited.length > 0) {
    const current = unvisited.pop();
    if (current === undefined || visited.has(current)) continue;
    if (isSource(current)) return true;
    visited.add(current);
    unvisited.push(...(files.get(current)?.dependencies ?? []));
  }
  return false;
}

function sortByKey<Value>(record: Record<string, Value>): Record<string, Value> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => comparePaths(a, b)));
}

function comparePaths(a: FilePath, b: FilePath): number {
  return a.localeCompare(b);
}

/**
 * Locates the serialized Manifest inside a Storybook build directory. The Manifest lives in the
 * internal `.chromatic` directory, which is excluded from the build upload and uploaded separately
 * as build metadata.
 *
 * @param sourceDirectory The Storybook build output directory.
 *
 * @returns The absolute Manifest path.
 */
export function getManifestPath(sourceDirectory: string): string {
  return path.join(sourceDirectory, '.chromatic', 'turbosnap-manifest.json');
}

/**
 * Reads the `importPath` of every entry in a built Storybook's `index.json`, for
 * `ManifestInput.indexedStoryFiles`.
 *
 * @param sourceDirectory The Storybook build output directory.
 * @param projectFiles How to read the disk.
 *
 * @returns The import paths, or undefined when the directory has no `index.json`.
 */
export function readIndexedStoryFiles(
  sourceDirectory: AbsolutePath,
  projectFiles: Pick<ProjectFiles, 'isFile' | 'readFile'>
): string[] | undefined {
  const indexPath = path.join(sourceDirectory, 'index.json');
  if (!projectFiles.isFile(indexPath)) return undefined;
  const index = JSON.parse(projectFiles.readFile(indexPath)) as {
    entries?: Record<string, { importPath: string }>;
  };
  return Object.values(index.entries ?? {}).map((entry) => entry.importPath);
}

/**
 * Writes the entire manifest to a file. This is uploaded to S3 for debugging.
 *
 * @param manifest The manifest to write.
 * @param manifestPath The path to write the manifest file to.
 * @param projectFiles How to write the disk.
 */
export function writeManifest(
  manifest: TurboSnapManifest,
  manifestPath: string,
  projectFiles: ProjectFiles
) {
  projectFiles.writeFile(manifestPath, JSON.stringify(serializeManifest(manifest)));
}
