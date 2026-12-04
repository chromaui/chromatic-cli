import path from 'path';

import { InitialContext, Options } from '..';
import dependentOption from '../ui/messages/errors/dependentOption';
import duplicatePatchBuild from '../ui/messages/errors/duplicatePatchBuild';
import incompatibleOptions from '../ui/messages/errors/incompatibleOptions';
import invalidOnlyStoryNames from '../ui/messages/errors/invalidOnlyStoryNames';
import invalidOwnerName from '../ui/messages/errors/invalidOwnerName';
import invalidPackageJson from '../ui/messages/errors/invalidPackageJson';
import invalidPatchBuild from '../ui/messages/errors/invalidPatchBuild';
import invalidReportPath from '../ui/messages/errors/invalidReportPath';
import invalidRepositorySlug from '../ui/messages/errors/invalidRepositorySlug';
import invalidSingularOptions from '../ui/messages/errors/invalidSingularOptions';
import missingProjectToken from '../ui/messages/errors/missingProjectToken';
import deprecatedOption from '../ui/messages/warnings/deprecatedOption';
import { isE2EBuild } from './e2eUtils';
import { resolveProjectToken } from './projectToken';

export const DEFAULT_LOG_FILE = 'chromatic.log';
export const DEFAULT_DIAGNOSTICS_FILE = 'chromatic-diagnostics.json';
const DEFAULT_REPORT_FILE = 'chromatic-build-{buildNumber}.xml';
export const DEFAULT_STORYBOOK_LOG_FILE = 'build-storybook.log';
const DEFAULT_E2E_LOG_FILE = 'build-archive.log';

const takeLast = (input?: string | string[]) => (Array.isArray(input) ? input.at(-1) : input);

const ensureArray = (input?: string | string[]) => {
  if (!input) return [];

  return Array.isArray(input) ? input : [input];
};

const trueIfSet = <T>(value: T) => ((value as unknown) === '' ? true : value);
// meow reads --only-changed as text, so --only-changed=false would otherwise be a branch glob.
const booleanIfText = <T>(value: T) => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
};
const defaultIfSet = <T>(value: T, fallback: T) => ((value as unknown) === '' ? fallback : value);
const defaultUnlessSet = <T>(value: T, fallback: T) =>
  ['', true, undefined].includes(value as any) ? fallback : value;
const undefinedIfEmpty = <T>(array: T[]) => {
  const filtered = array.filter(Boolean);
  return filtered.length > 0 ? filtered : undefined;
};

const stripUndefined = (object: Partial<Options>): Partial<Options> =>
  Object.fromEntries(Object.entries(object).filter(([_, v]) => v !== undefined));

const defaultUnlessSetOrFalse = (input: string | boolean | undefined, fallback: string) => {
  switch (typeof input) {
    case 'boolean':
      return input ? fallback : undefined;
    case 'string':
      return input || fallback;
    default:
      return;
  }
};

/**
 * Parse options set when executing the CLI.
 *
 * @param ctx The context set when executing the CLI.
 *
 * @returns An object containing parsed options
 */
// TODO: refactor this function
// eslint-disable-next-line complexity, max-statements
export const getPartialOptions = (ctx: InitialContext): Partial<Options> => {
  const { argv, env, flags, extraOptions, configuration, log } = ctx;

  const defaultOptions = {
    fromCI: !!process.env.CI,
    inAction: false,
    dryRun: false,
    debug: false,
    autoAcceptChanges: false,
    exitZeroOnChanges: false,
    exitOnceUploaded: false,
    diagnosticsFile: undefined,
    fileHashing: true,
    interactive: false,
    isLocalBuild: false,
    originalArgv: argv,

    onlyChanged: undefined,
    onlyStoryFiles: undefined,
    onlyStoryNames: undefined,
    untraced: undefined,
    externals: undefined,
    traceChanged: undefined,
    list: undefined,
    logFile: undefined,
    skip: undefined,
    forceRebuild: undefined,
    junitReport: undefined,
    zip: undefined,
    skipUpdateCheck: undefined,

    ignoreLastBuildOnBranch: undefined,
    preserveMissingSpecs: undefined,

    buildScriptName: undefined,
    buildCommand: undefined,
    playwright: undefined,
    cypress: undefined,
    vitest: undefined,
    outputDir: undefined,
    storybookBuildDir: undefined,
    storybookBaseDir: undefined,
    storybookConfigDir: undefined,
    storybookLogFile: undefined,

    ownerName: undefined,
    repositorySlug: undefined,
    branchName: undefined,
    patchHeadRef: undefined,
    patchBaseRef: undefined,
    uploadMetadata: undefined,
  };

  const [patchHeadReference, patchBaseReference] = (flags.patchBuild || '')
    .split('...')
    .filter(Boolean);
  const [branchName, branchOwner] = (flags.branchName || '').split(':').reverse();
  const [repositoryOwner, repositoryName, ...rest] = flags.repositorySlug?.split('/') || [];

  // We need to strip out undefined because they otherwise they override anyway
  const optionsFromFlags = stripUndefined({
    // An empty `--no-only-changed=` turns TurboSnap off, like the bare flag.
    onlyChanged: flags.noOnlyChanged === '' ? false : booleanIfText(trueIfSet(flags.onlyChanged)),
    noOnlyChanged: flags.noOnlyChanged || undefined,
    onlyStoryFiles: undefinedIfEmpty(ensureArray(flags.onlyStoryFiles)),
    onlyStoryNames: undefinedIfEmpty(ensureArray(flags.onlyStoryNames)),
    untraced: undefinedIfEmpty(ensureArray(flags.untraced)),
    externals: undefinedIfEmpty(ensureArray(flags.externals)),
    traceChanged: trueIfSet(flags.traceChanged),
    list: flags.list,
    logFile: defaultIfSet(flags.logFile, DEFAULT_LOG_FILE),
    fromCI: flags.ci,
    skip: trueIfSet(flags.skip),
    dryRun: flags.dryRun,
    fileHashing: flags.fileHashing,
    forceRebuild: trueIfSet(flags.forceRebuild),
    debug: flags.debug,
    diagnosticsFile: defaultUnlessSetOrFalse(flags.diagnosticsFile, DEFAULT_DIAGNOSTICS_FILE),
    junitReport: defaultIfSet(flags.junitReport, DEFAULT_REPORT_FILE),
    zip: flags.zip,
    skipUpdateCheck: flags.skipUpdateCheck,

    autoAcceptChanges: trueIfSet(flags.autoAcceptChanges),
    exitZeroOnChanges: trueIfSet(flags.exitZeroOnChanges),
    exitOnceUploaded: trueIfSet(flags.exitOnceUploaded),
    ignoreLastBuildOnBranch: flags.ignoreLastBuildOnBranch,
    // deprecated
    preserveMissingSpecs: flags.preserveMissing,

    buildScriptName: flags.buildScriptName,
    buildCommand: flags.buildCommand,
    playwright: trueIfSet(flags.playwright),
    cypress: trueIfSet(flags.cypress),
    vitest: trueIfSet(flags.vitest),
    outputDir: takeLast(flags.outputDir),
    storybookBuildDir: takeLast(flags.storybookBuildDir),
    storybookBaseDir: flags.storybookBaseDir,
    storybookConfigDir: flags.storybookConfigDir,

    ownerName: branchOwner || repositoryOwner,
    repositorySlug: flags.repositorySlug,
    branchName,
    patchHeadRef: patchHeadReference,
    patchBaseRef: patchBaseReference,
    uploadMetadata: flags.uploadMetadata,
  });

  // We need to parse boolean values and set their defaults
  const {
    logFile,
    diagnosticsFile,
    junitReport,
    storybookLogFile,
    gitTimeout,
    ...restOfConfiguration
  } = configuration || {};
  const configurationOptions: Partial<Options> = stripUndefined({
    ...restOfConfiguration,
    // The configuration file sets gitTimeout in seconds; options carry milliseconds.
    gitTimeout: gitTimeout === undefined ? undefined : gitTimeout * 1000,
    logFile: defaultUnlessSetOrFalse(logFile, DEFAULT_LOG_FILE),
    diagnosticsFile: defaultUnlessSetOrFalse(diagnosticsFile, DEFAULT_DIAGNOSTICS_FILE),
    junitReport: defaultUnlessSetOrFalse(junitReport, DEFAULT_REPORT_FILE),
  });

  const partialOptions: Partial<Options> = {
    ...defaultOptions,
    ...configurationOptions,
    ...optionsFromFlags,
    projectToken: resolveProjectToken({
      flag: takeLast(flags.projectToken),
      configToken: configuration?.projectToken,
      env,
    })?.token,
    // Use the flag when it's passed, otherwise the config file. False keeps no log; true, empty or
    // absent logs to the default file. Options types this as a string, but both the config file and
    // `--no-storybook-log-file` can set false.
    // We should rename this flag so it makes more sense in E2E contexts
    storybookLogFile: defaultUnlessSet(
      flags.storybookLogFile ?? (storybookLogFile as Options['storybookLogFile']),
      flags.playwright || flags.cypress || flags.vitest
        ? DEFAULT_E2E_LOG_FILE
        : DEFAULT_STORYBOOK_LOG_FILE
    ),
    ...extraOptions,

    // This option is sort of weird
    interactive:
      !process.env.CI &&
      !flags.ci &&
      !flags.debug &&
      !!flags.interactive &&
      !!process.stdout.isTTY &&
      process.env.NODE_ENV !== 'test',
  };

  if (partialOptions.debug) {
    log.setLevel('debug');
    log.setInteractive(false);
  }

  // Write a log file by default. A custom path (flag or config) is respected; disable with
  // `--no-log-file`. An explicitly configured path (or `--debug`) is persistent and kept once the
  // run is completed. The default is temporary and cleaned up after the run.
  partialOptions.persistLogFile =
    typeof partialOptions.logFile === 'string' || !!partialOptions.debug;
  partialOptions.logFile ??= DEFAULT_LOG_FILE;

  // The diagnostics file follows the same persistence rules above but with `--diagnostics-file`
  // instead.
  partialOptions.persistDiagnosticsFile =
    typeof partialOptions.diagnosticsFile === 'string' || !!partialOptions.debug;
  if (partialOptions.debug || partialOptions.uploadMetadata) {
    // Implicitly enable the diagnostics file unless it's already enabled or explicitly disabled.
    partialOptions.diagnosticsFile = partialOptions.diagnosticsFile ?? DEFAULT_DIAGNOSTICS_FILE;
  }

  if (repositoryOwner && (!repositoryName || rest.length > 0)) {
    throw new Error(invalidRepositorySlug());
  }

  if (branchOwner && repositoryOwner && branchOwner !== repositoryOwner) {
    throw new Error(invalidOwnerName(branchOwner, repositoryOwner));
  }

  if (flags.patchBuild) {
    if (!partialOptions.patchHeadRef || !partialOptions.patchBaseRef) {
      throw new Error(invalidPatchBuild());
    }
    if (partialOptions.patchHeadRef === partialOptions.patchBaseRef) {
      throw new Error(duplicatePatchBuild());
    }
  }

  if (partialOptions.onlyStoryNames?.some((glob) => !/[\w*]\/[\w*]/.test(glob))) {
    throw new Error(invalidOnlyStoryNames());
  }

  // We can only have one of these arguments
  const singularOptions = {
    storybookBuildDir: '--storybook-build-dir',
    playwright: '--playwright',
    cypress: '--cypress',
    vitest: '--vitest',
  };
  const foundSingularOptions = Object.keys(singularOptions).filter(
    (name) => !!partialOptions[name]
  );

  if (foundSingularOptions.length > 1) {
    throw new Error(
      invalidSingularOptions(foundSingularOptions.map((key) => singularOptions[key]))
    );
  }

  if (partialOptions.onlyChanged && partialOptions.onlyStoryFiles) {
    throw new Error(invalidSingularOptions(['--only-changed', '--only-story-files']));
  }
  if (partialOptions.onlyChanged && partialOptions.onlyStoryNames) {
    throw new Error(invalidSingularOptions(['--only-changed', '--only-story-names']));
  }
  if (partialOptions.onlyStoryNames && partialOptions.onlyStoryFiles) {
    throw new Error(invalidSingularOptions(['--only-story-files', '--only-story-names']));
  }

  // TurboSnap is on unless onlyChanged is false, so these only conflict with turning it off.
  if (partialOptions.onlyChanged === false) {
    if (partialOptions.untraced) {
      throw new Error(incompatibleOptions(['--untraced', '--no-only-changed']));
    }
    if (partialOptions.externals) {
      throw new Error(incompatibleOptions(['--externals', '--no-only-changed']));
    }
    if (partialOptions.traceChanged) {
      throw new Error(incompatibleOptions(['--trace-changed', '--no-only-changed']));
    }
  }

  if (partialOptions.junitReport && partialOptions.exitOnceUploaded) {
    throw new Error(incompatibleOptions(['--junit-report', '--exit-once-uploaded']));
  }

  if (partialOptions.buildScriptName && partialOptions.buildCommand) {
    throw new Error(incompatibleOptions(['--build-script-name', '--build-command']));
  }

  // --build-command can put the built Storybook anywhere. Rather than reading through the value,
  // we require `--output-dir` to avoid the issue.
  if (partialOptions.buildCommand && !partialOptions.outputDir) {
    throw new Error(dependentOption('--build-command', '--output-dir'));
  }

  if (
    typeof partialOptions.junitReport === 'string' &&
    path.extname(partialOptions.junitReport) !== '.xml'
  ) {
    throw new Error(invalidReportPath());
  }

  return partialOptions;
};

/**
 * Parse options set when executing the CLI.
 *
 * @param ctx The context set when executing the CLI.
 * @param partialOptions Precomputed partial options used during preflight checks.
 *
 * @returns An object containing parsed options
 */
// TODO: refactor this function
export default function getOptions(
  ctx: InitialContext,
  partialOptions = getPartialOptions(ctx)
): Options {
  const { flags, log, packageJson, packagePath } = ctx;
  const { storybookBuildDir } = partialOptions;
  let { buildScriptName } = partialOptions;

  if (!partialOptions.projectToken && !partialOptions.userToken) {
    throw new Error(missingProjectToken());
  }

  // All options are validated and can now be used
  const options = partialOptions as Options;

  if (flags.preserveMissing) {
    log.info('');
    log.info(deprecatedOption({ flag: 'preserveMissing' }));
  }

  // Build Storybook
  if (storybookBuildDir) {
    return options;
  }

  if (partialOptions.buildCommand) {
    return options;
  }

  if (isE2EBuild(options)) {
    return options;
  }

  if (typeof packageJson !== 'object' || typeof packageJson.scripts !== 'object') {
    log.error(invalidPackageJson(packagePath));
    process.exit(252);
  }

  buildScriptName = findBuildScriptName(packageJson.scripts, buildScriptName);

  // The missingBuildScriptName throw that previously lived here has moved to
  // storybookInfo.ts, where it is gated on !isReactNativeApp. It could not remain
  // here because isReactNativeApp is only known after auth runs — too late for
  // option parsing. The finding/defaulting logic above stays here because
  // getStorybookMetadata reads options.buildScriptName during the storybookInfo task
  // and needs the value resolved before that task runs.
  return { ...options, buildScriptName };
}

/**
 * Resolves the package.json script that builds Storybook.
 *
 * @param scripts The project's package.json scripts.
 * @param buildScriptName The script name the user asked for, if any.
 *
 * @returns The user's script name, or the one that looks like a Storybook build.
 */
export function findBuildScriptName(
  scripts: Record<string, string> = {},
  buildScriptName?: string
) {
  if (buildScriptName) {
    return buildScriptName;
  }

  if (scripts['build-storybook']) {
    return 'build-storybook';
  }

  const [key] =
    Object.entries(scripts).find(([, command]) => command.startsWith('build-storybook')) || [];
  return key ?? 'build-storybook';
}
