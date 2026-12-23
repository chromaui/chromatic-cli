import path from 'node:path';

import type { StorybookInfoDeps } from '../../node-src/lib/getStorybookInfo';
import getStorybookInfo from '../../node-src/lib/getStorybookInfo';
import { createLogger } from '../../node-src/lib/log';
import { resolveOnlyChanged } from '../../node-src/lib/turbosnap/onlyChanged';
import { isSyntheticFile } from '../../node-src/lib/turbosnap/v2/paths';
import { matchesFile } from '../../node-src/lib/utilities';
import { findBuildScriptName } from '../../node-src/storybook';
import type { Check, Fix } from './checks';
import { configFix, type DoctorInput, uploadsOnlyPrebuilt } from './doctorInput';
import { forEachRepoFile, isGitTimeout } from './git';
import { onlyChangedOffScript } from './scriptTurboSnap';
import { relativeOrDot } from './shared';

// Whether a build rejects externals: TurboSnap is off by onlyChanged, the build's defaults, or a
// package script that passes --no-only-changed while the config file and flags don't say.
const isTurboSnapOff = (input: DoctorInput) =>
  resolveOnlyChanged(input.options) === false ||
  (input.options.onlyChanged === undefined && !!onlyChangedOffScript(input));

const STYLESHEET = /\.(?:css|scss|sass|less|styl|pcss)$/i;
const ASSET = /\.(?:png|jpe?g|gif|svg|webp|avif|ico|bmp|woff2?|ttf|otf|eot)$/i;
const FILES_SHOWN = 10;

// One logger for every recheck: each createLogger adds a process listener.
let sharedLog: ReturnType<typeof createLogger> | undefined;
const silentLog = () => (sharedLog ??= createLogger({}, { logLevel: 'silent' }));

// Escapes what picomatch reads as glob syntax, so the path matches only itself.
const asGlob = (file: string) => file.replaceAll(/[*?[\]{}()!+@]/g, String.raw`\$&`);

const under = (file: string, directory: string) =>
  directory === '.' || file === directory || file.startsWith(`${directory}/`);

/**
 * The folders the unseen files are in, each ticked when the graph suggests the build reads from it:
 * it holds a file from the module graph, it's the Storybook config folder, or it holds an unseen
 * stylesheet and sits below a folder with a stylesheet in the graph. It's a guess: a ticked folder
 * can hold files nothing reads, and a folder that meets none of these, such as test screenshots or
 * docs, starts unticked even when a plugin reads it.
 *
 * @param unseen The unseen files, from the repository root, sorted.
 * @param inGraph The graph's files, from the repository root.
 * @param configDirectory The Storybook config folder, from the repository root.
 *
 * @returns The folders, in order, with their files.
 */
function foldersToPick(unseen: string[], inGraph: Set<string>, configDirectory: string) {
  const graphFolders = new Set([...inGraph].map((file) => path.posix.dirname(file)));
  // Sass partials often sit in folders below the stylesheet that imports them, which Sass reads
  // without the bundler seeing it.
  const styleFolders = [...inGraph]
    .filter((file) => STYLESHEET.test(file))
    .map((file) => path.posix.dirname(file));
  const byFolder = new Map<string, string[]>();
  for (const file of unseen) {
    const folder = path.posix.dirname(file);
    byFolder.set(folder, [...(byFolder.get(folder) ?? []), file]);
  }
  return [...byFolder].map(([folder, files]) => ({
    folder,
    files,
    ticked:
      graphFolders.has(folder) ||
      folder === configDirectory ||
      (files.some((file) => STYLESHEET.test(file)) &&
        styleFolders.some((styles) => under(folder, styles))),
  }));
}

/**
 * The fix that adds unseen files to externals, one escaped glob each. In a terminal the user picks
 * the folders, then optionally the files; the fix's own edits, which --apply writes, are for the
 * folders that start ticked.
 *
 * @param input What loadDoctorInput read.
 * @param unseen The unseen files, from the repository root, sorted.
 * @param inGraph The graph's files, from the repository root.
 * @param gitRoot Absolute repository root.
 *
 * @returns The fix, or undefined when doctor can't edit the config file.
 */
function externalsFix(
  input: DoctorInput,
  unseen: string[],
  inGraph: Set<string>,
  gitRoot: string
): Fix | undefined {
  if (isTurboSnapOff(input)) return undefined;
  const fixFor = (files: string[]) =>
    configFix(
      input,
      'externals',
      'externals.addUnseen',
      `Add ${files.length === 1 ? '1 file' : `${files.length} files`} to externals`,
      (json) => {
        json.externals = [...(json.externals ?? []), ...files.map((file) => asGlob(file))];
      },
      { adds: true }
    );
  if (!fixFor(unseen)) return undefined;
  const configDirectory = relativeOrDot(gitRoot, input.storybookConfigDirectory);
  const folders = foldersToPick(unseen, inGraph, configDirectory);
  const ticked = folders.filter((f) => f.ticked).flatMap((f) => f.files);
  return {
    // The same ID whatever is picked, so a recheck after some folders doesn't offer it again.
    id: 'externals.addUnseen',
    summary: 'Add stylesheets, images and fonts to externals',
    edits: ticked.length > 0 ? (fixFor(ticked)?.edits ?? []) : [],
    question: 'Does Storybook read these files when it builds?',
    pick: {
      message: 'Which folders does Storybook read files from when it builds?',
      folders,
      fixFor,
    },
  };
}

/**
 * The Storybook's static directories, read the way a build reads them.
 *
 * @param input What loadDoctorInput read.
 * @param projectRoot Absolute Storybook project root.
 *
 * @returns The absolute directories.
 */
async function staticDirectories(input: DoctorInput, projectRoot: string) {
  const { options, packageJson } = input;
  // As storybookConfigDirectory: the build script counts when Storybook is built from source.
  const buildScriptName =
    uploadsOnlyPrebuilt(input) || options.buildCommand
      ? options.buildScriptName
      : findBuildScriptName(packageJson?.scripts ?? {}, options.buildScriptName);
  const deps = {
    log: silentLog(),
    options: { ...options, buildScriptName },
    packageJson: packageJson ?? {},
    env: {},
  } as unknown as StorybookInfoDeps;
  const { staticDirs } = await getStorybookInfo(deps, projectRoot);
  return staticDirs;
}

const count = (n: number) =>
  n === 1 ? '1 stylesheet, image or font' : `${n} stylesheets, images and fonts`;

/**
 * Lists the stylesheets, images and fonts in the Storybook project that TurboSnap can't see: they're in
 * neither the stats file's module graph nor `staticDirs`, and no `externals` or `untraced` glob
 * names them. Offers them as `externals`, from the repository root as TurboSnap matches them, once
 * the user says Storybook reads them, since doctor can't tell an unused file from a Sass partial.
 *
 * @param input What loadDoctorInput read.
 * @param paths Where the repository, the project and the build are.
 * @param paths.gitRoot Absolute repository root.
 * @param paths.projectRoot Absolute Storybook project root, which manifest keys are relative to.
 * @param paths.buildDirectory Absolute folder Storybook was built into, which holds only copies.
 * @param graph The manifest's file keys.
 *
 * @returns One check when there are such files, else none.
 */
export async function unseenFileChecks(
  input: DoctorInput,
  paths: { gitRoot: string; projectRoot: string; buildDirectory: string },
  graph: Iterable<string>
): Promise<Check[]> {
  const { gitRoot, projectRoot } = paths;
  const repoPath = (file: string) => relativeOrDot(gitRoot, path.resolve(projectRoot, file));
  const inGraph = new Set(
    [...graph].filter((key) => !isSyntheticFile(key)).map((key) => repoPath(key))
  );
  const seen = [...(await staticDirectories(input, projectRoot)), paths.buildDirectory].map(
    (directory) => relativeOrDot(gitRoot, directory)
  );
  const project = relativeOrDot(gitRoot, projectRoot);
  const named = [...(input.options.externals ?? []), ...(input.options.untraced ?? [])];

  const unseen: string[] = [];
  let covered = 0;
  try {
    await forEachRepoFile(
      gitRoot,
      (file) => {
        if (!STYLESHEET.test(file) && !ASSET.test(file)) return;
        if (!under(file, project) || inGraph.has(file)) return;
        if (seen.some((directory) => under(file, directory))) return;
        if (named.some((glob) => matchesFile(glob, file))) {
          covered += 1;
          return;
        }
        unseen.push(file);
      },
      input.options
    );
  } catch (err) {
    // Without git's file list there's nothing to compare the graph with. A timeout says so, as the
    // preview check does when it can't read the manifest, so doctor carries on.
    if (!isGitTimeout(err as Error)) return [];
    return [
      {
        group: 'Values',
        status: 'info',
        title: "Couldn't list the files outside the module graph and staticDirs",
        detail: (err as Error).message,
      },
    ];
  }
  if (unseen.length === 0) {
    // Globs cover every such file, as after --apply externals.addUnseen, so naming it again does nothing.
    return covered === 0
      ? []
      : [
          {
            group: 'Values',
            status: 'pass',
            title: `externals and untraced cover the ${count(covered)} outside the module graph and staticDirs`,
            inPlace: ['externals.addUnseen'],
          },
        ];
  }

  unseen.sort();
  const more = unseen.length - FILES_SHOWN;
  const fix = externalsFix(input, unseen, inGraph, gitRoot);
  return [
    {
      group: 'Values',
      status: 'info',
      title: `${count(unseen.length)} outside the module graph and staticDirs`,
      detail: [
        "TurboSnap doesn't track them, so a change to one alone recaptures no stories. If Storybook reads them when it builds, such as Sass partials, files preview-head.html links, or files a plugin loads, list them in externals, from the repository root:",
        ...unseen.slice(0, FILES_SHOWN).map((file) => `- ${file}`),
        ...(more > 0 ? [`- and ${more} more`] : []),
        ...(isTurboSnapOff(input)
          ? [
              'externals works only with TurboSnap: set "onlyChanged": true, or pass --only-changed to doctor when only CI or a script passes it.',
            ]
          : []),
      ].join('\n'),
      fix,
    },
  ];
}
