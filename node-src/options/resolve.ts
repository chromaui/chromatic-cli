import type { Environment } from '../lib/getEnvironment';
import type { Logger } from '../lib/log';
import missingProjectToken from '../ui/messages/errors/missingProjectToken';
import { configurationInOptionUnits } from './configuration';
import {
  DEFAULT_DIAGNOSTICS_FILE,
  DEFAULT_E2E_LOG_FILE,
  DEFAULT_LOG_FILE,
  DEFAULT_STORYBOOK_LOG_FILE,
  listOf,
} from './readers';
import { hasFlag, type Row } from './rows';
import { SECTIONS } from './sections';
import type { Configuration, Flags, Options } from './types.generated';
import { validateOptions } from './validate';

/**
 * The layer an option's value came from. Each layer beats the ones listed before it:
 *
 * - `fallback`: the value when nothing sets the option, such as `dryRun: false`.
 * - `environment`: a variable, such as `CI` for `fromCI`, or `CHROMATIC_PROJECT_TOKEN`.
 * - `config`: the config file.
 * - `packageScript`: a flag the package.json script that runs Chromatic passes, such as
 *   `--only-changed` in `"chromatic": "chromatic --only-changed"`. A build sees these as flags, so
 *   only doctor, which reads the script, passes them apart, to name the script to edit. Flags on
 *   the command line come after the script's, so they beat it.
 * - `flag`: a CLI flag, or a flag the Action or a Node API caller passes to `run()`.
 * - `override`: `run({ options })`, as the Action and the Visual Tests addon pass it.
 * - `derived`: worked out by the run, such as `originalArgv`, or from other options, such as
 *   `interactive` and `persistLogFile`.
 *
 * Init reads it to say where a build's project token comes from, and doctor to name the script an
 * option came from, since editing the config file changes nothing for an option a flag sets. To
 * change which value wins, edit the layers in `resolveOptions`, never a reader of `sources`.
 */
type OptionSource =
  'fallback' | 'environment' | 'config' | 'packageScript' | 'flag' | 'override' | 'derived';

type Sources = { [K in keyof Options]?: OptionSource };

// The options a run has when nothing sets them. A new option needs a line only for a default; the
// undefined ones keep their keys' places, so the diagnostics file lists options as it always has.
const fallbacks = (argv: string[]) => ({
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
  branchName: '',
  patchHeadRef: undefined,
  patchBaseRef: undefined,
  uploadMetadata: undefined,
});

// The GitHub Action's own defaults, which differ from the CLI's, such as exiting 0 on changes
// outside a merge queue. GitHub names a merge queue's event `merge_group` in this variable, which
// the Action reads as `context.eventName`.
function actionFallbacks() {
  const run = { mergeQueue: process.env.GITHUB_EVENT_NAME === 'merge_group' };
  const values: Record<string, unknown> = {};
  for (const { rows } of SECTIONS) {
    for (const [key, row] of Object.entries<Row>(rows)) {
      if ('actionDefault' in row && row.actionDefault) values[key] = row.actionDefault(run);
    }
  }
  return values;
}

const definedOnly = (values: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));

// How resolveOptions reads a row's flag, or undefined when the row has none it reads.
function flagReader(row: Row): ((value: never, flags: Flags) => unknown) | undefined {
  if (!('flag' in row) || 'notOn' in row.value || (!hasFlag(row) && !row.flagType)) return;
  if (row.fromFlag) return 'notOn' in row.fromFlag ? undefined : row.fromFlag;
  return row.repeatable ? listOf : (value) => value;
}

// run({ options }), each value read through its row's fromOverride, so validation and every reader
// see what a flag or the config file would have set, such as `false` for the text `"false"`.
function overridesRead(overrides: Partial<Options>) {
  const values: Record<string, unknown> = { ...overrides };
  for (const { rows } of SECTIONS) {
    for (const [key, row] of Object.entries<Row>(rows)) {
      if ('fromOverride' in row && row.fromOverride && values[key] !== undefined) {
        values[key] = row.fromOverride(values[key] as never);
      }
    }
  }
  return values;
}

// What the flags set, each read through its row, plus the flags that set other options.
function flagValues(flags: Flags) {
  const values: Record<string, unknown> = {};
  for (const { rows } of SECTIONS) {
    for (const [key, row] of Object.entries<Row>(rows)) {
      const read = flagReader(row);
      if (read) values[key] = read(flags[key as keyof Flags] as never, flags);
    }
  }
  const [branchName, branchOwner] = (flags.branchName || '').split(':').reverse();
  const [repositoryOwner] = flags.repositorySlug?.split('/') || [];
  const [patchHead, patchBase] = (flags.patchBuild || '').split('...').filter(Boolean);
  return definedOnly({
    ...values,
    fromCI: flags.ci,
    ownerName: branchOwner || repositoryOwner,
    branchName: flags.branchName === undefined ? undefined : branchName,
    patchHeadRef: patchHead,
    patchBaseRef: patchBase,
  });
}

/**
 * Every option's value and the layer it came from: the only place that decides which of the
 * fallbacks, the environment, the config file, the flags and `run({ options })` wins. It reads no
 * files; the caller loads the config file and reads `package.json`.
 *
 * @param input What the run was given.
 * @param input.argv The arguments the run started with.
 * @param input.flags The flags, as the parser or the Action read them.
 * @param input.configuration The config file's contents, in its own units.
 * @param input.packageScript The flags the package.json script that runs Chromatic passes. Only
 * doctor passes them.
 * @param input.env The run's environment, for `CHROMATIC_PROJECT_TOKEN`.
 * @param input.overrides `run({ options })`, which beats the config file and the flags. The
 * derived layer still sets `interactive`, `persistLogFile` and `persistDiagnosticsFile` after it.
 * @param input.log The run's logger, set to debug before validating when `debug` is on, so an
 * option error prints the way the rest of a debug run does.
 *
 * @returns The options and their sources.
 *
 * @throws {Error} When options don't go together, with the message the CLI prints.
 */
export function resolveOptions(input: {
  argv: string[];
  flags: Flags;
  configuration?: Configuration;
  packageScript?: Flags;
  env: Pick<Environment, 'CHROMATIC_PROJECT_TOKEN'>;
  overrides?: Partial<Options>;
  log?: Pick<Logger, 'setLevel' | 'setInteractive'>;
}): { options: Partial<Options>; sources: Sources } {
  const options: Record<string, any> = {};
  const sources: Record<string, OptionSource> = {};
  const layer: Layer = (source, values = {}) => {
    for (const [key, value] of Object.entries(values)) {
      options[key] = value;
      sources[key] = source;
    }
  };
  layerInputs(input, { options, sources }, layer);
  layerDerived(input.flags, options, layer);
  if (options.debug) {
    input.log?.setLevel('debug');
    input.log?.setInteractive(false);
  }
  // A build reads the script's flags and the command line's as one list.
  validateOptions(options, { ...input.packageScript, ...definedOnly({ ...input.flags }) });
  return { options, sources };
}

type Layer = (source: OptionSource, values?: Record<string, unknown>) => void;
interface Resolving {
  options: Record<string, any>;
  sources: Record<string, OptionSource>;
}

// Sets what the run was given, one layer at a time, each beating the layers before it.
function layerInputs(
  input: Parameters<typeof resolveOptions>[0],
  { options, sources }: Resolving,
  layer: Layer
) {
  const { argv, configuration = {}, env, overrides } = input;
  layer('fallback', fallbacks(argv));
  if (overrides?.inAction) layer('fallback', actionFallbacks());
  // Two of them aren't fallbacks: the CI variable sets one, and the run's arguments the other.
  sources.fromCI = 'environment';
  sources.originalArgv = 'derived';
  layer('environment', definedOnly({ projectToken: env.CHROMATIC_PROJECT_TOKEN }));
  layer('config', definedOnly({ ...configurationInOptionUnits(configuration) }));
  layerFlags(input, layer);
  // The first of the flag, the config file and the variable that is set wins, even when empty.
  if (options.projectToken === '') options.projectToken = undefined;
  // False keeps no log. True, empty or unset logs to the default file, which E2E builds name for
  // their archive build, whether a flag or the config file makes the build E2E.
  if (['', true, undefined].includes(options.storybookLogFile)) {
    const e2e = options.playwright || options.cypress || options.vitest;
    options.storybookLogFile = e2e ? DEFAULT_E2E_LOG_FILE : DEFAULT_STORYBOOK_LOG_FILE;
  }
  layer('override', overrides && overridesRead(overrides));
}

// The package script's flags, then the command line's, which come after them in a build.
function layerFlags({ packageScript, flags }: Parameters<typeof resolveOptions>[0], layer: Layer) {
  if (packageScript) layer('packageScript', flagValues(packageScript));
  layer('flag', flagValues(flags));
}

/**
 * Whether the run may ask questions and redraw its output: in a terminal, outside CI and tests,
 * and without --ci, --debug or --no-interactive. `resolveOptions` derives `interactive` from it,
 * and doctor asks by it too, before it resolves any project's options.
 *
 * @param flags The main command's flags.
 *
 * @returns true when the run is interactive.
 */
export const isInteractive = (flags: Flags) =>
  !process.env.CI &&
  !flags.ci &&
  !flags.debug &&
  !!flags.interactive &&
  !!process.stdout.isTTY &&
  process.env.NODE_ENV !== 'test';

// Works out the options that follow from the others, after every layer.
function layerDerived(flags: Flags, options: Record<string, any>, layer: Layer) {
  layer('derived', { interactive: isInteractive(flags) });
  // A log file is written by default, unless it's set to false. A path from a flag or the config
  // file, or --debug, keeps it after the run; the default file is removed.
  layer('derived', { persistLogFile: typeof options.logFile === 'string' || !!options.debug });
  if ((options.logFile ?? undefined) === undefined)
    layer('fallback', { logFile: DEFAULT_LOG_FILE });
  // The diagnostics file is kept on the same terms, and --debug or --upload-metadata turn it on
  // unless it's set, to a path or to false.
  layer('derived', {
    persistDiagnosticsFile: typeof options.diagnosticsFile === 'string' || !!options.debug,
  });
  if (
    (options.debug || options.uploadMetadata) &&
    (options.diagnosticsFile ?? undefined) === undefined
  ) {
    layer('derived', { diagnosticsFile: DEFAULT_DIAGNOSTICS_FILE });
  }
}

/**
 * Stops a run that has no project token and no user token, which `resolveOptions` leaves to the
 * caller: a run that `--skip` skips needs no token.
 *
 * @param options The resolved options.
 *
 * @throws {Error} When the options have neither token.
 */
export function requireProjectToken(options: Partial<Options>): asserts options is Options {
  if (!options.projectToken && !options.userToken) {
    throw new Error(missingProjectToken());
  }
}
