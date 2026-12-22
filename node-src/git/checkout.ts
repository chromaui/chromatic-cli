/**
 * What the build needs to know about the checkout: git's version, the branch, the user's email, the
 * remote's slug, the root, whether there is a commit before HEAD, and a hash of uncommitted files.
 * Each getter owns its failure: one that returns `undefined` logs the failure, and the others throw.
 */
import { stat } from 'fs/promises';
import pLimit from 'p-limit';
import path from 'path';

import {
  DEFAULT_DIAGNOSTICS_FILE,
  DEFAULT_LOG_FILE,
  DEFAULT_STORYBOOK_LOG_FILE,
} from '../lib/getOptions';
import { orUndefined, Repository, settingsOf } from './repository';
import { runGit } from './runner';

const newline = /\r\n|\r|\n/; // Git may return \n even on Windows, so we can't use EOL

/**
 * Check that git finds a repository, so a caller can fail with one message outside a repository
 * whatever it reads first.
 *
 * @param repository The repository to check.
 *
 * @throws {GitError} `GitError.notARepository`, naming `git rev-parse --git-dir`, outside a
 * repository.
 */
export async function assertRepository(repository: Repository) {
  await runGit(settingsOf(repository), ['git', 'rev-parse', '--git-dir']);
}

/**
 * The version of git on the host, such as `2.39.5`.
 *
 * @param repository The repository git runs in.
 *
 * @returns The version, without git's own suffix such as `(Apple Git-154)`.
 */
export async function getVersion(repository: Repository) {
  const result = await runGit(settingsOf(repository), ['git', '--version']);
  return result.replace('git version ', '').replace(/\s*\(.*\)/, '');
}

/**
 * The user's email from git's config.
 *
 * @param repository The repository to read.
 *
 * @returns The email, or undefined when git has none, which it reports by exiting 1.
 */
export async function getUserEmail(repository: Repository) {
  return orUndefined(
    repository,
    () => runGit(settingsOf(repository), ['git', 'config', 'user.email']),
    (log, error) => log.debug('Failed to retrieve Git user email', error)
  );
}

/**
 * The slug consists of the last two parts of the URL, at least for GitHub, GitLab and Bitbucket,
 * and is typically followed by `.git`. The regex matches the last two parts between slashes, and
 * ignores the `.git` suffix and any trailing slashes, so it matches something like
 * `ownername/reponame`.
 * Azure DevOps HTTPS remotes (`.../<project>/_git/<repo>`) produce `<project>/<repo>` just like
 * Azure DevOps SSH remotes do. Short-form HTTPS remotes (`.../_git/<repo>`) omit the project when
 * it shares the repo's name, so they produce `<repo>/<repo>`. Azure DevOps project and repo names
 * may contain spaces, so their percent-encoded segments are decoded.
 *
 * @param repository The repository to read.
 *
 * @returns The slug of the remote URL, or undefined when git can't read the URL, such as with no
 * `origin` remote.
 */
export async function getSlug(repository: Repository) {
  return orUndefined(
    repository,
    () => readSlug(repository),
    (log, error) => log.debug('Failed to retrieve Git repository slug', error)
  );
}

async function readSlug(repository: Repository) {
  const result = await runGit(settingsOf(repository), [
    'git',
    'config',
    '--get',
    'remote.origin.url',
  ]);
  const downcasedResult = result.toLowerCase().replace(/\/+$/, '');
  const [, genericSlug] = downcasedResult.match(/([^/:]+\/[^/]+?)(\.git)?$/) || [];
  if (!/(dev\.azure\.com|visualstudio\.com)/.test(downcasedResult)) return genericSlug;

  const slug = getAzureHttpsSlug(downcasedResult) ?? genericSlug;
  return safeDecode(slug);
}

// Returns `<project>/<repo>` for Azure DevOps HTTPS remotes, or undefined for any other remote
function getAzureHttpsSlug(remoteUrl: string) {
  if (!remoteUrl.includes('/_git/')) return undefined;
  let url: URL;
  try {
    url = new URL(remoteUrl);
  } catch {
    return undefined;
  }
  const segments = url.pathname.split('/').filter(Boolean);
  const gitIndex = segments.indexOf('_git');
  const repo = segments[gitIndex + 1]?.replace(/\.git$/, '');
  if (!repo) return undefined;
  // Skip the org on dev.azure.com, or the optional DefaultCollection on visualstudio.com
  const prefixLength =
    url.hostname === 'dev.azure.com' || segments[0] === 'defaultcollection' ? 1 : 0;
  // Short-form URLs omit the project when it shares the repo's name
  const project = gitIndex > prefixLength ? segments[gitIndex - 1] : repo;
  return `${project}/${repo}`;
}

function safeDecode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * The branch HEAD is on.
 *
 * @param repository The repository to read.
 *
 * @returns The branch name, or `HEAD` when HEAD is detached.
 */
export async function getBranch(repository: Repository) {
  const settings = settingsOf(repository);
  try {
    // Git v2.22 and above
    // Yields an empty string when in detached HEAD state
    const branch = await runGit(settings, ['git', 'branch', '--show-current']);
    return branch || 'HEAD';
  } catch {
    try {
      // Git v1.8 and above
      // Throws when in detached HEAD state
      const reference = await runGit(settings, ['git', 'symbolic-ref', 'HEAD']);
      return reference.replace(/^refs\/heads\//, ''); // strip the "refs/heads/" prefix
    } catch {
      // Git v1.7 and above
      // Yields 'HEAD' when in detached HEAD state
      const reference = await runGit(settings, ['git', 'rev-parse', '--abbrev-ref', 'HEAD']);
      return reference.replace(/^heads\//, ''); // strip the "heads/" prefix that's sometimes present
    }
  }
}

/**
 * Whether HEAD has at least one parent commit.
 *
 * @param repository The repository to read.
 *
 * @returns True if `git log --skip=1` finds a commit.
 */
export async function hasPreviousCommit(repository: Repository) {
  const result = await runGit(settingsOf(repository), [
    'git',
    '--no-pager',
    'log',
    '-n',
    '1',
    '--skip=1',
    '--format=%H',
  ]);

  // Ignore lines that don't match the expected format (e.g. gpg signature info)
  const allhex = new RegExp('^[a-f0-9]+$');
  return result.split('\n').some((line: string) => allhex.test(line));
}

/**
 * The repository's root directory, with `git rev-parse --show-toplevel`.
 *
 * @param repository The repository.
 *
 * @returns The absolute path of the root.
 */
export async function getRepositoryRoot(repository: Repository) {
  return runGit(settingsOf(repository), ['git', 'rev-parse', '--show-toplevel']);
}

// Lists `git diff` paths from the root despite a user's `diff.relative`, on any git (not --no-relative, which needs 2.28).
const fromRepositoryRoot = ['-c', 'diff.relative=false'] as const;

/**
 * Retrieve a hash of the uncommitted files: staged and unstaged changes anywhere in the repository,
 * and untracked files under the directory git runs in. It leaves out deleted files, gitignored
 * files, anything that isn't a regular file (such as a submodule or a nested repository), and the
 * files the CLI writes itself, which change on every run. There is no one single Git command to
 * reliably get this information, so we use a combination of commands grouped together.
 *
 * @param repository The repository to read.
 * @param ignoredFiles More files the CLI writes, such as a configured log file, in addition to the
 * default ones. Paths are absolute or relative to where git runs.
 *
 * @returns The uncommited hash, `''` when nothing is uncommitted, or undefined when git fails.
 */
export async function getUncommittedHash(
  repository: Repository,
  ignoredFiles: (string | undefined)[] = []
) {
  return orUndefined(
    repository,
    () => hashUncommittedFiles(repository, ignoredFiles),
    (log, error) => log.warn('Failed to retrieve uncommitted files hash', error)
  );
}

async function hashUncommittedFiles(repository: Repository, ignoredFiles: (string | undefined)[]) {
  const settings = settingsOf(repository);
  // Without `core.quotePath=false`, git quotes names with non-ASCII characters, which `stat` can't
  // find. Names with quotes, backslashes or control characters are still quoted and left out.
  const listChangedFiles = [
    'git',
    '-c',
    'core.quotePath=false',
    ...fromRepositoryRoot,
    'diff',
    '--name-only',
    '--diff-filter=d',
  ] as const;

  const [stagedOutput, unstagedOutput, untrackedOutput, repositoryRoot] = await Promise.all([
    runGit(settings, [...listChangedFiles, '--cached']),
    runGit(settings, listChangedFiles),
    runGit(settings, [
      'git',
      '-c',
      'core.quotePath=false',
      'ls-files',
      '--others',
      '--exclude-standard',
      '--full-name',
    ]),
    getRepositoryRoot(repository),
  ]);

  // Git lists paths relative to the repository root, with forward slashes.
  const ignoredPaths = new Set(
    [
      DEFAULT_LOG_FILE,
      DEFAULT_DIAGNOSTICS_FILE,
      DEFAULT_STORYBOOK_LOG_FILE,
      ...ignoredFiles,
    ].flatMap((file) => {
      if (!file) return [];
      const absolutePath = path.resolve(settings.cwd ?? '', file);
      return [path.relative(repositoryRoot, absolutePath).split(path.sep).join('/')];
    })
  );
  // Combine file listings into one path per line, stripping empty lines (including trailing
  // newlines from each output).
  const paths = [stagedOutput, unstagedOutput, untrackedOutput]
    .flatMap((output) => output.split(newline))
    .filter((listedPath) => listedPath && !ignoredPaths.has(listedPath));
  // Git also lists submodules and untracked nested repositories, which are directories, and a file
  // can be deleted after it's listed. hash-object fails on either, so only hash regular files.
  // A large untracked tree can list many paths, so only a few are checked at a time.
  const limitStat = pLimit(10);
  const isFile = await Promise.all(
    paths.map((listedPath) =>
      limitStat(() =>
        stat(path.join(repositoryRoot, listedPath)).then(
          (stats) => stats.isFile(),
          () => false
        )
      )
    )
  );
  const files = paths.filter((_, index) => isFile[index]).join('\n');

  if (!files) {
    return '';
  }

  // Pass the combined list of filenames to hash-object to retrieve a list of hashes. Then pass
  // the list of hashes to hash-object again to retrieve a single hash of all hashes. We use
  // stdin to avoid the limit on command line arguments.
  const fileHashes = await runGit(settings, ['git', 'hash-object', '--stdin-paths'], {
    input: files,
  });

  const uncommittedHashWithPadding = await runGit(settings, ['git', 'hash-object', '--stdin'], {
    input: fileHashes,
  });
  const uncommittedHash = uncommittedHashWithPadding.trim();

  // In case there are no uncommited changes (empty list), we always get this same hash.
  const noChangesHash = 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391';
  return uncommittedHash === noChangesHash ? '' : uncommittedHash;
}
