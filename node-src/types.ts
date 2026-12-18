import { InitialContext } from '.';
import type { Repository } from './git';
import type { RestorePoint } from './git/git';
import GraphQLClient from './io/graphqlClient';
import HTTPClient from './io/httpClient';
import type { AnalyticsClient } from './lib/analytics';
import type { Configuration } from './lib/getConfiguration';
import { Environment } from './lib/getEnvironment';
import { Logger } from './lib/log';
import type { StorybookConfigFileKind } from './lib/turbosnap/storybookConfigFiles';

type FilePath = string;

export interface Flags {
  // Required options
  projectToken?: string[] | string;

  // Storybook options
  buildScriptName?: string;
  buildCommand?: string;
  outputDir?: string[];
  storybookBuildDir?: string[];

  // E2E options
  playwright?: boolean;
  cypress?: boolean;
  vitest?: boolean;

  // Chromatic options
  autoAcceptChanges?: string;
  branchName?: string;
  ci?: boolean;
  configFile?: string;
  exitOnceUploaded?: string;
  exitZeroOnChanges?: string;
  externals?: string[];
  ignoreLastBuildOnBranch?: string;
  onlyChanged?: string;
  noOnlyChanged?: string;
  onlyStoryFiles?: string[];
  onlyStoryNames?: string[];
  patchBuild?: string;
  repositorySlug?: string;
  skip?: string;
  storybookBaseDir?: string;
  storybookConfigDir?: string;
  untraced?: string[];
  zip?: boolean;
  skipUpdateCheck?: boolean;

  // Debug options
  debug?: boolean;
  diagnosticsFile?: string;
  dryRun?: boolean;
  fileHashing?: boolean;
  forceRebuild?: string;
  interactive?: boolean;
  junitReport?: string;
  list?: boolean;
  logFile?: string;
  logLevel?: 'silent' | 'error' | 'warn' | 'info' | 'debug';
  logPrefix?: string;
  storybookLogFile?: string;
  traceChanged?: string;
  uploadMetadata?: boolean;
}

export interface Options extends Omit<Configuration, 'gitTimeout'> {
  projectToken: string;
  /**
   * Timeout for each git command, in milliseconds. The configuration file's `gitTimeout` is in
   * seconds; `getOptions` converts it.
   */
  gitTimeout?: number;
  userToken?: string;

  configFile?: Flags['configFile'];
  logFile?: Flags['logFile'];
  /**
   * Whether the log file should be kept after the run (true when a path was explicitly
   * configured or --debug is set).
   */
  persistLogFile?: boolean;
  logLevel?: Flags['logLevel'];
  logPrefix?: Flags['logPrefix'];
  // Unset turns TurboSnap on by default; see resolveOnlyChanged.
  onlyChanged?: boolean | string;
  // Branch glob where TurboSnap stays off even when onlyChanged turns it on.
  noOnlyChanged?: string;
  onlyStoryFiles: Flags['onlyStoryFiles'];
  onlyStoryNames: Flags['onlyStoryNames'];
  untraced: Flags['untraced'];
  externals: Flags['externals'];
  traceChanged: boolean | string;
  list: Flags['list'];
  fromCI: boolean;
  inAction: boolean;
  skip: boolean | string;
  dryRun: Flags['dryRun'];
  forceRebuild: boolean | string;
  debug: boolean;
  diagnosticsFile?: Flags['diagnosticsFile'];
  /**
   * Whether the diagnostics file should be kept after the run (true when a path was explicitly
   * configured or --debug is set).
   */
  persistDiagnosticsFile?: boolean;
  fileHashing: Flags['fileHashing'];
  interactive: boolean;
  junitReport?: Flags['junitReport'];
  uploadMetadata?: Flags['uploadMetadata'];
  zip: Flags['zip'];

  autoAcceptChanges: boolean | string;
  exitZeroOnChanges: boolean | string;
  exitOnceUploaded: boolean | string;
  isLocalBuild: boolean;
  ignoreLastBuildOnBranch: Flags['ignoreLastBuildOnBranch'];
  originalArgv: string[];

  buildScriptName: Flags['buildScriptName'];
  buildCommand: Flags['buildCommand'];
  playwright: Flags['playwright'];
  cypress: Flags['cypress'];
  vitest: Flags['vitest'];
  outputDir: string;
  url?: string;
  storybookBuildDir: string;
  storybookBaseDir: Flags['storybookBaseDir'];
  storybookConfigDir: Flags['storybookConfigDir'];
  storybookLogFile: Flags['storybookLogFile'];

  ownerName: string;
  repositorySlug: Flags['repositorySlug'];
  branchName: string;
  patchHeadRef: string;
  patchBaseRef: string;

  /** A callback that is called at the start of each task */
  experimental_onTaskStart?: (ctx: PublicContext) => void;

  /** A callback that is called if a task fails */
  experimental_onTaskError?: (
    ctx: InitialContext,
    { formattedError, originalError }: { formattedError: string; originalError: Error | Error[] }
  ) => void;

  /** A callback that is called during tasks that have incremental progress */
  experimental_onTaskProgress?: (ctx: PublicContext, status: TaskProgress) => void;

  /** A callback that is called at the completion of each task */
  experimental_onTaskComplete?: (ctx: PublicContext) => void;

  /** An AbortSignal that terminates the build if aborted */
  experimental_abortSignal?: AbortSignal;

  /** Logger object */
  log?: Logger;

  /** Sessiond Id */
  sessionId?: string;

  /** Environment variables */
  env?: Environment;

  skipUpdateCheck: Flags['skipUpdateCheck'];
}

interface StorybookReferenceConfig {
  title: string;
  url: string;
  expanded?: boolean;
  sourceUrl?: string;
}

type StorybookReference =
  | StorybookReferenceConfig
  | ((config: StorybookReferenceConfig & { sourceUrl: string }) => StorybookReferenceConfig)
  | { disable: boolean };

/**
 * Metadata about a commit visited during the parent-commit walk in `getParentCommits`.
 * Used for diagnostics — helps explain why a particular baseline was (or wasn't) chosen.
 */
export interface VisitedCommit {
  /** The commit SHA. */
  commit: string;
  /** Direct parent SHAs. */
  parentCommits: string[];
  /** A Chromatic build exists for this commit. */
  hasBuild: boolean;
  /**
   * The index told us this was a merge commit for a PR, likely a squash or rebase merge.
   */
  isMergePoint: boolean;
  /**
   * The commit subject matches `(#N)`, which is the default format appended by GitHub and
   * Bitbucket Cloud for squash merges. Not reliable for GitLab (`!N`) or Bitbucket Server.
   * The subject itself is not stored.
   */
  isProbableSquashMerge: boolean;
  /**
   * This commit is at the shallow boundary of the clone (`git clone --depth`), meaning its
   * parents were not fetched. Ancestor selection cannot look further back past this point.
   */
  isShallowBoundary: boolean;
}

/** Whether the clone has full or truncated commit history. */
export type CloneDepth = 'full' | 'shallow';

/**
 * Whether git objects are fully present or filtered at clone time.
 * - `'full'` — all objects fetched (standard clone)
 * - `'blobless'` — file contents fetched on demand (`--filter=blob:none`)
 * - `'treeless'` — tree and blob objects fetched on demand (`--filter=tree:0`)
 */
export type CloneFilter = 'full' | 'blobless' | 'treeless';

export interface Git {
  version?: string;
  /** The absolute location on disk of the git project */
  rootPath?: AbsolutePath;
  /** The current user's email as per git config */
  gitUserEmail?: string;
  branch: string;
  commit: string;
  committerEmail?: string;
  committedAt: number;
  slug?: string;
  fromCI: boolean;
  ciService?: string;
  mergeCommit?: string;
  uncommittedHash?: string;
  parentCommits?: string[];
  baselineCommits?: string[];
  changedFiles?: string[];
  changedDependencyNames?: string[];
  replacementBuildIds?: [string, string][];
  matchesBranch?: (glob: boolean | string) => boolean;
  packageMetadataChanges?: { changedFiles: string[]; commit: string }[];
  /** All commits visited during the `getParentCommits` walk, with annotations */
  visitedCommits?: VisitedCommit[];
  /** Whether commit history was truncated at clone time (`git clone --depth`). */
  cloneDepth?: CloneDepth;
  /**
   * Commits present in the clone whose parents were not fetched (the shallow boundary).
   * Only set when `cloneDepth` is `'shallow'`. Each SHA is a commit that exists locally
   * but whose parent commits are absent from the repository.
   */
  shallowBoundaryCommits?: string[];
  /** Whether object fetching is filtered at clone time (`git clone --filter`). */
  cloneFilter?: CloneFilter;
}

export interface ProjectMetadata {
  hasRouter?: boolean;
  creationDate?: Date;
  storybookCreationDate?: Date;
  numberOfCommitters?: number;
  numberOfAppFiles?: number;
}

export interface BaselineBuild {
  id: string;
  number: number;
  status: string;
  commit: string;
  committedAt: number;
  uncommittedHash: string;
  isLocalBuild: boolean;
  changeCount: number;
}

/** A fully resolved path to a location on the local filesystem. */
export type AbsolutePath = string;

interface StorybookPaths {
  /** The absolute directory Storybook runs from. */
  projectRoot: AbsolutePath;
  /** The absolute directory containing Storybook's configuration. */
  configDir: AbsolutePath;
  /** The absolute directories, or single files, Storybook serves as static assets. */
  staticDirs: AbsolutePath[];
}

export interface Storybook extends StorybookPaths {
  version?: string;
  addons?: {
    name: string;
    packageName?: string;
    packageVersion?: string;
  }[];
  builder?: {
    name: string;
    packageName?: string;
    packageVersion?: string;
  };
  /** The absolute main-config file path, when known. */
  mainConfigFilePath?: AbsolutePath;
  refs?: Record<string, StorybookReference>;
}

export interface RuntimeMetadata {
  nodePlatform: NodeJS.Platform;
  nodeVersion: string;
  packageManager?: 'npm' | 'pnpm' | 'yarn' | 'bun';
  packageManagerVersion?: string;
}

export interface AnnouncedBuild {
  id: string;
  number: number;
  browsers: string[];
  status: string;
  autoAcceptChanges: boolean;
  reportToken: string;
  features?: {
    uiTests: boolean;
    uiReview: boolean;
    isReactNativeApp: boolean;
  };
  app: {
    id: string;
    turboSnapAvailability: string;
    isOnboarding: boolean;
  };
}

export type TaskName =
  | 'auth'
  | 'gitInfo'
  | 'storybookInfo'
  | 'initialize'
  | 'build'
  | 'prepare'
  | 'upload'
  | 'share'
  | 'verify'
  | 'snapshot'
  | 'report'
  | 'prepareWorkspace'
  | 'restoreWorkspace';

/**
 * Mutable runtime state that overrides Options mid-pipeline. Tasks write
 * Runtime; Options stays as the user's original spec and is treated as read-only.
 *
 * Each field is seeded from its Options counterpart at init time, then may be
 * overridden later by tasks that need to change effective behavior.
 */
type Runtime = Pick<Options, 'forceRebuild'>;

/**
 * Cross-cutting dependencies passed to every task. Individual tasks will
 * `Pick` the dependencies they need.
 */
export interface Deps {
  log: Logger;
  client: GraphQLClient;
  http: HTTPClient;
  repository: Repository;
  env: Environment;
  options: Readonly<Options>;
  runtime: Runtime;
  analytics?: AnalyticsClient;
  pkg: Context['pkg'];
  sessionId: string;
  packageJson: Record<string, any>;
  /**
   * Push a mid-task UI update from inside the task body. `runTask` supplies a renderer-aware
   * reporter that fans out to the active renderer and the public `experimental_onTaskProgress` hook.
   */
  report: TaskReporter;
}

export type TaskResult<TOutput, TPartial = never> =
  | { kind: 'continue'; output: TOutput }
  | { kind: 'partial'; output: TPartial; reason?: string }
  // Halts the pipeline: every downstream task is skipped too (sets ctx.skip).
  | { kind: 'skip'; reason?: string }
  // Skips only this task; the pipeline continues (does not set ctx.skip).
  | { kind: 'skip-self'; reason?: string };

export type TaskFunction<TInput, TOutput, TDeps = Deps, TPartial = never> = (
  deps: TDeps,
  input: TInput
) => Promise<TaskResult<TOutput, TPartial>>;

export interface BuildTest {
  spec: {
    name: string;
    component: { name: string; displayName: string };
  };
  parameters: {
    viewport: number;
    viewportIsDefault: boolean;
  };
  mode: {
    id: string;
    name: string;
  };
}

/**
 * The context `chromatic/node` callers see, which leaves out fields only the CLI uses.
 *
 * TODO: On the next major release, replace this `Omit` with an explicit public type that lists
 * only the fields Node API callers read, so internal fields stop reaching `chromatic/node`.
 */
export type PublicContext = Omit<Context, 'repository'>;

export interface Context {
  env: Environment;
  log: Logger;
  pkg: {
    name: string;
    version: string;
    description: string;
    bugs: { url: string; email: string };
    docs: string;
    engines?: { node?: string };
  };
  sessionId: string;
  packageJson: Record<string, any>;
  packagePath: string;
  help: any;
  argv: string[];
  flags: Flags;
  extraOptions?: Partial<Options>;
  configuration: Configuration;
  options: Options;
  runtime: Runtime;
  task: TaskName;
  skip?: boolean;
  skipSnapshots?: boolean;
  now?: number;
  startedAt?: number;
  exitCode: number;
  exitCodeKey: string;
  userError?: boolean;
  runtimeErrors?: Error[];
  runtimeWarnings?: Error[];
  runtimeMetadata?: RuntimeMetadata;
  analytics?: AnalyticsClient;
  reportPath?: string;
  isPublishOnly?: boolean;
  isOnboarding: boolean;
  isReactNativeApp?: boolean;
  turboSnapAvailability?: string;

  http: HTTPClient;
  client: GraphQLClient;
  /** The checkout the build runs git in, opened once options are parsed. */
  repository: Repository;

  git: Git;
  storybook: Storybook;
  projectMetadata: ProjectMetadata;
  storybookUrl?: string;
  announcedBuild: AnnouncedBuild;
  build: {
    id: string;
    number: number;
    status: string;
    webUrl: string;
    storybookUrl: string;
    reportToken?: string;
    inheritedCaptureCount: number;
    actualCaptureCount: number;
    actualTestCount: number;
    specCount: number;
    componentCount: number;
    testCount: number;
    changeCount: number;
    errorCount: number;
    interactionTestFailuresCount: number;
    ignoredCount?: number;
    pendingCount?: number;
    acceptedCount?: number;
    deniedCount?: number;
    inProgressCount?: number;
    autoAcceptChanges: boolean;
    turboSnapEnabled?: boolean;
    wasLimited?: boolean;
    startedAt?: number;
    completedAt?: number;
    app: {
      manageUrl: string;
      setupUrl: string;
      account?: {
        exceededThreshold: boolean;
        paymentRequired: boolean;
        billingUrl: string;
      };
      repository?: {
        provider: string;
      };
    };
    features?: {
      uiTests: boolean;
      uiReview: boolean;
      isReactNativeApp: boolean;
      accessibilityTests?: { enabled: boolean };
    };
    tests?: BuildTest[];
    // The first tests in each section of the result message, read in one query with the section's
    // count. A list can be shorter than its count, which the message uses to say how many it left
    // out. Errors split into render and interaction failures, which only the index can tell apart.
    renderFailureCount?: number;
    renderFailureTests?: BuildTest[];
    interactionFailureCount?: number;
    interactionFailureTests?: BuildTest[];
    deniedTests?: BuildTest[];
    pendingTests?: BuildTest[];
    ignoredTests?: BuildTest[];
  };
  rebuildForBuild: {
    id: string;
    status: string;
    webUrl: string;
    storybookUrl: string;
    specCount: number;
    componentCount: number;
    testCount: number;
    changeCount: number;
    pendingCount?: number;
    ignoredCount?: number;
    errorCount: number;
    actualTestCount: number;
    actualCaptureCount: number;
    inheritedCaptureCount: number;
    interactionTestFailuresCount: number;
  };
  sourceDir: string;
  buildCommand?: string;
  buildLogFile?: string;
  reactNativeBuildLogFile?: string;
  fileInfo?: {
    paths: string[];
    hashes?: Record<FilePath, string>;
    statsPath: string;
    lengths: {
      knownAs: string;
      pathname: string;
      contentLength: number;
    }[];
    total: number;
  };
  share?: {
    shareId: string;
    shareUrl: string;
    target: {
      formAction: string;
      formFields: Record<string, string>;
      keyPrefix: string;
    };
  };
  sentinelUrls?: string[];
  uploadedBytes?: number;
  uploadedFiles?: number;
  ancestorBuild?: {
    status: string;
    webUrl: string;
    snapshotCount: number;
  };
  turboSnap?: TurboSnap;
  /** Which TurboSnap decided what this build captures. Set by the prepare task. */
  turboSnapOutcome?: TurboSnapOutcome;
  mergeBase?: string;
  /** Where `--patch-build` returns the workspace to after the build. Set with `mergeBase`. */
  restorePoint?: RestorePoint;
  onlyStoryFiles?: string[];
  untracedFiles?: UntracedFile[];
  rebuildForBuildId?: string;
}

export interface Task {
  status?: string;
  title: string;
  output?: string;
  /**
   * Optional numeric progress. Renderers that can draw a progress bar (e.g. the Clack progress-bar
   * renderer) consume this; renderers that can't simply ignore it and render the text.
   */
  progress?: TaskProgress;
}

interface TaskProgress {
  progress: number;
  total: number;
  unit: string;
}

/**
 * A mid-task update pushed from inside a task body via `deps.report`. This is the channel for any
 * UI change that happens *during* the business logic (a textual phase change like gitInfo's
 * "skipping build", or numeric progress like upload bytes / snapshot counts) — as opposed to the
 * `start`/`succeed`/`fail` brackets the engine drives on its own.
 */
interface TaskUpdate {
  title?: string;
  output?: string;
  progress?: TaskProgress;
  // A mid-task ctx mutation, not UI: `makeReporter` writes this onto `ctx.build` so the `{ ...ctx }`
  // snapshot handed to `experimental_onTaskProgress` carries the live (polled) build. If we add more
  // fields like this, refactor to a more extensible mid-task ctx-update channel rather than growing
  // the UI-update payload with model-sync fields.
  build?: Context['build'];
}

export type TaskReporter = (update: TaskUpdate) => void;

export interface Reason {
  // An entry module's reason carries a null moduleName, so treat it as optional.
  moduleName: string | null;
  // webpack: false when an optimization, such as one `sideEffects` allows, removed this dependency.
  active?: boolean;
}

export interface Module {
  id: string | number | null;
  name: string;
  // The absolute path of the module's source file in the webpack/rspack stats. The `name` field is
  // the group name (e.g. `./x.stories.tsx + 1 modules`).
  nameForCondition?: string;
  modules?: Pick<Module, 'name' | 'nameForCondition'>[];
  reasons?: Reason[];
}

export interface Stats {
  modules: Module[];
}

export interface FileDesc {
  contentHash?: string;
  contentLength: number;
  localPath: string;
  targetPath: string;
}

export interface TargetInfo {
  contentType: string;
  fileKey: string;
  filePath: string;
  formAction: string;
  formFields: Record<string, string>;
}

interface TurboSnapBailReasonBase {
  changedStorybookFiles?: string[];
  changedStaticFiles?: string[];
  changedExternalFiles?: string[];
  noAncestorBuild?: true;
  rebuild?: true;
}

type TurboSnapChangedPackageFilesSubreason =
  | 'baselineCheckoutFailed'
  | 'lockfileParseFailed'
  | 'lockfileSizeExceeded'
  | 'nodeModulesMissingInStats';

type TurboSnapInvalidChangedFilesSubreason =
  'ancestorMissing' | 'baselineDirty' | 'replacementFailed' | 'networkError' | 'gitCommandFailed';

type TurboSnapChangedStorybookFilesSubreason =
  // The allowlisted config file that changed.
  | StorybookConfigFileKind
  // A changed file reached `preview.*` or another preview annotation file by tracing, or a changed
  // file was itself a preview annotation file outside the allowlist.
  | 'importsOfPreviewConfig';

// All additional fields allowed for the `changedStorybookFiles` bail reason
export type ChangedStorybookFilesBailReason = TurboSnapBailReasonBase & {
  changedStorybookFiles: string[];
  changedPackageFiles?: never;
  invalidChangedFiles?: never;
  bailSubreason?: TurboSnapChangedStorybookFilesSubreason;
};

// All additional fields allowed for the `changedPackageFiles` bail reason
export type ChangedPackageFilesBailReason = TurboSnapBailReasonBase & {
  changedPackageFiles: string[];
  invalidChangedFiles?: never;
  bailSubreason?: TurboSnapChangedPackageFilesSubreason;
  lockfileKind?: string;
  lockfileSizeBytes?: number;
};

// All additional fields allowed for the `invalidChangedFiles` bail reason
export type InvalidChangedFilesBailReason = TurboSnapBailReasonBase & {
  changedPackageFiles?: never;
  invalidChangedFiles: true;
  bailSubreason?: TurboSnapInvalidChangedFilesSubreason;
};

type TurboSnapBailReason =
  | ChangedStorybookFilesBailReason
  | ChangedPackageFilesBailReason
  | InvalidChangedFilesBailReason
  // All remaining bail reasons
  | (TurboSnapBailReasonBase & {
      changedPackageFiles?: never;
      invalidChangedFiles?: never;
    });

export interface UntracedFile {
  filepath: string;
  glob: string;
}

export interface TurboSnap {
  unavailable?: boolean;
  // True when TurboSnap is on because the user left onlyChanged unset. Then a TurboSnap failure that
  // would fail the build turns it off for the build instead, and it stays quiet where it's unavailable.
  byDefault?: boolean;
  rootPath?: string;
  baseDir?: string;
  storybookDir?: string;
  staticDirs?: string[];
  globs?: string[];
  modules?: string[];
  tracedFiles?: string[];
  tracedPaths?: Set<string>;
  // The chain of files from the changed file (as it appears in `git diff`) to the Storybook
  // config or static file that triggered the bail.
  bailPath?: string[];
  changedDependencyNames?: Set<string>;
  changedManifestFiles?: Set<string>;
  affectedModuleIds?: Set<string | number>;
  bailReason?: TurboSnapBailReason;
  // Whether `preview-stats.json` has the config directory's `preview.*`, as a module or as the
  // importer of one. Set on every TurboSnap 1.0 run when the config directory has a `preview.*`
  // file, bailed or not, and sent to the index as `turboSnapPreviewConfigInStats`.
  previewConfigInStats?: boolean;
}

/**
 * The Index's TurboSnap 2.0 decision for a build it handles by file hashes
 * (`turboSnapMechanism: HASH_BASED`). The Index then ignores the CLI's 1.0 `onlyStoryFiles`.
 */
export interface HashBasedTurboSnap {
  /** True when TurboSnap 2.0 bailed for the whole build, so every test is captured. */
  bailed: boolean;
  /** Why it bailed, such as `NO_ANCESTORS`. Only set when `bailed` is. */
  bailReason?: string;
  /**
   * Set by the CLI, not the Index: the installed `@storybook/builder-vite` version when it leaves
   * Vite's virtual modules out of the stats and TurboSnap 2.0 bailed because the Storybook
   * configuration differs from every ancestor build. Upgrading Storybook stops those bails.
   */
  outdatedViteBuilder?: string;
}

/**
 * Which TurboSnap decided what a build captures, and whether it bailed to a full build. When the
 * Index applies TurboSnap 2.0, 1.0 may still trace, but its result doesn't decide the build.
 */
export type TurboSnapOutcome =
  | { mechanism: 'none' }
  | { mechanism: 'v1'; bailed: boolean }
  | ({ mechanism: 'v2' } & HashBasedTurboSnap);

// Mirrors the TurboSnap status values defined by the backend.
export type TurboSnapStatus = 'APPLIED' | 'BAILED' | 'UNAVAILABLE' | 'UNUSED';

export { type Configuration } from './lib/getConfiguration';
