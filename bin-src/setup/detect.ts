import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import JSON5 from 'json5';

import { findBuildScriptName } from '../../node-src/lib/getOptions';
import { findConfigFlags, MAIN_CONFIG_PATTERN } from '../../node-src/lib/getStorybookMetadata';
import { isDirectory } from '../../node-src/lib/pathKind';
import { forEachRepoFile, type GitOptions } from './git';
import type { PackageManager } from './install';
import { isEditableJson, readJson, relativeOrDot } from './shared';

export type Framework = 'storybook' | 'playwright' | 'cypress' | 'vitest';

export const FRAMEWORK_NAMES: Record<Framework, string> = {
  storybook: 'Storybook',
  playwright: 'Playwright',
  cypress: 'Cypress',
  vitest: 'Vitest',
};

export interface Project {
  framework: Framework;
  /** Absolute directory Chromatic should run from: the package that owns the tests. */
  directory: string;
  /** Path from the repository root, for display. */
  relative: string;
  packageName?: string;
  storybookVersion?: string;
  /** Storybook framework package without the `@storybook/` prefix, such as react-vite. */
  storybookFramework?: string;
  /** A React Native Storybook, which Chromatic builds as an app instead of a static Storybook. */
  reactNative?: boolean;
  /** The file that gave the project away, such as packages/ui/.storybook/main.ts. */
  evidence: string;
}

// React Native Storybook 9 keeps its config in .rnstorybook.
const STORYBOOK_MAIN = /(^|\/)\.(rn)?storybook\/main\.[cm]?[jt]sx?$/;
export const RN_STORYBOOK_DIRECTORY = '.rnstorybook';
export const E2E_CONFIG = /(^|\/)(playwright|cypress|vitest)\.config\.[cm]?[jt]s$/;

export type TestFramework = Exclude<Framework, 'storybook'>;
export const TEST_FRAMEWORKS: TestFramework[] = ['vitest', 'playwright', 'cypress'];

// Where each framework's Chromatic package writes its archives, from the folder its config is in.
// `chromatic --<framework>` looks for them there from the folder it runs in, unless
// CHROMATIC_ARCHIVE_LOCATION says otherwise.
export const ARCHIVE_DIRECTORIES: Record<TestFramework, string> = {
  vitest: '.vitest/chromatic',
  playwright: 'test-results',
  cypress: 'cypress/downloads',
};

/**
 * Folders from a directory up to the repository root, nearest first. Outside a repository, only the
 * directory, so doctor never reads above a project it can't place.
 *
 * @param directory Where to start.
 * @param gitRoot The repository root.
 *
 * @returns The folders.
 */
export function foldersUp(directory: string, gitRoot?: string) {
  const folders = [directory];
  for (let current = directory; gitRoot && current !== gitRoot;) {
    const parent = path.dirname(current);
    if (parent === current || !directory.startsWith(`${gitRoot}${path.sep}`)) break;
    folders.push((current = parent));
  }
  return folders;
}

function isTestConfig(framework: TestFramework, folder: string, file: string) {
  if (file.match(E2E_CONFIG)?.[2] === framework) return true;
  if (framework !== 'vitest') return false;
  // Vitest 3 also reads a workspace file, and any Vitest reads vite.config.
  if (/^vitest\.workspace\.([cm]?[jt]s|json)$/.test(file)) return true;
  return (
    /^vite\.config\.[cm]?[jt]s$/.test(file) &&
    readFileSync(path.join(folder, file), 'utf8').includes('chromaticPlugin')
  );
}

/**
 * Finds the config of the test framework a project runs, in its folder or one above it up to the
 * repository root. The framework runs from that config's folder and writes its archives there.
 *
 * @param framework The test framework.
 * @param directory The project's folder.
 * @param gitRoot The repository root.
 *
 * @returns The config's absolute path, or undefined.
 */
export function findTestConfig(framework: TestFramework, directory: string, gitRoot?: string) {
  for (const folder of foldersUp(directory, gitRoot)) {
    const file = readdirSync(folder).find((name) => isTestConfig(framework, folder, name));
    if (file) return path.join(folder, file);
  }
  return undefined;
}

/**
 * The nearest folder above a project where its tests or Storybook run, such as a repo-root
 * Playwright config or .storybook that covers every package. With a test framework's flag, only
 * that framework counts; with Storybook, only a .storybook or .rnstorybook.
 *
 * @param directory The folder doctor would check.
 * @param gitRoot The repository root.
 * @param flagged The framework the options name, if any.
 *
 * @returns The folder and what runs there, or undefined.
 */
export function runsAbove(directory: string, gitRoot: string | undefined, flagged?: Framework) {
  for (const folder of foldersUp(directory, gitRoot).slice(1)) {
    const tests = flagged ? TEST_FRAMEWORKS.filter((f) => f === flagged) : TEST_FRAMEWORKS;
    const framework = tests.find((f) => findTestConfig(f, folder));
    if (framework) {
      const config = findTestConfig(framework, folder) ?? folder;
      return {
        folder,
        framework,
        what: `${FRAMEWORK_NAMES[framework]} runs`,
        file: path.basename(config),
      };
    }
    const storybook = ['.storybook', RN_STORYBOOK_DIRECTORY].find(
      (name) => readMain(path.join(folder, name)) !== undefined
    );
    if ((!flagged || flagged === 'storybook') && storybook) {
      return {
        folder,
        framework: 'storybook' as const,
        what: 'Storybook builds',
        file: storybook,
      };
    }
  }
  return undefined;
}

// eslint-disable-next-line complexity -- prototype; split into smaller steps if this ships
function versionOf(directory: string, gitRoot: string, name: string) {
  for (let current = directory; current.startsWith(gitRoot); current = path.dirname(current)) {
    const installed = readJson(path.join(current, 'node_modules', name, 'package.json'));
    if (installed?.version) return installed.version as string;
    const pkg = readJson(path.join(current, 'package.json'));
    const declared = pkg?.devDependencies?.[name] ?? pkg?.dependencies?.[name];
    if (declared) return String(declared).replace(/^[\^~]/, '');
    if (current === gitRoot) break;
  }
  return undefined;
}

// The framework a main config names as plain text, such as `framework: '@storybook/react-vite'` or
// `"framework": { "name": ... }`. A variable or getAbsolutePath(...) isn't matched.
const FRAMEWORK_FIELD =
  /['"]?\bframework\b['"]?\s*:\s*(?:\{\s*['"]?name['"]?\s*:\s*)?['"]([^'"]+)['"]/;

// A comment starts at a line's start or after whitespace or punctuation such as `;`, so a glob such
// as '../src/**/*.stories.js' or a URL such as 'https://…' stays.
const BLOCK_COMMENT = /(^|[\s;,(){}[\]])\/\*[\s\S]*?\*\//g;
const LINE_COMMENT = /(^|[\s;,(){}[\]])\/\/.*$/gm;

// The main config's text without comments. A dangling symlink, such as a shared config that isn't
// installed yet, is there but says nothing, so it reads as ''. Other errors still stop doctor.
function readMain(configDirectory: string) {
  const name = isDirectory(configDirectory)
    ? readdirSync(configDirectory).find((f) => MAIN_CONFIG_PATTERN.test(f))
    : undefined;
  if (!name) return undefined;
  try {
    return readFileSync(path.join(configDirectory, name), 'utf8')
      .replaceAll(BLOCK_COMMENT, '$1')
      .replaceAll(LINE_COMMENT, '$1');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw err;
  }
}

// What only a React Native Storybook's main config does: load its own package, such as in its type
// import, or list an on-device addon in `addons: [...]`. A web config may alias either to a web
// package, or name an on-device addon in a list to transpile, and `@storybook/react-native-web-vite`
// is a web Storybook.
const LOADS_REACT_NATIVE = /(?:\bfrom\s*|\brequire\s*\(\s*)['"]@storybook\/react-native['"]/;
const ON_DEVICE_ADDON = /\baddons\s*:\s*\[[^\]]*['"]@storybook\/addon-ondevice-[\w-]+['"]/;

// A script that builds Storybook with its CLI's `storybook build`, or the `build-storybook` binary
// from before Storybook 7. Other ways to run it, such as `sb build` or `npx storybook@8 build`,
// aren't recognized.
const BUILDS_STORYBOOK = /\b(storybook build|build-storybook)\b/;

/**
 * The config folder each package script that builds Storybook passes to -c.
 *
 * @param scripts The package.json's scripts.
 *
 * @returns Each script's folder as written, or undefined for a script that passes none.
 */
function scriptConfigFlags(scripts: Record<string, string> = {}) {
  return Object.keys(scripts)
    .filter((name) => BUILDS_STORYBOOK.test(scripts[name]))
    .map((name) => findConfigFlags({ buildScriptName: name, packageJson: { scripts } }).configDir);
}

/**
 * Whether a package's Storybook is React Native Storybook, from the config a build would read. A
 * config that names a framework as plain text is React Native only when that's
 * `@storybook/react-native`. Otherwise one in .rnstorybook is, and one elsewhere only when it loads
 * React Native Storybook itself; React Native Storybook before 9 kept its config in .storybook. A
 * web config that aliases `@storybook/react-native`, or a `@storybook/react-native` dependency
 * alone, doesn't make a web Storybook React Native, and neither does anything but its framework
 * in a config a package script builds with `storybook build`. Without a config there, a
 * .rnstorybook config does, whatever its framework, unless a script builds a web Storybook.
 *
 * @param directory The package's folder.
 * @param configDirectory The Storybook config folder a build would read.
 *
 * @returns True for a React Native Storybook.
 */
export function isReactNativeStorybook(directory: string, configDirectory: string): boolean {
  const main = readMain(configDirectory);
  // The folders package scripts build from, .storybook for one with no -c, where there's a config.
  const webBuilt = () =>
    scriptConfigFlags(readJson(path.join(directory, 'package.json'))?.scripts)
      .map((folder) => path.resolve(directory, folder ?? '.storybook'))
      .filter((folder) => readMain(folder) !== undefined);
  if (main === undefined) {
    const webScript = webBuilt().some((folder) => !isReactNativeStorybook(directory, folder));
    return !webScript && readMain(path.join(directory, RN_STORYBOOK_DIRECTORY)) !== undefined;
  }
  const framework = FRAMEWORK_FIELD.exec(main)?.[1];
  if (framework) return framework === '@storybook/react-native';
  // A React Native build reads no build script, so one that builds this folder builds a web one.
  if (webBuilt().includes(path.resolve(configDirectory))) return false;
  return (
    path.basename(configDirectory) === RN_STORYBOOK_DIRECTORY ||
    LOADS_REACT_NATIVE.test(main) ||
    ON_DEVICE_ADDON.test(main)
  );
}

const CONFIG_FILES = ['chromatic.config.json', 'chromatic.config.jsonc', 'chromatic.config.json5'];

// The config file a build in the folder reads. getConfiguration takes anything at the name, so a
// folder there is the build's config too, and reading it fails as the build does.
const configFileIn = (directory: string) =>
  CONFIG_FILES.map((name) => path.join(directory, name)).find((file) => existsSync(file)); // eslint-disable-line no-restricted-syntax -- Matches getConfiguration's lookup.

/**
 * The config file init edits: the one the main command reads, or a new chromatic.config.json.
 *
 * @param directory The project's directory.
 *
 * @returns The file, its text, and its parsed JSON, which is undefined when init mustn't rewrite it.
 */
export function existingConfig(directory: string) {
  const file = configFileIn(directory);
  if (!file) return { file: path.join(directory, 'chromatic.config.json'), json: {} };
  const previous = readFileSync(file, 'utf8');
  let parsed: Record<string, any> | undefined;
  try {
    parsed = JSON5.parse<Record<string, any>>(previous);
  } catch {
    // The user's to fix; doctor reports it.
  }
  // JSON and JSONC are edited in place, keeping comments; other JSON5 syntax can't be.
  const editable = parsed !== undefined && isEditableJson(previous);
  return { file, previous, parsed, json: editable ? parsed : undefined };
}

/**
 * Whether a folder has a Chromatic config file.
 *
 * @param directory The folder.
 *
 * @returns True when it has one.
 */
export const hasConfigFile = (directory: string) => configFileIn(directory) !== undefined;

/**
 * The Storybook config folder a folder's build script names with -c, as the build resolves it.
 *
 * @param directory The folder with the package.json.
 *
 * @returns The absolute path, which may be a file or missing, or undefined when the script names
 * none.
 */
export function scriptConfigDirectory(directory: string) {
  const packageJson = readJson(path.join(directory, 'package.json')) ?? {};
  const { configDir } = findConfigFlags({
    buildScriptName: findBuildScriptName(packageJson.scripts),
    packageJson,
  });
  return configDir === undefined ? undefined : path.resolve(directory, configDir);
}

/**
 * The folder's Chromatic config file, as the main command finds it without --config-file.
 *
 * @param directory The folder Chromatic runs from.
 *
 * @returns The config, or an empty object when it has none or it doesn't parse.
 */
export function readConfig(directory: string): Record<string, any> {
  const file = configFileIn(directory);
  if (!file) return {};
  try {
    return JSON5.parse<Record<string, any> | null>(readFileSync(file, 'utf8')) ?? {};
  } catch {
    return {};
  }
}

/**
 * Each Storybook's main config, keyed by the package directory it runs from: .storybook/main.*
 * next to it, the Chromatic config's storybookConfigDir, or the folder a build script passes to
 * -c, as the main command reads them.
 *
 * @param gitRoot Absolute repository root.
 * @param present Repository files that exist, relative to the root.
 *
 * @returns Main config files by package directory, both relative to the root.
 */
function storybookMains(gitRoot: string, present: Set<string>) {
  const mains = new Map<string, string>();
  for (const file of present) {
    const directory = path.dirname(path.dirname(file));
    // With both, .storybook wins, as the build reads it when nothing names another folder.
    const rn = path.basename(path.dirname(file)) === RN_STORYBOOK_DIRECTORY;
    if (STORYBOOK_MAIN.test(file) && !(rn && mains.has(directory))) mains.set(directory, file);
  }
  // Read from disk, as the build and init's own check do, so the repository root (-c .) and a
  // folder outside the repository count too.
  const mainIn = (folder: string) => {
    // A -c that names a file, or nothing, isn't a Storybook, and neither is a dangling main config.
    const name = isDirectory(folder)
      ? readdirSync(folder).find(
          // eslint-disable-next-line no-restricted-syntax -- Matches findMainFile, which reads names.
          (f) => MAIN_CONFIG_PATTERN.test(f) && existsSync(path.join(folder, f))
        )
      : undefined;
    return name && path.relative(gitRoot, path.join(folder, name));
  };
  for (const file of [...present].filter((f) => path.basename(f) === 'package.json')) {
    const directory = path.dirname(file);
    const packageJson = readJson(path.join(gitRoot, file)) ?? {};
    const { storybookConfigDir } = readConfig(path.join(gitRoot, directory));
    // The config's storybookConfigDir wins over .storybook and .rnstorybook, as in a build. A
    // build script's -c wins over .rnstorybook, which only a React Native build reads.
    const found = mains.get(directory);
    const scriptFolders =
      found && path.basename(path.dirname(found)) !== RN_STORYBOOK_DIRECTORY
        ? []
        : scriptConfigFlags(packageJson.scripts);
    const main = [storybookConfigDir, ...scriptFolders]
      .filter((configDirectory) => typeof configDirectory === 'string')
      // Relative to the package, or absolute.
      .map((configDirectory) => mainIn(path.resolve(gitRoot, directory, configDirectory)))
      .find((found) => found !== undefined);
    if (main) mains.set(directory, main);
  }
  return mains;
}

function storybookProject(gitRoot: string, relative: string, file: string): Project {
  const directory = path.join(gitRoot, relative);
  const main = readFileSync(path.join(gitRoot, file), 'utf8');
  const framework = main.match(FRAMEWORK_FIELD)?.[1];
  const packageJson = readJson(path.join(directory, 'package.json'));
  const reactNative = isReactNativeStorybook(directory, path.join(gitRoot, path.dirname(file)));
  return {
    framework: 'storybook',
    directory,
    relative: relativeOrDot(gitRoot, directory),
    packageName: packageJson?.name,
    // React Native Storybook's version is its own package's, which the build checks.
    storybookVersion: versionOf(
      directory,
      gitRoot,
      reactNative ? '@storybook/react-native' : 'storybook'
    ),
    storybookFramework: framework?.replace(/^@storybook\//, ''),
    reactNative,
    evidence: file,
  };
}

/**
 * The repository files that can make a project: package.json files, Storybook main configs and E2E
 * test configs. Only these are kept, so a large repository's file list isn't.
 *
 * @param gitRoot Absolute repository root.
 * @param gitOptions Options with the `gitTimeout` to use.
 *
 * @returns The files, relative to the root.
 */
export async function listProjectFiles(gitRoot: string, gitOptions?: GitOptions) {
  const files: string[] = [];
  await forEachRepoFile(
    gitRoot,
    (file) => {
      const name = path.basename(file);
      if (name === 'package.json' || MAIN_CONFIG_PATTERN.test(name) || E2E_CONFIG.test(file)) {
        files.push(file);
      }
    },
    gitOptions
  );
  return files;
}

/**
 * Finds every Storybook and E2E test setup in the repository from files git doesn't ignore.
 *
 * @param gitRoot Absolute repository root.
 * @param files Repository files relative to the root.
 *
 * @returns One project per Storybook config directory or E2E config file.
 */
export function findProjects(gitRoot: string, files: string[]): Project[] {
  const projects: Project[] = [];
  // git lists deleted files until the deletion is staged. Anything at the name counts, because
  // findTestConfig and the main-config lookups find a config by its name, whatever is there.
  // eslint-disable-next-line no-restricted-syntax -- Matches findTestConfig, which reads names.
  const present = new Set(files.filter((f) => existsSync(path.join(gitRoot, f))));

  for (const [relative, file] of storybookMains(gitRoot, present)) {
    projects.push(storybookProject(gitRoot, relative, file));
  }

  for (const file of [...present].filter((f) => E2E_CONFIG.test(f))) {
    const framework = file.match(E2E_CONFIG)?.[2] as Framework;
    const directory = path.join(gitRoot, path.dirname(file));
    // A vitest.config next to a Storybook is usually the Storybook's own test setup.
    if (framework === 'vitest' && projects.some((p) => p.directory === directory)) continue;
    projects.push({
      framework,
      directory,
      relative: relativeOrDot(gitRoot, directory),
      packageName: readJson(path.join(directory, 'package.json'))?.name,
      evidence: file,
    });
  }

  return projects;
}

/**
 * Describes a project for prompts and headings, such as "Storybook 10.6 (react-vite)".
 *
 * @param project The detected project.
 *
 * @returns The description.
 */
export function describeProject(project: Project) {
  if (project.framework !== 'storybook') return `${FRAMEWORK_NAMES[project.framework]} tests`;
  const version = project.storybookVersion?.match(/^\d+\.\d+/)?.[0];
  return [
    `${project.reactNative ? 'React Native ' : ''}Storybook${version ? ` ${version}` : ''}`,
    project.storybookFramework && `(${project.storybookFramework})`,
  ]
    .filter(Boolean)
    .join(' ');
}

export const PACKAGE_MANAGER_COMMANDS: Record<
  PackageManager,
  { label: string; run: (script: string) => string; dlx: string }
> = {
  npm: {
    label: 'npm',
    run: (s) => `npm run ${s}`,
    dlx: 'npx',
  },
  pnpm: {
    label: 'pnpm',
    run: (s) => `pnpm ${s}`,
    dlx: 'pnpm dlx',
  },
  yarn: {
    label: 'Yarn',
    run: (s) => `yarn ${s}`,
    dlx: 'yarn dlx',
  },
  'yarn-classic': {
    label: 'Yarn 1',
    run: (s) => `yarn ${s}`,
    dlx: 'npx',
  },
};
