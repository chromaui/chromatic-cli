import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import JSON5 from 'json5';

import { getBranch } from '../../node-src/git';
import { getConfiguration } from '../../node-src/lib/getConfiguration';
import getEnvironment from '../../node-src/lib/getEnvironment';
import { findConfigDirectory, findConfigFlags } from '../../node-src/lib/getStorybookMetadata';
import { getStorybookProjectRoot } from '../../node-src/lib/getStorybookProjectRoot';
import { isFile } from '../../node-src/lib/pathKind';
import { projectEnvironment } from '../../node-src/lib/projectToken';
import { resolveOptions } from '../../node-src/options';
import { findBuildScriptName } from '../../node-src/storybook';
import type { Flags, Options } from '../../node-src/types';
import pkg from '../../package.json';
import type { Fix } from './checks';
import { packageScriptFlags, scriptUploadsPrebuilt } from './chromaticScript';
import type { CliVersions } from './cliVersion';
import { findGitRoot, repositoryAt, silentLog, unlessTimedOut } from './git';
import { countGlobMatches } from './globMatches';
import { installableVersion, namedPackageManager, type PackageManager } from './install';
import type { TokenLookup } from './projectId';
import { decideReactNative, prebuiltDetails, reactNativeDetails } from './reactNativeInput';
import { isEditableJson, readJson, rewriteJson } from './shared';

/** The options doctor checks, merged by the main command's own option handling. */
type CheckedOptions = Partial<Options>;

export interface DoctorInput {
  cwd: string;
  gitRoot?: string;
  /** How many repository files each untraced and externals glob matches, and each suggestion. */
  globMatches: Map<string, number>;
  /** For each `**\/` suggestion, the folders its matches are in, where the rest of the glob starts. */
  globFolders: Map<string, Set<string>>;
  branch?: string;
  configFile?: string;
  /** The config file's raw contents, so fixes can rewrite it. */
  configJson?: Record<string, any>;
  /** Which keys came from the config file, so fixes only touch the file for those. */
  configKeys: Set<string>;
  /** The options a flag sets, which wins over the config file, so a fix there does nothing. */
  flagKeys: Set<string>;
  /** Whether fixes can edit the config file: JSON or JSONC, which keeps its comments, or no file yet. */
  configEditable: boolean;
  /**
   * The options a build sees: the chromatic script's flags doctor can read over the config file,
   * with doctor's own on top.
   */
  options: CheckedOptions;
  /** Where each option's value came from, such as the config file or the chromatic script. */
  sources: ReturnType<typeof resolveOptions>['sources'];
  /** The package script that runs Chromatic, when doctor read its flags into the options. */
  chromaticScript?: string;
  packageJsonPath?: string;
  packageJson?: Record<string, any>;
  /** The package manager the project's packageManager field or lockfile names, if any. */
  packageManager?: PackageManager;
  /**
   * The chromatic version the fix that adds it writes: this CLI's own, or the newest release the
   * package manager's minimum release age lets it install.
   */
  chromaticVersion: string;
  /** The variables a build from cwd sees: the environment plus its .env, read once per load. */
  environment: ReturnType<typeof projectEnvironment>;
  /**
   * Whether this is a React Native Storybook, which Chromatic builds as an app: the project's own
   * setting when Chromatic told it, else a guess from the config a build reads.
   */
  reactNative: boolean;
  /** Whether the config a build reads and the build options say React Native, whatever Chromatic says. */
  reactNativeGuess: boolean;
  /** The installed `@storybook/react-native`, as the build finds it. */
  reactNativeVersion?: string;
  /**
   * The Storybook config directory a build would read, resolved by the build's own code. With only
   * the chromatic script's -d, the one its build script names, since CI builds Storybook with it.
   */
  storybookConfigDirectory: string;
  /**
   * With storybookBuildDir, the config directory the upload reads: Chromatic doesn't run the build
   * script then, so not its -c.
   */
  uploadConfigDirectory?: string;
  /**
   * The Storybook version the build the chromatic script runs finds, which decides its stats flag.
   * Looked up after loading, and only when the build command check needs it.
   */
  storybookVersion?: string;
  /** Why storybookBuildDir isn't a usable Storybook build, from the build's own validation. */
  buildDirectoryError?: string;
  /** The stats file a build finds in storybookBuildDir, looked up as the build looks for it. */
  buildStatsFile?: string;
  /**
   * Whether a build uploads a prebuilt Storybook, set here or in the chromatic script. CI may pass
   * it too, which doctor can't see.
   */
  prebuilt: boolean;
  /** The installed chromatic and the latest release. */
  cliVersions?: CliVersions;
  /** What Chromatic says about the project token, when there's one. */
  projectLookup?: TokenLookup;
}

function nearestPackageJson(cwd: string, stopAt?: string) {
  for (let directory = cwd; ; directory = path.dirname(directory)) {
    const file = path.join(directory, 'package.json');
    if (isFile(file)) return file;
    if (directory === stopAt || directory === path.dirname(directory)) return undefined;
  }
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Loads the config file as the main command does, and decides whether fixes may rewrite it.
 *
 * @param cwd Working directory Chromatic runs from.
 * @param flags The main command's flags, for --config-file.
 *
 * @returns The parsed configuration, the file's path and contents, or the error loading it.
 */
async function readConfigFile(cwd: string, flags: Flags) {
  let configuration: Record<string, any> = {};
  try {
    configuration = await getConfiguration(flags.configFile);
  } catch (err) {
    return { configuration, configError: errorMessage(err), configEditable: false };
  }
  if (!configuration.configFile) return { configuration, configEditable: true };
  const configFile = path.resolve(cwd, configuration.configFile);
  const configText = readFileSync(configFile, 'utf8');
  return {
    configuration,
    configFile,
    configJson: JSON5.parse<Record<string, any>>(configText),
    // Fixes edit JSON and JSONC in place, keeping comments; other JSON5 syntax can't be edited.
    configEditable: isEditableJson(configText),
  };
}

/**
 * The options a build from cwd would see.
 *
 * @param environment The variables a build from cwd sees, for its project token.
 * @param argv The arguments doctor got.
 * @param flags The main command's flags parsed from argv.
 * @param configuration The config file's contents.
 * @param packageScript The chromatic script's flags, if doctor reads them.
 *
 * @returns The options and their sources, or none and the error a build would stop with.
 */
function readOptions(
  environment: DoctorInput['environment'],
  argv: string[],
  flags: Flags,
  configuration: Record<string, any>,
  packageScript?: ReturnType<typeof packageScriptFlags>
): { options: CheckedOptions; sources: DoctorInput['sources']; optionsError?: string } {
  try {
    const { CHROMATIC_PROJECT_TOKEN } = environment;
    const input = {
      argv,
      flags,
      configuration,
      packageScript: packageScript?.flags,
      env: { ...getEnvironment(), CHROMATIC_PROJECT_TOKEN },
    };
    return resolveOptions(input);
  } catch (err) {
    return { options: {}, sources: {}, optionsError: errorMessage(err) };
  }
}

/**
 * The options a flag sets, which a config file fix can't change. These are the flags passed, not
 * the options whose value came from a flag, so --no-externals still counts; CAP-6296 moves this to
 * `resolveOptions`' sources, which changes what doctor reports.
 *
 * @param flags The main command's flags.
 * @param parserDefaults The flags the parser filled in, which aren't the user's choice.
 *
 * @returns The flag names.
 */
function flagSet(flags: Flags, parserDefaults: ReadonlySet<string> | undefined) {
  const keys = Object.entries(flags)
    .filter(([key, value]) => !parserDefaults?.has(key) && value !== undefined)
    .filter(([, value]) => !Array.isArray(value) || value.length > 0);
  return new Set(keys.map(([key]) => key));
}

/**
 * The options of the build the chromatic script runs: the script's flags over the config file,
 * with doctor's own on top.
 *
 * @param unscripted The options without the script's flags.
 * @param read Reads the options with the script's flags.
 * @param script The script's name and the flags doctor can read, or false when the config file
 * didn't load.
 *
 * @returns Those options, their sources and the script's name, even when the options without
 * them don't work, since a script flag can fix them, such as --only-changed with externals in the
 * config file; or the options without the script's flags when there's no script doctor can read
 * or a build stops on its flags, which the build-command checks name the script for.
 */
function withScriptFlags(
  unscripted: ReturnType<typeof readOptions>,
  read: (script: ReturnType<typeof packageScriptFlags>) => ReturnType<typeof readOptions>,
  script: ReturnType<typeof packageScriptFlags> | false
): ReturnType<typeof readOptions> & { chromaticScript?: string } {
  if (!script) return unscripted;
  const scripted = read(script);
  return scripted.optionsError ? unscripted : { ...scripted, chromaticScript: script.name };
}

/**
 * The repository root and branch, read as a build reads them, with the options' `gitTimeout`.
 *
 * @param cwd Working directory Chromatic runs from.
 * @param options The options a build would see.
 *
 * @returns The root and branch, each unset when git can't tell, such as outside a repository.
 */
async function readCheckout(cwd: string, options: CheckedOptions) {
  const gitRoot = await findGitRoot(cwd, options);
  if (!gitRoot) return {};
  // A detached HEAD reads as `HEAD`, as in a build. Like a missing root, a failure leaves it unset.
  const branch = await getBranch(repositoryAt(cwd, options)).catch(unlessTimedOut(undefined));
  return { gitRoot, branch };
}

/**
 * Reads the config file, flags, environment and package.json the way the main command does, with
 * its own option handling, so doctor sees the options a build from this directory would see.
 *
 * @param input What the caller already knows.
 * @param input.cwd Working directory Chromatic runs from.
 * @param input.argv The arguments doctor got, which the main command's parser reads.
 * @param input.flags The main command's flags parsed from argv.
 * @param input.parserDefaults The flags the parser filled in, which the user didn't pass.
 * @param input.lookUp Asks Chromatic about the project token, given the one the options name.
 *
 * @returns The input for runChecks, plus an error if the config file or the options are broken.
 */
export async function loadDoctorInput(input: {
  cwd: string;
  argv: string[];
  flags: Flags;
  parserDefaults?: ReadonlySet<string>;
  lookUp?: (optionsToken?: string) => Promise<TokenLookup> | undefined;
}): Promise<{ doctorInput: DoctorInput; configError?: string; optionsError?: string }> {
  const { cwd, flags, argv } = input;
  const environment = projectEnvironment(cwd);
  const config = await readConfigFile(cwd, flags);
  const { configError } = config;
  // A config file that doesn't load leaves no options.
  const read = (script?: ReturnType<typeof packageScriptFlags>): ReturnType<typeof readOptions> =>
    configError
      ? { options: {}, sources: {} }
      : readOptions(environment, argv, flags, config.configuration, script);
  // The options without the chromatic script's flags find the repository and its package.json.
  const unscripted = read();
  const flagKeys = flagSet(flags, input.parserDefaults);
  const { gitRoot, branch } = await readCheckout(cwd, unscripted.options);
  const packageJsonPath = nearestPackageJson(cwd, gitRoot);
  const packageJson = packageJsonPath ? readJson(packageJsonPath) : undefined;
  const packageManager = packageManagerOf(packageJsonPath, gitRoot);
  const { options, sources, chromaticScript, optionsError } = withScriptFlags(
    unscripted,
    read,
    !configError && packageScriptFlags(packageJson, cwd, config.configFile, flagKeys)
  );
  // A config or options error leaves no options, so no token to look up.
  const projectLookup =
    configError || optionsError ? undefined : await input.lookUp?.(options.projectToken);

  return {
    configError,
    optionsError,
    doctorInput: {
      cwd,
      gitRoot,
      ...(await countGlobMatches(gitRoot, cwd, options)),
      branch,
      configFile: config.configFile,
      configJson: config.configJson,
      configKeys: new Set(Object.keys(config.configJson ?? {})),
      flagKeys,
      configEditable: config.configEditable,
      options,
      sources,
      chromaticScript,
      packageJsonPath,
      packageJson,
      packageManager,
      chromaticVersion: await chromaticVersion(packageJsonPath, packageJson, options),
      environment,
      prebuilt:
        !!options.storybookBuildDir || scriptUploadsPrebuilt(packageJson?.scripts, packageManager),
      projectLookup,
      ...(await resolveStorybook({
        cwd,
        gitRoot,
        options,
        sources,
        configJson: config.configJson,
        packageJson,
        isReactNativeApp: projectLookup?.isReactNativeApp,
      })),
    },
  };
}

// The package manager the project's packageManager field or lockfile names, up to the repository.
function packageManagerOf(packageJsonPath?: string, gitRoot?: string) {
  if (!packageJsonPath) return undefined;
  const directory = path.dirname(packageJsonPath);
  return namedPackageManager(directory, gitRoot ?? directory);
}

/**
 * The chromatic version to add when it isn't a dependency: this CLI's own, unless the package
 * manager's minimum release age refuses it.
 *
 * @param packageJsonPath The project's package.json.
 * @param packageJson Its contents.
 * @param options The options a build would see, for their `gitTimeout`.
 *
 * @returns The version.
 */
async function chromaticVersion(
  packageJsonPath: string | undefined,
  packageJson: Record<string, any> | undefined,
  options: CheckedOptions
) {
  const deps = { ...packageJson?.dependencies, ...packageJson?.devDependencies };
  if (!packageJsonPath || deps.chromatic) return pkg.version;
  const directory = path.dirname(packageJsonPath);
  return (await installableVersion('chromatic', directory, pkg.version, options)) ?? pkg.version;
}

/**
 * Resolves Storybook's paths with the build's own functions, from the process's directory as in a
 * build: the config directory as getStorybookMetadata finds it, whether it's a React Native
 * Storybook, and whether storybookBuildDir passes the same validation as an upload.
 *
 * @param input What loadDoctorInput read so far.
 * @param input.cwd Working directory Chromatic runs from.
 * @param input.gitRoot Repository root, if in a git repository.
 * @param input.options The options a build would see.
 * @param input.sources Where each option's value came from.
 * @param input.configJson The config file's contents, if it loaded.
 * @param input.packageJson The project's package.json.
 * @param input.isReactNativeApp Whether Chromatic builds the project as React Native, when it said.
 *
 * @returns The config directory, the React Native details, and the error a build would hit with
 * storybookBuildDir.
 */
async function resolveStorybook({
  cwd,
  gitRoot,
  options,
  sources,
  configJson,
  packageJson,
  isReactNativeApp,
}: Pick<DoctorInput, 'options' | 'sources' | 'configJson'> & {
  cwd: string;
  gitRoot?: string;
  packageJson?: Record<string, any>;
  isReactNativeApp?: boolean;
}) {
  const log = silentLog();
  const deps = { log, options, packageJson: packageJson ?? {} };
  const projectRoot = getStorybookProjectRoot({
    storybookBaseDir: options.storybookBaseDir,
    gitRootPath: gitRoot,
  });
  const configDirectory = (buildScriptName?: string) => {
    const { configDir } = findConfigFlags({ buildScriptName, packageJson: packageJson ?? {} });
    return findConfigDirectory(deps, projectRoot, configDir);
  };
  // As withBuildScriptName does: a script only counts when Chromatic builds Storybook itself.
  const webConfigDirectory = await configDirectory(
    uploadsOnlyPrebuilt({ options, sources, configJson }) || options.buildCommand
      ? options.buildScriptName
      : findBuildScriptName(packageJson?.scripts, options.buildScriptName)
  );
  const { reactNative, reactNativeGuess } = decideReactNative(
    cwd,
    options,
    webConfigDirectory,
    isReactNativeApp
  );
  if (reactNative) return { reactNative, reactNativeGuess, ...(await reactNativeDetails(deps)) };
  const buildDirectory = options.storybookBuildDir;
  return {
    reactNative,
    reactNativeGuess,
    storybookConfigDirectory: webConfigDirectory,
    ...(buildDirectory && {
      uploadConfigDirectory: await configDirectory(options.buildScriptName),
      ...(await prebuiltDetails(deps, buildDirectory)),
    }),
  };
}

/**
 * Whether the build uploads a prebuilt Storybook instead of building one. A chromatic script's -d
 * only says what that script uploads, after CI builds Storybook, so it counts only when the config
 * file sets storybookBuildDir too.
 *
 * @param input What loadDoctorInput read.
 * @param input.options The options a build would see.
 * @param input.sources Where each option's value came from.
 * @param input.configJson The config file's contents, if it loaded.
 *
 * @returns True when storybookBuildDir rules out building Storybook from source.
 */
export function uploadsOnlyPrebuilt({
  options,
  sources,
  configJson,
}: Pick<DoctorInput, 'options' | 'sources' | 'configJson'>) {
  if (!options.storybookBuildDir) return false;
  return sources.storybookBuildDir !== 'packageScript' || !!configJson?.storybookBuildDir;
}

/**
 * How a finding's title names an option: by its key, or as the chromatic script passes it when
 * the build takes the value from there, so the finding points at the script to edit.
 *
 * @param input What loadDoctorInput read.
 * @param key The option.
 *
 * @returns The name, to start a title with.
 */
export function optionName(input: DoctorInput, key: keyof Options) {
  if (input.sources[key] !== 'packageScript') return key;
  const flag = key.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  return `The "${input.chromaticScript}" script's --${flag}`;
}

/**
 * A fix that edits the config file, offered only when the file decides that option: a flag, in
 * the chromatic script or not, would win over the edit, and JSON5 syntax beyond comments can't be
 * edited in place.
 *
 * @param input What loadDoctorInput read.
 * @param key The option the fix changes.
 * @param id The fix's ID for --apply.
 * @param summary What the fix does, in one line.
 * @param change Edits the parsed config in place.
 * @param options How to offer it.
 * @param options.adds True when the fix adds the key, so the file needn't have it yet.
 *
 * @returns The fix, or undefined when the config file can't safely make it.
 */
export function configFix(
  input: DoctorInput,
  key: string,
  id: string,
  summary: string,
  change: (json: Record<string, any>) => void,
  { adds = false }: { adds?: boolean } = {}
): Fix | undefined {
  if (!input.configEditable || input.flagKeys.has(key)) return undefined;
  if (input.sources[key as keyof Options] === 'packageScript') return undefined;
  if (!adds && !input.configKeys.has(key)) return undefined;
  return { id, summary, edits: [configEdit(input, change)] };
}

/**
 * Rewrites the config file with a change, for fixes.
 *
 * @param input What loadDoctorInput read.
 * @param change Edits the parsed config in place.
 *
 * @returns The config file's path and new text.
 */
function configEdit(input: DoctorInput, change: (json: Record<string, any>) => void) {
  // A new config file starts the way init writes one, with the schema for editor hints.
  const json = structuredClone(
    input.configJson ?? { $schema: 'https://www.chromatic.com/config-file.schema.json' }
  );
  change(json);
  const file = input.configFile ?? path.join(input.cwd, 'chromatic.config.json');
  // eslint-disable-next-line no-restricted-syntax -- Read whatever is at the path, so a folder there fails instead of reading as empty.
  const previous = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  return { file, content: rewriteJson(json, previous) };
}
