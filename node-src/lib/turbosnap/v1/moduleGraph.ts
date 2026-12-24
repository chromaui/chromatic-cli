import path from 'path';

import { Module, Reason } from '../../../types';
import { relativeTo } from '../../getStorybookProjectRoot';
import { isDocumentationFile, matchesFile } from '../../utilities';
import { getPackageName, normalizeStatsName, stripConcatenatedModuleSuffix } from '../statsPaths';
import { storybookConfigFileKind } from '../storybookConfigFiles';
import { TurboSnapV1Input } from '../types';

type FilePath = string;
export type NormalizedName = string;

// Ignore these while tracing dependencies
const INTERNALS = [/\/webpack\/runtime\//, /^\(webpack\)/];

const isUserModule = (module_: Module | Reason) =>
  (module_ as Module).id !== undefined &&
  (module_ as Module).id !== null &&
  !INTERNALS.some((re) =>
    re.test((module_ as Module).name || (module_ as Reason).moduleName || '')
  );

// Rank: plain `./` id (3) > plain bare id (2) > `./` facet (1) > anything else (0). A plain id has
// no NUL virtual prefix, no `?query`, and no `+ N modules` suffix.
const rank = (memberName: string) =>
  (/^\0|\?| \+ /.test(memberName) ? 0 : 2) + (memberName.startsWith('./') ? 1 : 0);

/** Where the Storybook sits in the repository, and how stats names map to repository paths. */
export interface StorybookLayout {
  rootPath: string;
  /** The Storybook project root, relative to the repository root. */
  baseDirectory: string;
  /** The Storybook config directory, relative to the repository root. */
  storybookDirectory: string;
  /** The static directories, relative to the repository root. */
  staticDirectories: string[];
  storiesEntryFiles: NormalizedName[];
  globalRootFiles: NormalizedName[];
  untraced: string[];
  /**
   * Converts a "webpack path" (relative to storybookBaseDir) to a "git path" (relative to
   * repository root), e.g. `./src/file.js` => `path/to/storybook/src/file.js`.
   */
  normalize: (posixPath: FilePath) => NormalizedName;
}

/**
 * Reads where the Storybook's project root, config directory and static directories sit in the
 * repository.
 *
 * @param ctx The context set when executing the CLI.
 * @param rootPath The absolute repository root.
 *
 * @returns The Storybook's layout: the absolute repository root, and the other directories
 * relative to it.
 */
export function getStorybookLayout(ctx: TurboSnapV1Input, rootPath: string): StorybookLayout {
  const { projectRoot, configDir, staticDirs } = ctx.storybook;
  const { untraced = [] } = ctx.options;
  const normalize = (posixPath: FilePath): NormalizedName =>
    normalizeStatsName(posixPath, rootPath, projectRoot);

  return {
    rootPath,
    baseDirectory: relativeTo(rootPath, projectRoot),
    storybookDirectory: relativeTo(rootPath, configDir),
    staticDirectories: staticDirs.map((directory) => relativeTo(rootPath, directory)),
    // NOTE: this only works with `main:stories` -- if stories are imported from files in `.storybook/preview.js`
    // we'll need a different approach to figure out CSF files (maybe the user should pass a glob?).
    storiesEntryFiles: [
      // v6 store (SB <= 6.3)
      path.join(configDir, 'generated-stories-entry.js'),
      // v6 store (SB 6.4 or SB <= 6.3 with root as config dir)
      `./generated-stories-entry.js`,
      // v6 store with .cjs extension (SB 6.5)
      `./generated-stories-entry.cjs`,
      // v7 store (SB >= 6.4)
      `./storybook-stories.js`,
      // vite builder
      `/virtual:/@storybook/builder-vite/vite-app.js`,
      `virtual:@storybook/builder-vite/vite-app.js`,
      // rspack builder
      `./node_modules/.cache/storybook/default/dev-server/storybook-stories.js`,
      './node_modules/.cache/storybook-rsbuild-builder/storybook-stories.js',
      `./node_modules/.cache/storybook/storybook-rsbuild-builder/storybook-config-entry.js`,
      `./node_modules/.cache/storybook-rsbuild-builder/storybook-config-entry.js`,
      `./storybook-config-entry.js`,
    ].map((file) => normalize(file)),
    // Builder-generated modules that import the preview annotations (`previewAnnotations` entries,
    // addon and framework `preview.js` files) for every story. Their direct importers apply to every
    // story, so a change that reaches one bails like a change to `.storybook/preview.*`. They must
    // not become CSF globs, or those importers would be reported as story files matching no story.
    // V2 treats the same modules as global roots (see `VITE_COMPOSITION_ROOTS` in `v2/statsGraph.ts`).
    globalRootFiles: [
      `/virtual:/@storybook/builder-vite/project-annotations.js`,
      `virtual:@storybook/builder-vite/project-annotations.js`,
    ].map((file) => normalize(file)),
    untraced,
    normalize,
  };
}

const isGlobalRoot = (layout: StorybookLayout, name: NormalizedName) =>
  layout.globalRootFiles.some((prefix) => name.startsWith(prefix));

// Any module in the config directory: these never count as CSF globs.
const isConfigDirectoryFile = (layout: StorybookLayout, name: string) =>
  name &&
  name.startsWith(`${layout.storybookDirectory}/`) &&
  !layout.storiesEntryFiles.includes(name) &&
  !isDocumentationFile(name);

/**
 * Whether a module is one of the allowlisted config files, which bail unless `--untraced` matches
 * them. Every other file in the config directory is traced like any other source file.
 */
export const isStorybookConfig = (layout: StorybookLayout, name: string) =>
  !!storybookConfigFileKind(stripConcatenatedModuleSuffix(name), layout.storybookDirectory);

/**
 * Whether `--untraced` matches a module. Checks a concatenated module's members on their own, since
 * webpack names the module after a config entry outside the config directory that an `--untraced`
 * glob on the directory misses.
 */
export const isUntraced = (layout: StorybookLayout, name: string) =>
  layout.untraced.some((glob) => matchesFile(glob, stripConcatenatedModuleSuffix(name)));

/** Whether a module sits in one of the Storybook's static directories. */
export const isStaticFile = (layout: StorybookLayout, name: string) =>
  layout.staticDirectories.some((directory) => name && name.startsWith(`${directory}/`));

/** The stats modules, indexed for tracing a changed file to the CSF globs that load it. */
export interface ModuleGraph {
  modulesByName: Map<NormalizedName, Module>;
  /** The names of the modules in each package under `node_modules`, by package name. */
  nodeModules: Map<string, NormalizedName[]>;
  namesById: Map<Module['id'], NormalizedName>;
  reasonsById: Map<Module['id'], NormalizedName[]>;
  csfGlobsByName: Set<NormalizedName>;
  annotationFilesByName: Set<NormalizedName>;
}

/**
 * Indexes the stats modules by their repository path, and finds the CSF globs (the modules a
 * stories entry file imports) and the annotation files (config directory modules that apply to every
 * story).
 *
 * @param modules The modules of the stats file.
 * @param layout The Storybook's layout in the repository.
 *
 * @returns The module graph.
 */
export function buildModuleGraph(modules: Module[], layout: StorybookLayout): ModuleGraph {
  const graph: ModuleGraph = {
    modulesByName: new Map(),
    nodeModules: new Map(),
    namesById: new Map(),
    reasonsById: new Map(),
    csfGlobsByName: new Set(),
    annotationFilesByName: new Set(),
  };
  const membersByName = groupModulesByName(modules, layout.normalize);
  for (const [name, members] of membersByName) {
    addModuleGroup(graph, layout, { name, members, membersByName });
  }
  return graph;
}

// Distinct modules can normalize to one name: Vue/Svelte compile a component into several
// modules (the component plus its `<style>` facets), CommonJS interop rewrites imports into
// NUL-proxied ids, and rsbuild emits bare-path stubs next to `./`-prefixed ids. Tracing must
// treat them as one module, or the importers of the overwritten ones become unreachable and
// changed components or styles trace to no stories.
function groupModulesByName(modules: Module[], normalize: StorybookLayout['normalize']) {
  const membersByName = new Map<NormalizedName, Module[]>();
  for (const module_ of modules) {
    if (!isUserModule(module_)) continue;
    const name = normalize(module_.name);
    const members = membersByName.get(name);
    if (members) members.push(module_);
    else membersByName.set(name, [module_]);
  }
  return membersByName;
}

function addModuleGroup(
  graph: ModuleGraph,
  layout: StorybookLayout,
  {
    name,
    members,
    membersByName,
  }: { name: NormalizedName; members: Module[]; membersByName: Map<NormalizedName, Module[]> }
) {
  const representative = pickRepresentative(members);
  const reasons = collectReasons(members, name, layout.normalize);

  // Tracing only ever reaches a group through its representative, so only its id needs entries.
  graph.modulesByName.set(name, representative);
  graph.namesById.set(representative.id, name);
  graph.reasonsById.set(representative.id, reasons);

  // Concatenated modules ("a.js + 1 modules") register their inner module names so they can be
  // traced too, unless a group owns that name: rsbuild also emits the inner modules on their
  // own, and the container must not replace their representative (its id would become an
  // `onlyStoryFiles` key that matches no story).
  for (const m of members.flatMap((member) => member.modules || [])) {
    const innerName = layout.normalize(m.name);
    if (!membersByName.has(innerName)) graph.modulesByName.set(innerName, representative);
  }

  // Track all modules from any node_modules directory by their package name, so we can mark
  // all those files "changed" if a dependency (version) changes, while still being able to
  // "untrace" certain files (or globs) in those packages.
  for (const packageName of new Set(members.map((member) => getPackageName(member.name)))) {
    if (!packageName) continue;
    if (!graph.nodeModules.has(packageName)) graph.nodeModules.set(packageName, []);
    graph.nodeModules.get(packageName)?.push(name);
  }

  classifyModuleGroup(graph, layout, { name, members, reasons });
}

// Represent each group by its "plainest" member: a plain path id beats a facet id (one with
// a NUL prefix or `?query`), and a `./`-prefixed id beats a bare one (the backend matches
// `onlyStoryFiles` keys against stories' `parameters.filename` values with picomatch, where
// a pattern without `./` does not match a filename that has it). Ties resolve to the last
// member, preserving the previous last-write-wins behavior.
function pickRepresentative(members: Module[]) {
  let representative = members[0];
  for (const member of members) {
    if (rank(member.name) >= rank(representative.name)) representative = member;
  }
  return representative;
}

// Grouping amplifies duplicate reasons (an SFC and its style facet often share importers),
// and duplicates cost extra `untrace` calls and repeat entries in `--trace-changed` output.
function collectReasons(
  members: Module[],
  name: NormalizedName,
  normalize: StorybookLayout['normalize']
) {
  return [
    ...new Set(
      members
        .flatMap((member) =>
          (member.reasons || [])
            .map((reason) => reason.moduleName)
            .filter((moduleName): moduleName is FilePath => typeof moduleName === 'string')
            .map((moduleName) => normalize(moduleName))
        )
        .filter((reasonName) => reasonName && reasonName !== name)
    ),
  ];
}

function classifyModuleGroup(
  graph: ModuleGraph,
  layout: StorybookLayout,
  { name, members, reasons }: { name: NormalizedName; members: Module[]; reasons: NormalizedName[] }
) {
  const importedByEntry = reasons.some(
    (reason) => layout.storiesEntryFiles.some((prefix) => reason.startsWith(prefix)) // match module names that include a "+ N modules"
  );
  // A config dir module that is a preview entry (nothing imports it, such as Storybook 6's
  // `<file>-generated-config-entry.js`) or that an entry loads directly (such as a
  // `previewAnnotations` file rsbuild's config entry requires) applies to every story, so it
  // bails like an annotation file. Webpack can concatenate such a file into the config entry, so
  // check the concatenated members too.
  const holdsConfigDirectoryFile = [
    name,
    ...members.flatMap((member) => member.modules ?? []).map((m) => layout.normalize(m.name)),
  ].some((file) => isConfigDirectoryFile(layout, file) && !isUntraced(layout, file));
  if (
    reasons.some((reason) => isGlobalRoot(layout, reason)) ||
    ((importedByEntry || reasons.length === 0) && holdsConfigDirectoryFile)
  ) {
    graph.annotationFilesByName.add(name);
  }

  if (!isConfigDirectoryFile(layout, name) && !isGlobalRoot(layout, name) && importedByEntry) {
    graph.csfGlobsByName.add(name);
  }
}
