import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import JSON5 from 'json5';

import { getBranch } from '../../node-src/git';
import { getConfiguration } from '../../node-src/lib/getConfiguration';
import getEnvironment from '../../node-src/lib/getEnvironment';
import type { StorybookInfoDeps } from '../../node-src/lib/getStorybookInfo';
import { findConfigDirectory, findConfigFlags } from '../../node-src/lib/getStorybookMetadata';
import { getStorybookProjectRoot } from '../../node-src/lib/getStorybookProjectRoot';
import { isFile } from '../../node-src/lib/pathKind';
import { projectEnvironment } from '../../node-src/lib/projectToken';
import { matchesFile } from '../../node-src/lib/utilities';
import { resolveOptions } from '../../node-src/options';
import { findBuildScriptName } from '../../node-src/storybook';
import type { Flags, Options } from '../../node-src/types';
import pkg from '../../package.json';
import type { Fix } from './checks';
import type { CliVersions } from './cliVersion';
import { findGitRoot, forEachRepoFile, repositoryAt, silentLog, unlessTimedOut } from './git';
import { installableVersion } from './install';
import type { TokenLookup } from './projectId';
import { decideReactNative, reactNativeDetails, validationError } from './reactNativeInput';
import { isEditableJson, readJson, relativeOrDot, rewriteJson } from './shared';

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
  options: CheckedOptions;
  packageJsonPath?: string;
  packageJson?: Record<string, any>;
  /**
   * The chromatic version the fix that adds it writes: this CLI's own, or the newest release the
   * package manager's minimum release age lets it install.
   */
  chromaticVersion: string;
  /** CHROMATIC_ARCHIVE_LOCATION as a build from cwd sees it, from the environment or its .env. */
  archiveLocation?: string;
  /**
   * Whether this is a React Native Storybook, which Chromatic builds as an app: the project's own
   * setting when Chromatic told it, else a guess from the config a build reads.
   */
  reactNative: boolean;
  /** Whether the config a build reads and the build options say React Native, whatever Chromatic says. */
  reactNativeGuess: boolean;
  /** The installed `@storybook/react-native`, as the build finds it. */
  reactNativeVersion?: string;
  /** The Storybook config directory a build would read, resolved by the build's own code. */
  storybookConfigDirectory: string;
  /**
   * The Storybook version the build the chromatic script runs finds, which decides its stats flag.
   * Looked up after loading, and only when the build command check needs it.
   */
  storybookVersion?: string;
  /** Why storybookBuildDir isn't a usable Storybook build, from the build's own validation. */
  buildDirectoryError?: string;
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
 * The environment a build from cwd sees.
 *
 * @param cwd Working directory Chromatic runs from.
 *
 * @returns The main command's environment settings.
 */
function buildEnvironment(cwd: string) {
  return {
    ...getEnvironment(),
    CHROMATIC_PROJECT_TOKEN: projectEnvironment(cwd).CHROMATIC_PROJECT_TOKEN,
  };
}

/**
 * The options a build from cwd would see.
 *
 * @param cwd Working directory Chromatic runs from.
 * @param argv The arguments doctor got.
 * @param flags The main command's flags parsed from argv.
 * @param parserDefaults The flags the parser filled in, which the user didn't pass.
 * @param configuration The config file's contents.
 *
 * @returns The options, or none and the error a build would stop with.
 */
function readOptions(
  cwd: string,
  argv: string[],
  flags: Flags,
  parserDefaults: ReadonlySet<string> | undefined,
  configuration: Record<string, any>
): { options: CheckedOptions; optionsError?: string } {
  try {
    const input = { argv, flags, parserDefaults, configuration, env: buildEnvironment(cwd) };
    const { options } = resolveOptions(input);
    return { options };
  } catch (err) {
    return { options: {}, optionsError: errorMessage(err) };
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
  const config = await readConfigFile(cwd, flags);
  const { configError } = config;
  const { options, optionsError } = configError
    ? { options: {}, optionsError: undefined }
    : readOptions(cwd, argv, flags, input.parserDefaults, config.configuration);
  const flagKeys = flagSet(flags, input.parserDefaults);
  const { gitRoot, branch } = await readCheckout(cwd, options);
  const packageJsonPath = nearestPackageJson(cwd, gitRoot);
  const packageJson = packageJsonPath ? readJson(packageJsonPath) : undefined;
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
      packageJsonPath,
      packageJson,
      chromaticVersion: await chromaticVersion(packageJsonPath, packageJson, options),
      archiveLocation: projectEnvironment(cwd).CHROMATIC_ARCHIVE_LOCATION,
      prebuilt: !!options.storybookBuildDir || scriptUploadsPrebuilt(packageJson?.scripts),
      projectLookup,
      ...(await resolveStorybook({
        cwd,
        gitRoot,
        options,
        packageJson,
        isReactNativeApp: projectLookup?.isReactNativeApp,
      })),
    },
  };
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
 * Whether a package script runs Chromatic on a prebuilt Storybook, which may have no stats file.
 *
 * @param scripts The package's scripts.
 *
 * @returns True when a chromatic script passes -d or --storybook-build-dir.
 */
function scriptUploadsPrebuilt(scripts: Record<string, string> = {}) {
  return Object.values(scripts).some(
    (script) =>
      /\bchromatic\b/.test(script) && /(?:^|\s)(?:-d|--storybook-build-dir)(?=[\s=]|$)/.test(script)
  );
}

/**
 * Other globs that may be what an untraced or externals glob meant: the same glob from the
 * project's directory, or anywhere in the repository.
 *
 * @param glob The glob as written.
 * @param prefix The project's directory from the repository root, or '.'.
 *
 * @returns The suggestions, most specific first.
 */
export function globSuggestions(glob: string, prefix: string) {
  const bare = glob.replace(/^\.\//, '');
  return [
    prefix === '.' ? undefined : `${prefix}/${bare}`,
    glob.startsWith('**/') ? undefined : `**/${bare}`,
  ].filter((suggestion) => suggestion !== undefined);
}

/**
 * The globs doctor may have retargeted to this one. A retarget puts a folder in front of the glob,
 * either the project's or the one folder all its matches are in, so they're its shorter paths, as
 * written or with ./ in front. Whether doctor would have suggested this glob for one is up to the
 * glob checks.
 *
 * @param glob A glob that matches files.
 *
 * @returns The globs.
 */
export function retargetCandidates(glob: string) {
  const parts = glob.split('/');
  return parts.slice(1).flatMap((_, index) => {
    const shorter = parts.slice(index + 1).join('/');
    return [shorter, `./${shorter}`];
  });
}

/**
 * Counts the repository files each untraced and externals glob, each glob it may have been
 * retargeted from, and each suggestion for those, matches, the way TurboSnap matches them, in one
 * pass over the repository.
 *
 * @param gitRoot Absolute repository root, if in a git repository.
 * @param cwd Working directory Chromatic runs from.
 * @param options The options a build would see.
 *
 * @returns Each glob's count, and the folders each `**\/` suggestion matches in.
 */
async function countGlobMatches(gitRoot: string | undefined, cwd: string, options: CheckedOptions) {
  const prefix = gitRoot ? relativeOrDot(gitRoot, cwd) : '.';
  // A matching glob's retarget candidates too, with their suggestions, so a rerun of a retarget
  // can check that doctor would have offered it.
  const globs = [...(options.untraced ?? []), ...(options.externals ?? [])]
    .flatMap((glob) => [glob, ...retargetCandidates(glob)])
    .flatMap((glob) => [glob, ...globSuggestions(glob, prefix)]);
  const counts = new Map(globs.map((glob) => [glob, 0]));
  const folders = new Map<string, Set<string>>();
  if (!gitRoot || globs.length === 0) return { globMatches: counts, globFolders: folders };
  await forEachRepoFile(
    gitRoot,
    (file) => {
      for (const glob of counts.keys()) {
        if (!matchesFile(glob, file)) continue;
        counts.set(glob, (counts.get(glob) ?? 0) + 1);
        if (glob.startsWith('**/')) {
          const folder = matchFolder(glob.slice(3), file);
          if (folder) folders.set(glob, (folders.get(glob) ?? new Set()).add(folder));
        }
      }
    },
    options
  );
  return { globMatches: counts, globFolders: folders };
}

/**
 * The shallowest folder from which a glob matches a file, such as packages for styles/*.css and
 * packages/styles/a.css.
 *
 * @param glob The glob without its leading `**\/`.
 * @param file Repository-relative path.
 *
 * @returns The folder, or undefined when there's none.
 */
function matchFolder(glob: string, file: string) {
  const parts = file.split('/');
  for (let depth = 1; depth < parts.length; depth += 1) {
    const folder = parts.slice(0, depth).join('/');
    if (matchesFile(`${folder}/${glob}`, file)) return folder;
  }
  return undefined;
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
  packageJson,
  isReactNativeApp,
}: {
  cwd: string;
  gitRoot?: string;
  options: CheckedOptions;
  packageJson?: Record<string, any>;
  isReactNativeApp?: boolean;
}) {
  const log = silentLog();
  const deps = { log, options, packageJson: packageJson ?? {} } as unknown as StorybookInfoDeps;
  // As withBuildScriptName does: a script only counts when Chromatic builds Storybook itself.
  const buildScriptName =
    options.storybookBuildDir || options.buildCommand
      ? options.buildScriptName
      : findBuildScriptName(packageJson?.scripts, options.buildScriptName);
  const { configDir } = findConfigFlags({ buildScriptName, packageJson: packageJson ?? {} });
  const webConfigDirectory = await findConfigDirectory(
    deps,
    getStorybookProjectRoot({ storybookBaseDir: options.storybookBaseDir, gitRootPath: gitRoot }),
    configDir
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
      buildDirectoryError: await validationError(deps, {
        isReactNativeApp: false,
        sourceDir: buildDirectory,
      }),
    }),
  };
}

/**
 * A fix that edits the config file, offered only when the file decides that option: a flag would
 * win over the edit, and JSON5 syntax beyond comments can't be edited in place.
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
