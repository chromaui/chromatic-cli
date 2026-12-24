import { userFailure } from '../../../failure';
import { Module, Stats, TurboSnap, UntracedFile } from '../../../types';
import noCSFGlobs from '../../../ui/messages/errors/noCSFGlobs';
import tracedAffectedFiles from '../../../ui/messages/info/tracedAffectedFiles';
import bailFile from '../../../ui/messages/warnings/bailFile';
import { isPackageLockFile, isPackageManifestFile, matchesFile } from '../../utilities';
import { stripConcatenatedModuleSuffix } from '../statsPaths';
import { TraceChangedFilesResult, TurboSnapV1Input } from '../types';
import { classifyChangedStorybookFilesDetail } from './classifyBailDetail';
import {
  buildModuleGraph,
  getStorybookLayout,
  isStaticFile,
  isStorybookConfig,
  isUntraced,
  ModuleGraph,
  NormalizedName,
  StorybookLayout,
} from './moduleGraph';

type ModuleId = NonNullable<Module['id']>;

/**
 * The result of tracing story files: either `bailed` or `traced`. This never skips since it's
 * handled by the caller.
 */
export type DependentStoryFilesResult = Exclude<TraceChangedFilesResult, { status: 'skipped' }>;

/**
 * Traverses the webpack module stats to retrieve a set of CSF files that somehow trace back to
 * the changed git files. The result is a map of Module ID => file path. In the end we'll only
 * send the Module IDs to Chromatic, the file paths are only for logging purposes.
 *
 * @param ctx The context set when executing the CLI.
 * @param stats The stats file information from the project's builder (Webpack, for example).
 * @param statsPath The path to the stats file generated from the project's builder (Webpack, for
 * example).
 * @param changedFiles A list of changed files.
 * @param changedDependencies A list of changed dependencies.
 *
 * @returns `bailed` when TurboSnap gave up, or `traced` with the affected story files in
 * `onlyStoryFiles`.
 */
export async function getDependentStoryFiles(
  ctx: TurboSnapV1Input,
  stats: Stats,
  statsPath: string,
  changedFiles: string[],
  changedDependencies: string[] = []
): Promise<DependentStoryFilesResult> {
  const { rootPath } = ctx.git;
  if (!rootPath) {
    throw new Error('Failed to determine repository root');
  }

  const layout = getStorybookLayout(ctx, rootPath);
  ctx.log.debug('BASE Directory:', layout.baseDirectory);
  ctx.log.debug('Storybook CONFIG Directory:', layout.storybookDirectory);

  const graph = buildModuleGraph(stats.modules, layout);
  if (graph.csfGlobsByName.size === 0) {
    failWithoutCsfGlobs(ctx, { stats, statsPath, layout });
  }

  const trace = startTrace(ctx, { graph, layout, changedFiles, changedDependencies });
  if (ctx.options.traceChanged) {
    ctx.log.debug('Traced files...');
    ctx.log.debug(trace.tracedFiles);
  }

  traceChangedModules(ctx, trace);
  const affectedModules = Object.fromEntries(
    // The id will be compared against the result of the stories' `.parameters.filename` values (stories retrieved from getStoriesJsonData())
    [...trace.affectedModuleIds].map((id) => [
      String(id),
      moduleFiles(trace, trace.graph.namesById.get(id) || ''),
    ])
  );
  if (ctx.options.traceChanged) {
    logTracedAffectedFiles(ctx, trace, { changedFiles, affectedModules });
  }

  const { turboSnap, untracedFiles } = trace;
  if (turboSnap.bailReason) {
    ctx.log.warn(bailFile({ turboSnap }));
    return { status: 'bailed', turboSnap };
  }

  return { status: 'traced', onlyStoryFiles: affectedModules, turboSnap, untracedFiles };
}

// Check for misconfigured Storybook configDir. Only applicable to v6 store because v7 store
// does not use configDir in the entry file path so there's no fix to recommend there.
function failWithoutCsfGlobs(
  ctx: TurboSnapV1Input,
  { stats, statsPath, layout }: { stats: Stats; statsPath: string; layout: StorybookLayout }
): never {
  const storiesEntryRegExp = /^(.+\/)?generated-stories-entry\.js$/;
  const foundEntry = stats.modules.find(
    (module_) =>
      storiesEntryRegExp.test(module_.name) &&
      !layout.storiesEntryFiles.includes(layout.normalize(module_.name))
  );
  const entryFile = foundEntry && layout.normalize(foundEntry.name);
  ctx.log.error(
    noCSFGlobs({
      statsPath,
      storybookDir: layout.storybookDirectory,
      storybookBuildDir: ctx.options.storybookBuildDir,
      entryFile,
    })
  );
  throw userFailure('UNKNOWN_ERROR', 'Did not find any CSF globs in preview-stats.json');
}

/** A walk from the changed files up the module graph to the CSF globs that load them. */
interface Trace {
  graph: ModuleGraph;
  layout: StorybookLayout;
  turboSnap: TurboSnap;
  untracedFiles: UntracedFile[];
  tracedFiles: string[];
  tracedPaths: Set<string>;
  affectedModuleIds: Set<ModuleId>;
  checkedIds: Record<ModuleId, boolean>;
  /** The modules still to visit, each with the ids of the modules the walk came through. */
  toCheck: [ModuleId, string[]][];
}

function startTrace(
  ctx: TurboSnapV1Input,
  {
    graph,
    layout,
    changedFiles,
    changedDependencies,
  }: {
    graph: ModuleGraph;
    layout: StorybookLayout;
    changedFiles: string[];
    changedDependencies: string[];
  }
): Trace {
  const untracedFiles: UntracedFile[] = [];
  const tracedFiles = [
    // Convert dependency names into their corresponding files which occur in the stats file.
    ...changedDependencies.flatMap((packageName) => graph.nodeModules.get(packageName) || []),
    ...changedFiles,
  ].filter((file) => untrace({ layout, untracedFiles }, file));
  const tracedPaths = new Set<string>();
  const affectedModuleIds = new Set<ModuleId>();

  const turboSnap: TurboSnap = {
    rootPath: layout.rootPath,
    baseDir: layout.baseDirectory,
    storybookDir: layout.storybookDirectory,
    staticDirs: layout.staticDirectories,
    globs: [...graph.csfGlobsByName],
    modules: [...graph.modulesByName.keys()],
    tracedFiles,
    tracedPaths,
    affectedModuleIds,
    bailReason: undefined,
  };

  if (graph.nodeModules.size === 0 && changedDependencies.length > 0) {
    // If we didn't find any node_modules in the stats file, it's probably incomplete and we can't
    // trace changed dependencies, so we bail just in case.
    turboSnap.bailReason = {
      changedPackageFiles: [
        ...(ctx.git.changedFiles?.filter((file) => isPackageManifestFile(file)) || []),
        ...tracedFiles.filter((file) => isPackageLockFile(file)),
      ],
      bailSubreason: 'nodeModulesMissingInStats',
    };
  }

  return {
    graph,
    layout,
    turboSnap,
    untracedFiles,
    tracedFiles,
    tracedPaths,
    affectedModuleIds,
    checkedIds: {},
    toCheck: [],
  };
}

// Records a file `--untraced` matches, and says whether to trace it.
function untrace(
  { layout, untracedFiles }: Pick<Trace, 'layout' | 'untracedFiles'>,
  filepath: string
) {
  filepath = filepath.replace(/\s\+\s\d+\smodules?$/, ''); // strip ' + N modules' from the string before matching against `untraced`
  const matchedGlob = layout.untraced.find((glob) => matchesFile(glob, filepath));
  if (matchedGlob) {
    untracedFiles.push({ filepath, glob: matchedGlob });
    return false;
  }
  return true;
}

// The files a module stands for: its own, or the inner modules of a concatenated module.
function moduleFiles({ graph, layout }: Pick<Trace, 'graph' | 'layout'>, moduleName: string) {
  const module_ = graph.modulesByName.get(moduleName);
  if (!module_) return [moduleName];
  // Normalize module names, if there are any
  return module_.modules?.length
    ? module_.modules.map((m) => layout.normalize(m.name))
    : [layout.normalize(module_.name)];
}

// First, check the files that have changed according to git. If more were found during that
// process, check them too.
function traceChangedModules(ctx: TurboSnapV1Input, trace: Trace) {
  for (const posixPath of trace.tracedFiles) traceName(trace, posixPath);
  while (trace.toCheck.length > 0) {
    const [id, tracePath] = trace.toCheck.pop() as [ModuleId, string[]];
    // readStatsFile checks only that the stats have a modules array, so a module's id can be any
    // JSON value. TurboSnap 1.0 has always skipped an array id here.
    if (Array.isArray(id)) {
      ctx.log.debug('Trace ID is an unexpected value, skipping');
      continue;
    }
    trace.checkedIds[id] = true;
    trace.graph.reasonsById
      .get(id)
      ?.filter((file) => untrace(trace, file))
      .map((reason) => traceName(trace, reason, tracePath));
  }
}

function traceName(trace: Trace, name: string, tracePath: string[] = []) {
  if (trace.turboSnap.bailReason || trace.graph.csfGlobsByName.has(name)) return;
  if (shouldBail(trace, name, tracePath)) return;
  const id = trace.graph.modulesByName.get(name)?.id;
  if (!id) return;
  const normalizedName = trace.graph.namesById.get(id);
  if (!normalizedName) return;
  const reachedFromInnerModule =
    stripConcatenatedModuleSuffix(normalizedName) !== stripConcatenatedModuleSuffix(name);
  if (
    shouldBail(trace, normalizedName, tracePath, tracePath.length > 0 || reachedFromInnerModule)
  ) {
    return;
  }

  queueModule(trace, id, tracePath);
}

function queueModule(trace: Trace, id: ModuleId, tracePath: string[]) {
  const reasons = trace.graph.reasonsById.get(id);
  if (!reasons || trace.checkedIds[id]) return;
  trace.toCheck.push([id, [...tracePath, id.toString()]]);

  if (reasons.some((reason) => trace.graph.csfGlobsByName.has(reason))) {
    trace.affectedModuleIds.add(id);
    trace.tracedPaths.add(
      [...tracePath, id].map((pid) => trace.graph.namesById.get(pid)).join('\n')
    );
  }
}

// `traced` says whether the trace reached `moduleName` from a different changed file, which the
// trace path alone misses when a changed file is concatenated into the module it bails on.
function shouldBail(
  trace: Trace,
  moduleName: string,
  tracePath: string[] = [],
  traced = tracePath.length > 0
) {
  const { layout, turboSnap } = trace;
  // Check staticDirs before the Storybook config dir so static assets
  // nested under `.storybook/` (e.g. an MSW-generated mockServiceWorker.js
  // inside a configured staticDir) aren't mis-categorized as config changes.
  if (isStaticFile(layout, moduleName)) {
    turboSnap.bailReason = { changedStaticFiles: moduleFiles(trace, moduleName) };
    turboSnap.bailPath = buildBailPath(trace, moduleName, tracePath);
    return true;
  }

  // A concatenated module holding an allowlisted file bails too: webpack concatenates
  // `preview.*` with the files it imports, so a change to one of them only reaches this module.
  if (
    moduleFiles(trace, moduleName).some(
      (file) => isStorybookConfig(layout, file) && !isUntraced(layout, file)
    ) ||
    trace.graph.annotationFilesByName.has(moduleName)
  ) {
    turboSnap.bailReason = {
      changedStorybookFiles: moduleFiles(trace, moduleName),
      ...classifyChangedStorybookFilesDetail(moduleName, {
        traced,
        storybookDirectory: layout.storybookDirectory,
      }),
    };
    turboSnap.bailPath = buildBailPath(trace, moduleName, tracePath);
    return true;
  }
  return false;
}

// Build the chain of files leading from the originally changed file (as it appears in
// `git diff`) to the Storybook config or static file that triggered the bail. The trace
// path holds the module IDs visited on the way here.
function buildBailPath({ graph }: Pick<Trace, 'graph'>, moduleName: string, tracePath: string[]) {
  const tracedNames = tracePath.flatMap((moduleId) => graph.namesById.get(moduleId) ?? []);
  return [...tracedNames, moduleName];
}

function logTracedAffectedFiles(
  ctx: TurboSnapV1Input,
  { graph, layout, turboSnap, untracedFiles }: Trace,
  {
    changedFiles,
    affectedModules,
  }: { changedFiles: string[]; affectedModules: Record<string, NormalizedName[]> }
) {
  ctx.log.debug('Potentially affected modules...');
  ctx.log.debug(affectedModules);
  ctx.log.info(
    tracedAffectedFiles(
      { ...ctx, turboSnap, untracedFiles },
      {
        changedFiles,
        affectedModules,
        modulesByName: Object.fromEntries(graph.modulesByName),
        normalize: layout.normalize,
      }
    )
  );
  ctx.log.info('');
}
