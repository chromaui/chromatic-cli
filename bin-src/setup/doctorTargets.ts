import { existsSync } from 'node:fs';
import path from 'node:path';

import * as clack from '@clack/prompts';

import { isDirectory, isFile } from '../../node-src/lib/pathKind';
import { CLI_COLORS as color } from '../../node-src/renderer/engine/clack/colors';
import type { Flags } from '../../node-src/types';
import { SubcommandFailure } from '../subcommandFailure';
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

/**
 * Whether a package's scripts run the chromatic CLI.
 *
 * @param directory The package's directory.
 *
 * @returns True when a script runs chromatic.
 */
function scriptRunsChromatic(directory: string) {
  const scripts: Record<string, string> =
    readJson(path.join(directory, 'package.json'))?.scripts ?? {};
  return Object.values(scripts).some((command) => /(^|[\s;&|])chromatic(\s|$)/.test(command));
}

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
 *
 * @param directory The folder doctor would check.
 * @param mainFlags The main command's flags.
 *
 * @returns True when doctor should check it.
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
  // eslint-disable-next-line no-restricted-syntax -- A file or a folder at a script's -c counts.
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
 * @param mainFlags The main command's flags.
 *
 * @returns The failure to throw: exit code 2, as for --project.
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
 * @param directory Where to start.
 * @param gitRoot The repository root.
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

/**
 * Decides what to check. From a project (a config file or .storybook here, or path flags), check
 * it. From anywhere else, return every project in the repository that has Chromatic set up, as
 * storybook automigrate does for multi-project repos; main asks which one when it can.
 *
 * @param cwd Where doctor runs.
 * @param flags doctor's own flags.
 * @param mainFlags The main command's flags.
 *
 * @returns The projects to check, and the ones found without Chromatic.
 */
// eslint-disable-next-line complexity -- target selection has one branch per way to run doctor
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
  const packageDirectories = files
    .filter((file) => path.basename(file) === 'package.json')
    .map((file) => path.join(gitRoot ?? '', path.dirname(file)));
  const here = (directory: string) => ({
    targets: [
      {
        directory,
        label: gitRoot ? relativeOrDot(gitRoot, directory) : '.',
        framework: undefined as Project['framework'] | undefined,
      },
    ],
    notSetUp: [] as Project[],
  });

  if (flags.project) {
    const directory = path.resolve(cwd, flags.project);
    if (!isDirectory(directory))
      throw new SubcommandFailure(`No directory at ${flags.project}`, { exitCode: 1 });
    return here(directory);
  }
  const dotStorybook = path.join(cwd, '.storybook');
  if (
    !gitRoot ||
    hasPathFlags(mainFlags) ||
    hasConfigFile(cwd) ||
    hasStorybookFolder(cwd) ||
    // A .storybook file the build script names is this project's, so doctor reports it here.
    // eslint-disable-next-line no-restricted-syntax -- Anything at a script's -c counts, as in hasProject.
    (existsSync(dotStorybook) && scriptConfigDirectory(cwd) === dotStorybook)
  ) {
    return here(cwd);
  }

  // Inside a project's subfolder, such as packages/ui/src: check that project. When the package
  // doctor runs in is set up itself, it owns the run, so doctor never checks or fixes the Storybook
  // of a folder above it.
  const isSetUp = (directory: string) => hasConfigFile(directory) || scriptRunsChromatic(directory);
  const ownPackage = packageDirectory(cwd, gitRoot);
  const nearest = (inside: string) =>
    projects
      .filter((p) => within(p.directory, cwd) && within(inside, p.directory))
      .sort((a, b) => b.directory.length - a.directory.length)
      .at(0);
  const ownProject = nearest(ownPackage);
  if (ownProject) return here(ownProject.directory);
  if (ownPackage !== gitRoot && isSetUp(ownPackage)) return here(ownPackage);
  const containing = nearest(gitRoot);
  if (containing) return here(containing.directory);

  // A package set up with a config file or a chromatic script, but no Storybook or E2E config
  // doctor can find, is checked too, so it fails instead of going unmentioned. The root's config or
  // script, such as `turbo run chromatic`, may be for every package, so it doesn't count.
  const configured = packageDirectories
    .filter((directory) => directory !== gitRoot && isSetUp(directory))
    .filter((directory) => !projects.some((p) => p.directory === directory));
  if (projects.length === 0 && configured.length === 0) return here(cwd);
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
 * @returns The failure to throw: exit code 2, as `--json` will report "project-required".
 */
export function projectRequired(
  cwd: string,
  { targets, notSetUp }: Awaited<ReturnType<typeof chooseTargets>>
) {
  if (targets.length > 0) {
    clack.log.info(`Set up with Chromatic:\n${targets.map((target) => target.label).join('\n')}`);
  }
  if (notSetUp.length > 0) {
    clack.log.info(
      `Not set up with Chromatic:\n${notSetUp
        .map((p) => `${relativeOrDot(cwd, p.directory)} ${color.muted(`· ${describeProject(p)}`)}`)
        .join('\n')}\nRun ${color.cta('npx chromatic init --project <dir>')} to add one.`
    );
  }
  const count = targets.length === 0 ? 'no projects' : `${targets.length} projects`;
  return new SubcommandFailure(
    `Found ${count} with Chromatic set up. Pass --project <directory> to check one.`,
    { exitCode: 2 }
  );
}
