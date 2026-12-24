import { existsSync } from 'node:fs';
import path from 'node:path';

import {
  getCloneDepth,
  GitTimeout,
  listFilesChangedByCommit,
  openRepository,
} from '../../node-src/git';
import { getStorybookProjectRoot } from '../../node-src/lib/getStorybookProjectRoot';
import { createLogger } from '../../node-src/lib/log';
import { isDirectory } from '../../node-src/lib/pathKind';
import { readStatsFile } from '../../node-src/lib/turbosnap/stats/readStatsFile';
import { buildManifest } from '../../node-src/lib/turbosnap/v2/manifest';
import { isInstalledPackagePath, isSyntheticFile } from '../../node-src/lib/turbosnap/v2/paths';
import { realProjectFiles } from '../../node-src/lib/turbosnap/v2/projectFiles';
import type { Check } from './checks';
import type { DoctorInput } from './doctorInput';
import { isGitTimeout, repositoryAt } from './git';
import { relativeOrDot } from './shared';
import { storybookBuildTarget } from './storybookBuild';
import { unseenFileChecks } from './unseenFiles';

const HISTORY_DAYS = 90;
const IMPORTS_SHOWN = 5;
const FILES_SHOWN = 5;
const PREVIEW_FILE = /^preview\.[cm]?[jt]sx?$/;

type Graph = Map<string, { dependencies: Set<string> }>;

/**
 * Every file the roots reach.
 *
 * @param graph The manifest's files and their dependencies.
 * @param roots Where to start.
 *
 * @returns The files reached, roots included.
 */
function reach(graph: Graph, roots: Iterable<string>) {
  const seen = new Set<string>();
  const queue = [...roots];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    queue.push(...(graph.get(file)?.dependencies ?? []));
  }
  return seen;
}

/**
 * A path to paste into a shell. Doctor's own build sits in the temporary folder, whose path may
 * have a space or other characters a shell reads. Single quotes keep every character in sh. On
 * Windows, double quotes keep spaces in cmd and PowerShell, and a Windows path has no `"`.
 *
 * @param file The path.
 *
 * @returns The path, quoted when it needs quotes.
 */
function shellQuote(file: string) {
  const windows = process.platform === 'win32';
  // A backslash separates folders on Windows, but sh reads it as an escape.
  if ((windows ? /^[\w./\\:-]+$/ : /^[\w./:-]+$/).test(file)) return file;
  return windows ? `"${file}"` : `'${file.replaceAll("'", String.raw`'\''`)}'`;
}

const plural = (n: number, word: string) =>
  `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

/**
 * Splits files into the project's own and installed packages', leaving out the builder's
 * generated modules.
 *
 * @param files Manifest keys.
 *
 * @returns The project files, and how many package files there are.
 */
function split(files: Iterable<string>) {
  const real = [...files].filter((file) => !isSyntheticFile(file));
  const project = real.filter((file) => !isInstalledPackagePath(file));
  return { project, packages: real.length - project.length };
}

const describe = ({ project, packages }: ReturnType<typeof split>) =>
  `${plural(project.length, 'project file')} and ${plural(packages, 'package file')}`;

// Shorter, for one line per import: "12 project and 340 package files".
const brief = ({ project, packages }: ReturnType<typeof split>) =>
  `${project.length.toLocaleString('en-US')} project and ${plural(packages, 'package file')}`;

/**
 * Counts the recent commits that changed any of the files, from the history of this clone.
 *
 * @param input What loadDoctorInput read, for its repository root and `gitTimeout`.
 * @param input.gitRoot Absolute repository root.
 * @param input.options The project's options.
 * @param files Repository-relative paths.
 *
 * @returns How many commits changed one, and how often each file changed; 'shallow' when the clone
 * lacks the history; or undefined when git can't tell. Rejects when git fails to read the history.
 */
async function recentChanges(
  { gitRoot, options }: Pick<DoctorInput, 'options'> & { gitRoot: string },
  files: Set<string>
) {
  const repository = repositoryAt(gitRoot, options);
  const depth = await getCloneDepth(repository);
  if (depth !== 'full') return depth;
  let commits = 0;
  const perFile = new Map<string, number>();
  for await (const changed of listFilesChangedByCommit(repository, HISTORY_DAYS)) {
    const touched = changed.filter((file) => files.has(file));
    if (touched.length > 0) commits += 1;
    for (const file of touched) perFile.set(file, (perFile.get(file) ?? 0) + 1);
  }
  return { commits, perFile };
}

/**
 * The line about how often the project files behind preview changed.
 *
 * @param input What loadDoctorInput read, with its repository root.
 * @param files Repository-relative project files behind preview.
 *
 * @returns The line, and how many commits changed one, or undefined when git can't tell.
 */
async function historyLine(input: DoctorInput & { gitRoot: string }, files: Set<string>) {
  if (files.size === 0) return { commits: 0 };
  const changes = await recentChanges(input, files).catch((error: Error) => error);
  // Unknown history is info, not a pass.
  if (changes === 'shallow') {
    return {
      commits: undefined,
      line: "This clone is shallow, so doctor can't tell how often they change.",
    };
  }
  if (!changes || changes instanceof Error) {
    // The history is one line of one check, so a git command that ran out of time doesn't stop
    // doctor. The line names it, with the runner's hint to raise gitTimeout.
    const timedOut = changes && isGitTimeout(changes);
    const reason = timedOut ? ` ${changes.message.replace('\n', '. ')}` : '';
    return {
      commits: undefined,
      line: `Doctor couldn't read the git history to tell how often they change.${reason}`,
    };
  }
  if (changes.commits === 0) {
    return {
      commits: 0,
      line: `No commit in the last ${HISTORY_DAYS} days changed one of the project files. (Packages change through the lockfile, so they aren't counted.)`,
    };
  }
  const often = [...changes.perFile]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, FILES_SHOWN)
    .map(([file, n]) => `- ${file}: ${plural(n, 'commit')}`);
  return {
    commits: changes.commits,
    line: [
      `${plural(changes.commits, 'commit')} in the last ${HISTORY_DAYS} days changed one of the project files. (Packages change through the lockfile, so they aren't counted.)`,
      'Changed most often:',
      ...often,
    ].join('\n'),
  };
}

/**
 * What one preview file reaches, how often those files change, and which of its imports bring
 * them in.
 *
 * @param input What loadDoctorInput read.
 * @param graph The manifest's files.
 * @param preview The preview file's manifest key.
 * @param repoPath Turns a manifest key into a repository-relative path, the path every list shows
 * and `chromatic trace` takes.
 * @param traceArguments The trace hint's options, before `<file>`.
 * @param skipped Files TurboSnap doesn't hash, such as untraced ones, whose changes recapture nothing.
 *
 * @returns The check.
 */
async function previewCheck(
  input: DoctorInput & { gitRoot: string },
  graph: Graph,
  preview: string,
  repoPath: (key: string) => string,
  traceArguments: string,
  skipped: ReadonlySet<string>
): Promise<Check> {
  // A skipped file is still walked through, but a change to it recaptures nothing, so it isn't counted.
  const counted = (files: Iterable<string>) =>
    [...files].filter((file) => file !== preview && !skipped.has(file));
  const reached = split(counted(reach(graph, [preview])));
  const history = await historyLine(
    input,
    new Set(reached.project.map((file) => repoPath(file)).filter((file) => !file.startsWith('..')))
  );

  const direct = [...(graph.get(preview)?.dependencies ?? [])];
  const imports = direct
    .map((dependency) => {
      const below = reach(graph, [dependency]);
      const through = split(counted(below));
      // What preview still reaches through its other imports, even when one of them also reaches
      // this import's file.
      const withoutIt = reach(
        graph,
        direct.filter((other) => other !== dependency)
      );
      const only = split(counted([...below].filter((file) => !withoutIt.has(file))));
      // The project file below it that imports the most, which is usually the barrel.
      const widest = through.project
        .map((file) => ({ file, imports: graph.get(file)?.dependencies.size ?? 0 }))
        .sort((a, b) => b.imports - a.imports)
        .at(0);
      return { dependency, through, only, widest };
    })
    .filter(({ through }) => through.project.length + through.packages > 0)
    .sort(
      (a, b) =>
        b.only.project.length - a.only.project.length ||
        b.only.packages - a.only.packages ||
        b.through.project.length - a.through.project.length
    );

  const lines = [
    'With TurboSnap, a change to any of them recaptures every story.',
    ...(history.line ? [history.line] : []),
    ...(imports.length > 0 ? ['Imports that reach the most, and what only they reach:'] : []),
    ...imports.slice(0, IMPORTS_SHOWN).map(({ dependency, through, only, widest }) => {
      let barrel = '';
      if (widest && widest.imports >= 5) {
        barrel =
          widest.file === dependency
            ? `; imports ${widest.imports} files itself, like a barrel`
            : `; ${repoPath(widest.file)} below it imports ${widest.imports} files, like a barrel`;
      }
      return `- ${repoPath(dependency)}: ${brief(through)} (only through it: ${only.project.length} and ${only.packages})${barrel}`;
    }),
    `To see how preview reaches one file, run chromatic trace ${traceArguments} <file>.`,
  ];
  // A warning only when the files behind preview changed recently, info when git can't tell, and
  // never a failure.
  let status: Check['status'] = history.commits ? 'warn' : 'pass';
  if (history.commits === undefined) status = 'info';
  return {
    group: 'Values',
    status,
    title: `${repoPath(preview)} reaches ${describe(reached)}`,
    detail: lines.join('\n'),
  };
}

/**
 * Builds the TurboSnap manifest a build would, from the stats file and the options doctor read.
 *
 * @param input What loadDoctorInput read.
 * @param paths Where the repository, the Storybook project and the stats file are.
 * @param paths.gitRoot Absolute repository root.
 * @param paths.projectRoot Absolute Storybook project root.
 * @param paths.statsFile Absolute path of preview-stats.json.
 *
 * @returns The manifest.
 */
async function readManifest(
  input: DoctorInput,
  paths: { gitRoot: string; projectRoot: string; statsFile: string }
) {
  const { options } = input;
  const log = createLogger({}, { logLevel: 'silent' });
  return buildManifest(await readStatsFile(paths.statsFile), {
    log,
    projectRoot: paths.projectRoot,
    gitRoot: paths.gitRoot,
    untraced: options.untraced ?? [],
    configDir: input.storybookConfigDirectory,
    staticDirs: [],
    externals: options.externals ?? [],
    projectFiles: realProjectFiles({
      log,
      repository: openRepository({ log, timeout: GitTimeout.fromOptions(options) }),
    }),
  });
}

/**
 * The check when there's no stats file: how to make one.
 *
 * @param statsFile Absolute path of the missing stats file.
 * @param shown The stats file, as shown.
 *
 * @returns The check.
 */
function missingStatsCheck(statsFile: string, shown: string): Check {
  const folder = path.dirname(shown);
  // A file where Storybook would build, such as storybook-static, can't hold a stats file.
  // eslint-disable-next-line no-restricted-syntax -- Storybook creates a missing build folder, so only a file at the path blocks it, which isDirectory() alone can't tell from nothing.
  const inFile = existsSync(path.dirname(statsFile)) && !isDirectory(path.dirname(statsFile));
  const move = inFile
    ? `${folder} is a file, so Storybook can't build into it. Move it, then build`
    : 'Build';
  const statsHint = `${move} Storybook into ${folder} with --stats-json, then run doctor again.`;
  return {
    group: 'Values',
    status: 'info',
    title: `No ${shown} to show what preview imports`,
    detail: `${statsHint} With TurboSnap, a change to any file preview imports recaptures every story.`,
    statsHint,
  };
}

/**
 * Where `storybook build --stats-json` writes the stats file: the prebuilt folder, else the
 * default output folder.
 *
 * @param input What loadDoctorInput read.
 *
 * @returns The absolute path.
 */
function statsFileFor(input: DoctorInput) {
  const folder = input.options.storybookBuildDir || 'storybook-static';
  return path.join(path.resolve(input.cwd, folder), 'preview-stats.json');
}

// TurboSnap doesn't apply to Playwright, Cypress or React Native, and Vitest's Storybook ships in a
// package.
const turboSnapReads = ({ options, reactNative }: DoctorInput) =>
  !options.playwright && !options.cypress && !options.vitest && !reactNative;

/**
 * Shows what the Storybook preview pulls in, from an existing stats file: with TurboSnap, a change
 * to any of those files recaptures every story. The preview checks are read-only, with no fix: they
 * change no hash or capture decision. With a stats file, it also lists the files TurboSnap can't
 * see, which --fix can add to externals; see `unseenFileChecks`.
 *
 * @param input What loadDoctorInput read.
 * @param builtStatsFile The stats file doctor built in a temporary folder, read in place of the
 * project's own.
 *
 * @returns One check per preview file and the unseen-file check when there are such files, or one
 * check that says how to make a stats file, and how doctor can build it when it can.
 */
export async function previewReachChecks(
  input: DoctorInput,
  builtStatsFile?: string
): Promise<Check[]> {
  const { gitRoot, options } = input;
  if (!gitRoot || !turboSnapReads(input)) return [];
  const statsFile = builtStatsFile ?? statsFileFor(input);
  const relative = relativeOrDot(input.cwd, statsFile);
  const shown = relative.startsWith('..') ? statsFile : relative;
  // eslint-disable-next-line no-restricted-syntax -- Anything here is read, so a folder fails to read instead of reading as missing.
  if (!existsSync(statsFile)) {
    return [
      { ...missingStatsCheck(statsFile, shown), storybookBuild: storybookBuildTarget(input) },
    ];
  }

  const projectRoot = getStorybookProjectRoot({
    storybookBaseDir: options.storybookBaseDir,
    gitRootPath: gitRoot,
  });
  let manifest: Awaited<ReturnType<typeof buildManifest>>;
  try {
    manifest = await readManifest(input, { gitRoot, projectRoot, statsFile });
  } catch (err) {
    return [
      {
        group: 'Values',
        status: 'info',
        title: `Couldn't read ${shown} to show what preview imports`,
        detail: err instanceof Error ? err.message : String(err),
      },
    ];
  }

  const repoPath = (key: string) => relativeOrDot(gitRoot, path.resolve(projectRoot, key));
  // Trace reads the stats file from the working directory, but the files and its -b from the
  // repository root, where -b defaults to. Doctor's project root defaults to the working directory.
  const baseDirectory = relativeOrDot(gitRoot, projectRoot);
  const traceArguments = [
    `-s ${shellQuote(shown)}`,
    ...(baseDirectory === '.' ? [] : [`-b ${shellQuote(baseDirectory)}`]),
  ].join(' ');
  const configKey = relativeOrDot(projectRoot, input.storybookConfigDirectory);
  const previews = [...manifest.attribution.previewSubtree].filter(
    (file) =>
      path.posix.dirname(file).replace(/^\.\//, '') === configKey &&
      PREVIEW_FILE.test(path.posix.basename(file))
  );
  return [
    ...(await Promise.all(
      previews.map((preview) =>
        previewCheck(
          { ...input, gitRoot },
          manifest.files,
          preview,
          repoPath,
          traceArguments,
          new Set(manifest.skippedFiles.keys())
        )
      )
    )),
    ...(await unseenFileChecks(
      input,
      { gitRoot, projectRoot, buildDirectory: path.dirname(statsFile) },
      manifest.files.keys()
    )),
  ];
}
