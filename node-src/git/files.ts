import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import pLimit, { type LimitFunction } from 'p-limit';
import path from 'path';

import { NULL_BYTE } from '../lib/utilities';
import { Repository, settingsOf } from './repository';
import { assertNotOption, type Revision } from './revisions';
import { runGit, runGitEntries, runGitToFile } from './runner';

// Tree entry mode git assigns to symbolic links, as printed by `git ls-tree`
// (regular files are 100644/100755, directories 040000, submodules 160000).
const SYMLINK_MODE = '120000';

// Infer a scope only from simple paths, including dotted filenames such as "postcss.config.js".
// Picomatch alternation can escape an apparent directory prefix: "src/a|b" also matches "b".
function literalGlobPrefix(glob: string): string {
  if (!/[./]/u.test(glob) || /[^\w./*?-]/u.test(glob)) return '';
  const parts = glob.replace(/^\.\//u, '').split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) return '';
  const wildcard = parts.findIndex((part) => /[*?]/u.test(part));
  return wildcard === -1 ? parts.join('/') : parts.slice(0, wildcard).join('/');
}

/**
 * Stream the paths in the git index, relative to the repository root. A monorepo's index can run
 * to millions of entries, so nothing holds the whole listing, and breaking out of the loop stops
 * git.
 *
 * @param repository The repository to list.
 * @param root The repository root, from `getRepositoryRoot`. Git runs there, because it lists only
 * the subtree of the directory it runs in.
 * @param globs Patterns that may narrow the listing to their literal prefixes. The caller still
 * matches each path against them.
 *
 * @returns Candidate paths in the index, including files missing from disk and submodule roots.
 */
export function listTrackedFiles(
  repository: Repository,
  root: string,
  globs: string[] = []
): AsyncIterable<string> {
  const settings = settingsOf(repository);
  const prefixes = new Set(globs.filter(Boolean).map((glob) => literalGlobPrefix(glob)));
  const pathspecs = [...prefixes];
  // Keep the original listing if any pattern needs the whole tree or the argument list would be too
  // long on some platforms.
  if (pathspecs.length > 0 && !prefixes.has('') && pathspecs.join(' ').length <= 4096) {
    return runGitEntries(settings, ['git', 'ls-files', '--full-name', '-z', '--', ...pathspecs], {
      cwd: root,
    });
  }

  // Run from the root because git lists only the current directory's subtree, and the CLI may run
  // from a subdirectory.
  return runGitEntries(settings, ['git', 'ls-files', '--full-name', '-z'], { cwd: root });
}

/**
 * Stream every file in the working tree that git doesn't ignore, tracked or not. Like
 * `listTrackedFiles`, nothing holds the whole listing, and breaking out of the loop stops git.
 *
 * @param repository The repository to list.
 * @param root The repository root, from `getRepositoryRoot`. Git runs there, because it lists only
 * the subtree of the directory it runs in.
 *
 * @returns Paths relative to the root, including tracked files missing from disk.
 */
export function listUnignoredFiles(repository: Repository, root: string): AsyncIterable<string> {
  return runGitEntries(
    settingsOf(repository),
    ['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: root }
  );
}

/**
 * Stream the files each recent commit changed, newest commit first. A busy repository's log runs
 * to many megabytes, so it is read one commit at a time.
 *
 * @param repository The repository to read. Open it at the root: paths are relative to it.
 * @param days How far back to go.
 *
 * @yields {string[]} Each commit's changed paths, unquoted.
 */
export async function* listFilesChangedByCommit(
  repository: Repository,
  days: number
): AsyncGenerator<string[]> {
  for await (const commit of runGitEntries(settingsOf(repository), [
    'git',
    '-c',
    'core.quotePath=false',
    'log',
    `--since=${days}.days`,
    '--format=%x00%H',
    '--name-only',
  ])) {
    // Each commit starts with a NUL, so the text before the first one is empty.
    if (!commit) continue;
    yield commit.split('\n').slice(1).filter(Boolean);
  }
}

/**
 * Whether git tracks a file.
 *
 * @param repository The repository the file is in.
 * @param file The file's absolute path.
 *
 * @returns True when the file, or a folder at its path, is in the index.
 */
export async function isTracked(repository: Repository, file: string) {
  // From the file's own folder, so the folders above it can't hold characters git reads as a glob.
  const listed = await runGit(
    settingsOf(repository),
    ['git', 'ls-files', '-z', '--', path.basename(file)],
    { cwd: path.dirname(file) }
  );
  return listed !== '';
}

/**
 * Whether git ignores a file, by every ignore rule it reads, optionally with one more pattern in
 * an excludes file. An excludes file ranks below every .gitignore, so a rule there that un-ignores
 * the file still wins over the extra pattern.
 *
 * @param repository The repository the file is in.
 * @param file The file's absolute path.
 * @param extraPattern A pattern to add, relative to the repository root.
 *
 * @returns True when git ignores the file.
 */
export async function isIgnored(repository: Repository, file: string, extraPattern?: string) {
  if (extraPattern === undefined) return checkIgnore(repository, [], file);
  const directory = await mkdtemp(path.join(tmpdir(), 'chromatic-exclude-'));
  try {
    const excludes = path.join(directory, 'exclude');
    await writeFile(excludes, `${extraPattern}\n`);
    return await checkIgnore(repository, ['-c', `core.excludesFile=${excludes}`], file);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function checkIgnore(repository: Repository, config: string[], file: string) {
  try {
    await runGit(settingsOf(repository), [
      'git',
      ...config,
      'check-ignore',
      '-q',
      '--no-index',
      '--',
      file,
    ]);
    return true;
  } catch (error) {
    // With -q, git exits 1 only to say no rule ignores the file.
    if (error.exitCode !== 1) throw error;
  }
  return false;
}

/**
 * Find the files in the index that match patterns, from the repository root, with one
 * `git ls-files`, whichever directory the CLI runs in.
 *
 * @param repository The repository to search.
 * @param root The repository root, from `getRepositoryRoot`.
 * @param patterns Patterns relative to the root, such as `package.json` or `**\/package.json`.
 *
 * @returns The matching paths, relative to the root, in index order.
 */
export async function findFilesFromRepositoryRoot(
  repository: Repository,
  root: string,
  ...patterns: string[]
): Promise<string[]> {
  // Ensure patterns are referenced from the repository root so that running
  // from within a subdirectory does not skip the directories above
  // e.g. /root/package.json, /root/**/package.json
  // Note that this does not use `path.join` to concatenate the file paths because
  // git uses forward slashes, even on windows
  const patternsFromRoot = patterns.map((pattern) => `${root}/${pattern}`);

  // Uses `--full-name` to ensure that all files found are relative to the repository root,
  // not the directory in which this is executed from
  const files = await runGit(settingsOf(repository), [
    'git',
    'ls-files',
    '--full-name',
    '-z',
    ...patternsFromRoot,
  ]);
  return files.split(NULL_BYTE).filter(Boolean);
}

// Each `git show` is its own process, and a lockfile can be tens of MB, so starting one per file per
// baseline at once can exhaust memory and push reads past the git timeout. Each repository gets its
// own lane, so two builds in one process, each with its own repository, don't wait on each other.
const showLanes = new WeakMap<Repository, LimitFunction>();

/**
 * Read a file as a revision has it, with `git show`, at most two at once per repository. Only the
 * command goes to the debug log, not the file.
 *
 * @param repository The repository to read.
 * @param revision The commit or ref.
 * @param fileName The file's path from the repository root.
 *
 * @returns The file's contents.
 */
export function readFileAt(repository: Repository, revision: Revision, fileName: string) {
  let limitShows = showLanes.get(repository);
  if (!limitShows) {
    limitShows = pLimit(2);
    showLanes.set(repository, limitShows);
  }
  return limitShows(() =>
    runGit(settingsOf(repository), ['git', 'show', `${revision}:${fileName}`], { logResult: false })
  );
}

/**
 * Follow committed symlinks at the given revision until reaching a regular file. `git show` on a
 * symlink outputs the link target string rather than the linked file's contents, which is wrong
 * for e.g. a `pnpm-lock.yaml` symlinked to a shared lockfile elsewhere in a monorepo.
 *
 * @param repository The repository to read.
 * @param revision The commit or ref to resolve the path at.
 * @param fileName The repository-relative path to resolve.
 *
 * @returns The repository-relative path of the regular file the symlink chain points to, or
 * undefined when the path itself isn't at the revision.
 */
async function resolveSymlinkAt(repository: Repository, revision: string, fileName: string) {
  assertNotOption(revision);
  const settings = settingsOf(repository);
  const visited = new Set<string>();
  let current = fileName;

  while (!visited.has(current)) {
    visited.add(current);
    const entry = await runGit(settings, [
      'git',
      'ls-tree',
      '--full-tree',
      revision,
      '--',
      current,
    ]);
    // `ls-tree` prints nothing for a path the tree doesn't have, and fails for a missing revision.
    // A symlink whose target is missing is a broken file, not an added one.
    if (!entry.trim() && current === fileName) return undefined;
    if (!entry.startsWith(SYMLINK_MODE)) {
      return current;
    }

    const target = await runGit(settings, ['git', 'show', `${revision}:${current}`]);
    current = path.posix.join(path.posix.dirname(current), target.trim());
  }

  throw new Error(`Symbolic link cycle: ${revision}:${fileName}`);
}

const limitCopies = pLimit(10);

/**
 * Error thrown when checking out a baseline file via `git show` fails.
 */
export class BaselineCheckoutFailedError extends Error {
  /** Whether git reported that the file isn't at the baseline, as for a file added since. */
  public readonly fileMissing: boolean;

  constructor(
    public pathspec: string,
    { fileMissing = false, ...options }: { cause?: unknown; fileMissing?: boolean } = {}
  ) {
    super(`Failed to check out baseline file: ${pathspec}`, options);
    this.name = 'BaselineCheckoutFailedError';
    this.fileMissing = fileMissing;
  }
}

/**
 * Write a file as a revision has it to the same path under a directory, so files copied together
 * keep the repository's layout. A committed symlink is followed to the file it links to.
 *
 * @param repository The repository to read.
 * @param revision The commit, usually a baseline's, as the index sent it.
 * @param fileName The file's path from the repository root.
 * @param directory The directory to write it under.
 *
 * @returns Once the file is written. Rejects with `BaselineCheckoutFailedError` when git fails,
 * including for a revision that starts with `-`, and sets its `fileMissing` when the revision
 * doesn't have the path. A failure to create the file's directory rejects with that error as is.
 */
export async function copyFileAt(
  repository: Repository,
  revision: string,
  fileName: string,
  directory: string
): Promise<void> {
  const pathspec = `${revision}:${fileName}`;

  await limitCopies(async () => {
    const targetFileName = path.join(directory, fileName);
    await mkdir(path.dirname(targetFileName), { recursive: true });

    const settings = settingsOf(repository);
    settings.log.debug(`Checking out file ${pathspec} at ${targetFileName}`);
    let fileMissing = false;
    try {
      const resolvedFileName = await resolveSymlinkAt(repository, revision, fileName);
      fileMissing = resolvedFileName === undefined;
      // A missing file still goes through `git show`, so the error it fails with is unchanged.
      await runGitToFile(
        settings,
        ['git', 'show', `${revision}:${resolvedFileName ?? fileName}`],
        targetFileName
      );
    } catch (error) {
      throw new BaselineCheckoutFailedError(pathspec, { cause: error, fileMissing });
    }
  });
}

/**
 * Whether a revision's tree has a path, such as a directory, with `git ls-tree`.
 *
 * @param repository The repository to read.
 * @param revision The commit or ref.
 * @param repositoryPath The path from the repository root.
 *
 * @returns True if the tree has the path. Rejects when git can't find the revision.
 */
export async function pathExistsAt(
  repository: Repository,
  revision: Revision,
  repositoryPath: string
): Promise<boolean> {
  assertNotOption(revision);
  const entry = await runGit(settingsOf(repository), [
    'git',
    'ls-tree',
    '--full-tree',
    revision,
    '--',
    repositoryPath,
  ]);
  return entry.trim() !== '';
}
