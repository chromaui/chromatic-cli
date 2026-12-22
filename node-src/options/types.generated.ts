// Generated from the option rows in node-src/options/sections/. Edit a row, then run
// `yarn generate:options`; a test fails while this file is stale.
//
// - Flags: every row with a flag. A flag that takes a value is a string, a repeatable one a list,
//   one with choices one of them, and any other a boolean, unless the row sets flagType.
// - Configuration: every row with a config schema, as the schema reads the config file, each key
//   optional and allowed to be undefined.
// - Options: every row with a value, as required<T>() or optional<T>() states it.

import type { InitialContext } from '..';
import type { Environment } from '../lib/getEnvironment';
import type { Logger } from '../lib/log';
import type { PublicContext, TaskProgress } from '../types';

export interface Flags {
  projectToken?: string | string[];
  configFile?: string;
  buildScriptName?: string;
  buildCommand?: string;
  outputDir?: string[];
  storybookBuildDir?: string[];
  vitest?: boolean;
  playwright?: boolean;
  cypress?: boolean;
  onlyChanged?: string;
  noOnlyChanged?: string;
  externals?: string[];
  untraced?: string[];
  storybookBaseDir?: string;
  storybookConfigDir?: string;
  traceChanged?: string;
  autoAcceptChanges?: string;
  exitZeroOnChanges?: string;
  exitOnceUploaded?: string;
  skip?: string;
  ci?: boolean;
  branchName?: string;
  repositorySlug?: string;
  patchBuild?: string;
  ignoreLastBuildOnBranch?: string;
  forceRebuild?: string;
  onlyStoryFiles?: string[];
  onlyStoryNames?: string[];
  list?: boolean;
  zip?: boolean;
  fileHashing?: boolean;
  uploadMetadata?: boolean;
  skipUpdateCheck?: boolean;
  dryRun?: boolean;
  debug?: boolean;
  logLevel?: 'silent' | 'error' | 'warn' | 'info' | 'debug';
  logFile?: string;
  logPrefix?: string;
  diagnosticsFile?: string;
  storybookLogFile?: string;
  junitReport?: string;
  interactive?: boolean;
}

export interface Configuration {
  projectToken?: string | undefined;
  projectId?: string | undefined;
  $schema?: string | undefined;
  buildScriptName?: string | undefined;
  buildCommand?: string | undefined;
  outputDir?: string | undefined;
  storybookBuildDir?: string | undefined;
  reactNative?:
    | {
        iosBuildCommand?: string | undefined;
        androidBuildCommand?: string | undefined;
        androidBuildArchitectures?: string[] | undefined;
        excludeStoryIds?: string[] | undefined;
      }
    | undefined;
  vitest?: boolean | undefined;
  playwright?: boolean | undefined;
  cypress?: boolean | undefined;
  onlyChanged?: string | boolean | undefined;
  externals?: string[] | undefined;
  untraced?: string[] | undefined;
  storybookBaseDir?: string | undefined;
  storybookConfigDir?: string | undefined;
  traceChanged?: string | boolean | undefined;
  autoAcceptChanges?: string | boolean | undefined;
  exitZeroOnChanges?: string | boolean | undefined;
  exitOnceUploaded?: string | boolean | undefined;
  skip?: string | boolean | undefined;
  ignoreLastBuildOnBranch?: string | undefined;
  gitTimeout?: number | undefined;
  onlyStoryFiles?: string[] | undefined;
  onlyStoryNames?: string[] | undefined;
  zip?: boolean | undefined;
  fileHashing?: boolean | undefined;
  uploadMetadata?: boolean | undefined;
  skipUpdateCheck?: boolean | undefined;
  debug?: boolean | undefined;
  logFile?: string | boolean | undefined;
  diagnosticsFile?: string | boolean | undefined;
  storybookLogFile?: string | boolean | undefined;
  junitReport?: string | boolean | undefined;
}

export interface Options {
  projectToken: string;
  configFile?: string | undefined;
  projectId?: string | undefined;
  $schema?: string | undefined;
  buildScriptName: string | undefined;
  buildCommand: string | undefined;
  outputDir: string;
  storybookBuildDir: string;
  reactNative?:
    | {
        iosBuildCommand?: string | undefined;
        androidBuildCommand?: string | undefined;
        androidBuildArchitectures?: string[] | undefined;
        excludeStoryIds?: string[] | undefined;
      }
    | undefined;
  vitest: boolean | undefined;
  playwright: boolean | undefined;
  cypress: boolean | undefined;
  /** Unset turns TurboSnap on by default; see resolveOnlyChanged. */
  onlyChanged?: string | boolean;
  /** Branch glob where TurboSnap stays off even when onlyChanged turns it on. */
  noOnlyChanged?: string;
  externals: string[] | undefined;
  untraced: string[] | undefined;
  storybookBaseDir: string | undefined;
  storybookConfigDir: string | undefined;
  traceChanged: string | boolean;
  autoAcceptChanges: string | boolean;
  exitZeroOnChanges: string | boolean;
  exitOnceUploaded: string | boolean;
  skip: string | boolean;
  branchName: string;
  repositorySlug: string | undefined;
  ignoreLastBuildOnBranch: string | undefined;
  forceRebuild: string | boolean;
  /**
   * Timeout for each git command, in milliseconds. The configuration file's `gitTimeout` is in
   * seconds; the row's `fromConfig` converts it.
   */
  gitTimeout?: number;
  onlyStoryFiles: string[] | undefined;
  onlyStoryNames: string[] | undefined;
  list: boolean | undefined;
  zip: boolean | undefined;
  fileHashing: boolean | undefined;
  uploadMetadata?: boolean | undefined;
  skipUpdateCheck: boolean | undefined;
  dryRun: boolean | undefined;
  debug: boolean;
  logLevel?: 'debug' | 'silent' | 'error' | 'warn' | 'info' | undefined;
  logFile?: string | undefined;
  logPrefix?: string | undefined;
  diagnosticsFile?: string | undefined;
  storybookLogFile: string | undefined;
  junitReport?: string | undefined;
  interactive: boolean;
  userToken?: string;
  inAction: boolean;
  isLocalBuild: boolean;
  url?: string;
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
  /** Session ID */
  sessionId?: string;
  /** Environment variables */
  env?: Environment;
  fromCI: boolean;
  originalArgv: string[];
  /**
   * Whether the log file should be kept after the run (true when a path was explicitly configured
   * or --debug is set).
   */
  persistLogFile?: boolean;
  /**
   * Whether the diagnostics file should be kept after the run (true when a path was explicitly
   * configured or --debug is set).
   */
  persistDiagnosticsFile?: boolean;
  ownerName: string;
  patchHeadRef: string;
  patchBaseRef: string;
}
