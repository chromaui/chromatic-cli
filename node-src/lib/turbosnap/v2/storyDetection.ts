import { Stats } from '../../../types';
import { isNodeModulesPath } from '../statsPaths';
import { FilePath } from './graph';
import {
  canonicalImporters,
  isContextName,
  LAZY_CONTEXT_MARKER,
  ModuleKeyOf,
  rootFilePath,
  StatsRoots,
} from './paths';

/**
 * Whether a canonical path has a real file on disk. You can use things that adhere to this
 * interface such as `Map` or `Set`.
 */
interface OnDiskFiles {
  has(filePath: FilePath): boolean;
}

/**
 * What story detection needs to resolve stats paths and tell real files apart from the
 * require-context glob.
 */
interface StoryDetectionContext extends StatsRoots {
  onDiskFiles: OnDiskFiles;
  // The stats file's module keys, shared with the graph so both read one lookup; see `moduleKeys`.
  keyOf: ModuleKeyOf;
}

// The Vite builder's generated stories entry, under both spellings it has in the stats.
export const VITE_STORIES_ENTRY_FILES = new Set([
  '/virtual:/@storybook/builder-vite/storybook-stories.js',
  'virtual:@storybook/builder-vite/storybook-stories.js',
]);

// Generated entry points that import all story files. We use this to determine if a file is a story
// file because they may not always be *.stories.* files because it's configurable.
const STORIES_ENTRY_FILES = new Set([
  // v6 store (SB <= 6.3)
  './generated-stories-entry.js',
  // v6 store with .cjs extension (SB 6.5)
  './generated-stories-entry.cjs',
  // v7 store (SB >= 6.4)
  './storybook-stories.js',
  ...VITE_STORIES_ENTRY_FILES,
  // rspack builder
  './node_modules/.cache/storybook/default/dev-server/storybook-stories.js',
  './node_modules/.cache/storybook-rsbuild-builder/storybook-stories.js',
]);

// Config entry files import the story require-context. They import non-story files too (e.g.
// `.storybook/preview.ts`), so they only help locate the context — they are not treated as direct
// story importers.
export const CONFIG_ENTRY_FILES = new Set([
  './storybook-config-entry.js',
  './node_modules/.cache/storybook-rsbuild-builder/storybook-config-entry.js',
  './node_modules/.cache/storybook/storybook-rsbuild-builder/storybook-config-entry.js',
]);

// Webpack/rspack name a module the bundle does not own `external "<request>"` (e.g. Storybook's
// preview runtime globals). It has no on-disk file and imports nothing.
const EXTERNAL_MODULE = /^external "/;

/**
 * Detects which modules in the stats are story files.
 *
 * @returns The canonical paths of the story files, and whether the stats hold a stories entry we
 * recognize, even one that imports nothing, or a module that a recognized story importer imports.
 * The caller uses it to tell stats whose story imports don't resolve to files, or a Storybook with no
 * stories, from stats with no entry we recognize.
 */
export function detectStoryFiles(
  context: StoryDetectionContext,
  stats: Stats
): { storyFiles: Set<FilePath>; foundStoriesEntry: boolean } {
  const modules = processModules(context, stats);
  const { storiesEntries, storyImporters, contextsExcludingNodeModules } = collectStoryImporters(
    context,
    modules
  );

  const storyFiles = new Set<FilePath>();
  let foundStoriesEntry = false;
  for (const module of modules) {
    const matchedStoryImporters = module.importers.filter((importer) =>
      storyImporters.has(importer)
    );
    // A Storybook with no stories still has its stories entry: on Vite it then imports nothing, and
    // only its own module shows it is there. Only a catalogued stories entry counts that way, not
    // every module the collector takes for an importer.
    foundStoriesEntry ||= matchedStoryImporters.length > 0 || storiesEntries.has(module.filePath);

    if (!module.onDisk) {
      continue;
    }

    if (isStoryFile(module.filePath, matchedStoryImporters, contextsExcludingNodeModules)) {
      storyFiles.add(module.filePath);
    }
  }

  return { storyFiles, foundStoriesEntry };
}

interface ProcessedModule {
  // The raw stats module name, left un-normalized: `isLazyContext` and `excludesNodeModules` read
  // the literal ` lazy ` marker and the include-regex text, which normalization would destroy. Do
  // not key on it or treat it as a path — use `filePath` for that.
  rawName: string;
  // The module's canonical root file path (see `rootFilePath`). Also serves as its importer key.
  filePath: FilePath;
  onDisk: boolean;
  // The canonical importer names, from the module reasons.
  importers: FilePath[];
}

/**
 * Resolves each stats module's canonical path and importer names once, for both detection steps.
 * Externals and modules without a root file path are dropped; off-disk modules are kept.
 */
function processModules(context: StoryDetectionContext, stats: Stats): ProcessedModule[] {
  const { onDiskFiles, keyOf } = context;
  const processed: ProcessedModule[] = [];

  for (const module of stats.modules) {
    // An external has no on-disk file and imports nothing, so it can never be or import a story.
    if (EXTERNAL_MODULE.test(module.name)) {
      continue;
    }

    const filePath = rootFilePath(module, context);
    if (!filePath) {
      continue;
    }

    const importers = canonicalImporters(module, keyOf);

    processed.push({
      rawName: module.name,
      filePath,
      onDisk: onDiskFiles.has(filePath),
      importers,
    });
  }

  return processed;
}

/**
 * Whether a module is a story file, given the story importers that claim it.
 *
 * A `node_modules` story claimed only by contexts that excluded `node_modules` is refused, because it
 * is unmatchable: the indexer ignored it, so it is absent from `index.json`.
 *
 * A story a `node_modules` glob deliberately asked for survives, because its context did not exclude
 * `node_modules`. So does a story on Vite, where the stories entry imports the matched files directly
 * from the very list the indexer built, so no context claims it.
 */
function isStoryFile(
  filePath: FilePath,
  matchedStoryImporters: FilePath[],
  contextsExcludingNodeModules: Set<string>
): boolean {
  if (matchedStoryImporters.length === 0) {
    return false;
  }
  if (!isNodeModulesPath(filePath)) {
    return true;
  }
  return !matchedStoryImporters.every((importer) => contextsExcludingNodeModules.has(importer));
}

/**
 * Collects the module names a story file may be imported from. Vite imports stories straight from
 * the builder entry, but webpack/rspack wrap them in a require-context (lazy, or sync in Storybook
 * 6's legacy store): an entry (the stories entry or the config entry) imports the context and the
 * context imports the stories. Treat any such context (a require-context of any mode imported by an
 * entry file) as a story importer too, so both builders are covered. Being off disk is not enough: a
 * preview annotation loaded through a match resource whose alias file doesn't exist
 * (`./missing.js!=!./annotation.js`) is off disk too, and its imports are globals, not stories.
 */
function collectStoryImporters(
  context: StoryDetectionContext,
  modules: ProcessedModule[]
): {
  storiesEntries: Set<string>;
  storyImporters: Set<string>;
  contextsExcludingNodeModules: Set<string>;
} {
  const { keyOf } = context;

  // The stories entry directly imports stories (Vite), so it is a story importer on its own; the
  // config entry only helps locate the require-context, so it is not. The catalogue holds raw builder
  // spellings, so each is looked up as the module key the stats give that name (see `moduleKeys`):
  // webpack keys a module by its absolute path, which sits outside the project when Storybook was
  // built from another directory, such as a monorepo's root. A spelling no module has falls back to
  // resolving it from `statsRoot`: rsbuild spells the same entry both `storybook-stories.js` and
  // `./storybook-stories.js`, and the raw spelling never matched.
  const entryFiles = new Set(
    [...STORIES_ENTRY_FILES, ...CONFIG_ENTRY_FILES].map((name) => keyOf(name))
  );
  const storiesEntries = new Set([...STORIES_ENTRY_FILES].map((name) => keyOf(name)));
  const storyImporters = new Set(storiesEntries);
  const contextsExcludingNodeModules = new Set<string>();

  for (const module of modules) {
    // The require-context is off-disk; real files it imports are handled by the classify step.
    if (module.onDisk || !isContextName(module.rawName)) {
      continue;
    }

    const importedByEntry = module.importers.some((importer) => entryFiles.has(importer));
    if (importedByEntry) {
      storyImporters.add(module.filePath);
      if (isLazyContext(module.rawName) && excludesNodeModules(module.rawName)) {
        contextsExcludingNodeModules.add(module.filePath);
      }
    }
  }

  return { storiesEntries, storyImporters, contextsExcludingNodeModules };
}

/**
 * Whether a module name is a lazy require-context: the glob module a builder generates in place of
 * direct story imports. It is not a file on disk.
 */
function isLazyContext(moduleName: string): boolean {
  return LAZY_CONTEXT_MARKER.test(moduleName);
}

/**
 * Whether a lazy context's stories glob excludes `node_modules`. A glob that does not name
 * `node_modules` excludes it: Storybook's indexer then ignores `node_modules` and so does the
 * builder, so such a context should never yield a story from there.
 */
function excludesNodeModules(contextName: string): boolean {
  return !isNodeModulesPath(contextName.split(LAZY_CONTEXT_MARKER)[0]);
}
