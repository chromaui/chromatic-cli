import { existsSync } from 'node:fs';
import path from 'node:path';

import * as clack from '@clack/prompts';

import { isDirectory, isFile } from '../../node-src/lib/pathKind';
import { CLI_COLORS as color } from '../../node-src/renderer/engine/clack/colors';
import type { Flags } from '../../node-src/types';
import { SubcommandFailure } from '../subcommandFailure';
import { scriptRunningChromatic } from './chromaticScript';
import {
  describeProject,
  findProjects,
  findTestConfig,
  hasConfigFile,
  listProjectFiles,
  Project,
  RN_STORYBOOK_DIRECTORY,
  runsAbove,
  scriptConfigDirectory,
  TEST_FRAMEWORKS,
} from './detect';
import { configGitOptions, findGitRoot } from './git';
import { readJson, relativeOrDot } from './shared';

function scriptRunsChromatic(directory: string) {
  const scripts = readJson(path.join(directory, 'package.json'))?.scripts;
  return !!scriptRunningChromatic(scripts);
}

// A folder is set up with Chromatic when it has a config file or a script that runs chromatic.
const isSetUp = (directory: string) => hasConfigFile(directory) || scriptRunsChromatic(directory);

// Flags that point doctor at a project's files, so the folder doctor runs in is the project.
const hasPathFlags = (mainFlags: Flags) =>
  !!(
    mainFlags.configFile ||
    mainFlags.storybookConfigDir ||
    mainFlags.storybookBaseDir ||
    mainFlags.storybookBuildDir?.length
  );

/**
 * Whether a folder has anything for doctor to check: Chromatic set up (a config file, a script
 * that runs chromatic, or path flags), a Storybook config directory, or a Vitest, Playwright or
 * Cypress config. Reads the folder itself, so it works outside a git repository too.
 */
export function hasProject(directory: string, mainFlags: Flags) {
  if (hasPathFlags(mainFlags) || hasConfigFile(directory) || scriptRunsChromatic(directory)) {
    return true;
  }
  if (TEST_FRAMEWORKS.some((framework) => findTestConfig(framework, directory))) return true;
  // A React Native build reads .rnstorybook whatever a web build script names.
  if (isDirectory(path.join(directory, RN_STORYBOOK_DIRECTORY))) return true;
  // A script's -c counts even as a file, so doctor reports it; .storybook only as a folder.
  const named = scriptConfigDirectory(directory);
  // eslint-disable-next-line no-restricted-syntax -- A file at a script's -c is a broken config doctor reports, which isDirectory() would treat as no Storybook at all.
  return named ? existsSync(named) : hasStorybookFolder(directory);
}

const hasStorybookFolder = (directory: string) =>
  isDirectory(path.join(directory, '.storybook')) ||
  isDirectory(path.join(directory, RN_STORYBOOK_DIRECTORY));

/**
 * Stops doctor where there's nothing to check. When tests or a Storybook in a folder above cover
 * the project, it points there, since Chromatic has to run from that folder; otherwise to init.
 * Every check would otherwise fail or offer fixes, such as adding chromatic, to a folder that
 * isn't a project.
 *
 * @param cwd The directory doctor runs from.
 * @param directory The folder doctor would check.
 *
 * @returns The failure to throw, with exit code 2.
 */
export async function noProject(cwd: string, directory: string, mainFlags: Flags) {
  const relative = relativeOrDot(cwd, directory);
  const missing = `No Storybook or test config found in ${relative === '.' ? 'this folder' : relative}.`;
  const gitRoot = await findGitRoot(directory, await configGitOptions(mainFlags.configFile));
  const above = runsAbove(
    directory,
    gitRoot,
    TEST_FRAMEWORKS.find((framework) => mainFlags[framework])
  );
  if (above) {
    const place =
      above.folder === gitRoot ? 'the repository root' : relativeOrDot(cwd, above.folder);
    return new SubcommandFailure(
      `${missing} ${above.what} from ${place} (${above.file}), so run doctor and Chromatic from ${place === '.' ? 'this folder' : place}.`,
      { exitCode: 2 }
    );
  }
  const init = relative === '.' ? 'npx chromatic init' : `npx chromatic init --project ${relative}`;
  return new SubcommandFailure(`${missing} Run ${init} to set one up.`, { exitCode: 2 });
}

// Whether a path is a folder or inside it.
const within = (folder: string, file: string) =>
  file === folder || file.startsWith(`${folder}${path.sep}`);

/**
 * The package a folder belongs to: the nearest folder at or above it with a package.json, up to
 * the repository root.
 *
 * @returns The package's folder, or the repository root when there's none below it.
 */
function packageDirectory(directory: string, gitRoot: string) {
  for (let current = directory; current !== gitRoot; current = path.dirname(current)) {
    if (!within(gitRoot, current)) break;
    if (isFile(path.join(current, 'package.json'))) return current;
  }
  return gitRoot;
}

// One folder to check, labelled from the repository root.
const oneTarget = (directory: string, gitRoot: string | undefined) => ({
  targets: [
    {
      directory,
      label: gitRoot ? relativeOrDot(gitRoot, directory) : '.',
      framework: undefined as Project['framework'] | undefined,
    },
  ],
  notSetUp: [] as Project[],
});

/**
 * Decides what to check. With --project, check that folder. From a project (a config file,
 * .storybook or .rnstorybook here, or path flags) or outside a git repository, check this folder.
 * From inside a project or a set-up package, check that one. From anywhere else, return every
 * project in the repository that has Chromatic set up, as storybook automigrate does for
 * multi-project repos; main asks which one when it can.
 *
 * @param cwd Where doctor runs.
 * @param flags doctor's own flags.
 *
 * @returns The projects to check, and the ones found without Chromatic.
 */
export async function chooseTargets(cwd: string, flags: Record<string, any>, mainFlags: Flags) {
  // Before doctor picks a project, git gets the timeout from the config file where doctor runs.
  const gitOptions = await configGitOptions(mainFlags.configFile);
  const gitRoot = await findGitRoot(cwd, gitOptions);
  const files = gitRoot ? await listProjectFiles(gitRoot, gitOptions) : [];
  const projects = gitRoot
    ? findProjects(gitRoot, files).filter(
        (p, index, all) => all.findIndex((other) => other.directory === p.directory) === index
      )
    : [];

  if (flags.project) {
    const directory = path.resolve(cwd, flags.project);
    if (!isDirectory(directory))
      throw new SubcommandFailure(`No directory at ${flags.project}`, { exitCode: 1 });
    return oneTarget(directory, gitRoot);
  }
  if (!gitRoot || runsInOwnProject(cwd, mainFlags)) return oneTarget(cwd, gitRoot);
  return targetsInRepository(cwd, gitRoot, files, projects);
}

/**
 * Whether doctor runs in a project's own folder: one with path flags, a config file, .storybook
 * or .rnstorybook, or a .storybook file the build script names, which doctor reports here.
 */
function runsInOwnProject(cwd: string, mainFlags: Flags) {
  const dotStorybook = path.join(cwd, '.storybook');
  return (
    hasPathFlags(mainFlags) ||
    hasConfigFile(cwd) ||
    hasStorybookFolder(cwd) ||
    // eslint-disable-next-line no-restricted-syntax -- A .storybook file a script's -c names is a broken config doctor reports, as in hasProject, which isDirectory() would skip.
    (existsSync(dotStorybook) && scriptConfigDirectory(cwd) === dotStorybook)
  );
}

/**
 * What to check from a folder of a repository that isn't a project's own: the project or set-up
 * package around it, or else every project in the repository with Chromatic set up.
 *
 * @param cwd Where doctor runs.
 * @param gitRoot The repository root.
 * @param files The repository's files, relative to its root.
 * @param projects The projects found in the repository.
 *
 * @returns The projects to check, and the ones found without Chromatic.
 */
function targetsInRepository(cwd: string, gitRoot: string, files: string[], projects: Project[]) {
  // Inside a project's subfolder, such as packages/ui/src: check that project. When the package
  // doctor runs in is set up itself, it owns the run, so doctor never checks or fixes the Storybook
  // of a folder above it.
  const ownPackage = packageDirectory(cwd, gitRoot);
  const nearest = (inside: string) =>
    projects
      .filter((p) => within(p.directory, cwd) && within(inside, p.directory))
      .sort((a, b) => b.directory.length - a.directory.length)
      .at(0);
  const ownProject = nearest(ownPackage);
  if (ownProject) return oneTarget(ownProject.directory, gitRoot);
  if (ownPackage !== gitRoot && isSetUp(ownPackage)) return oneTarget(ownPackage, gitRoot);
  const containing = nearest(gitRoot);
  if (containing) return oneTarget(containing.directory, gitRoot);

  // A package set up with a config file or a chromatic script, but no Storybook or E2E config
  // doctor can find, is checked too, so it fails instead of going unmentioned. The root's config or
  // script, such as `turbo run chromatic`, may be for every package, so it doesn't count.
  const configured = files
    .filter((file) => path.basename(file) === 'package.json')
    .map((file) => path.join(gitRoot, path.dirname(file)))
    .filter((directory) => directory !== gitRoot && isSetUp(directory))
    .filter((directory) => !projects.some((p) => p.directory === directory));
  if (projects.length === 0 && configured.length === 0) return oneTarget(cwd, gitRoot);
  return {
    targets: [
      ...projects
        .filter((p) => isSetUp(p.directory))
        .map((p) => ({
          directory: p.directory,
          // Relative to where doctor runs, so a label can be passed straight back as --project.
          label: `${relativeOrDot(cwd, p.directory)} ${color.muted(`· ${describeProject(p)}`)}`,
          framework: p.framework,
        })),
      ...configured.map((directory) => ({
        directory,
        label: relativeOrDot(cwd, directory),
        framework: undefined,
      })),
    ],
    notSetUp: projects.filter((p) => !isSetUp(p.directory)),
  };
}

/**
 * Lists the projects doctor could check and asks for one with --project. Without a terminal,
 * doctor checks one project, so it never runs every project's checks when only one is needed.
 *
 * @param cwd The directory doctor runs from.
 * @param found What chooseTargets found.
 * @param found.targets Projects with Chromatic set up.
 * @param found.notSetUp Projects init could set up.
 *
 * @returns The failure to throw, with exit code 2.
 */
export function projectRequired(
  cwd: string,
  { targets, notSetUp }: Awaited<ReturnType<typeof chooseTargets>>
) {
  if (targets.length > 0) {
    clack.log.info(`Set up with Chromatic:\n${targets.map((target) => target.label).join('\n')}`);
  }
  logNotSetUp(cwd, notSetUp);
  const count = targets.length === 0 ? 'no projects' : `${targets.length} projects`;
  return new SubcommandFailure(
    `Found ${count} with Chromatic set up. Pass --project <directory> to check one.`,
    { exitCode: 2 }
  );
}

/**
 * Lists the projects found without Chromatic, and how to set one up.
 *
 * @param cwd The directory doctor runs from.
 * @param notSetUp The projects init could set up.
 */
export function logNotSetUp(cwd: string, notSetUp: Project[]) {
  if (notSetUp.length === 0) return;
  clack.log.info(
    `Not set up with Chromatic:\n${notSetUp
      .map((p) => `${relativeOrDot(cwd, p.directory)} ${color.muted(`· ${describeProject(p)}`)}`)
      .join('\n')}\nRun ${color.cta('npx chromatic init --project <dir>')} to add one.`
  );
}
