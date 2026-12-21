/**
 * What only describes the project and its clone to Chromatic: when the repository and its Storybook
 * were created, how many people commit, how many app files there are, and how deep and filtered the
 * clone is. A build goes on without any of them, so none of these getters throws.
 */
import { readFile } from 'fs/promises';
import path from 'path';

import { CloneDepth, CloneFilter } from '../types';
import { DEFAULT_METADATA_GIT_TIMEOUT_MILLISECONDS } from './constants';
import { orUndefined, Repository, settingsOf } from './repository';
import { runGitCountLines, runGitFirstLine } from './runner';

const newline = /\r\n|\r|\n/; // Git may return \n even on Windows, so we can't use EOL

/**
 * The timeout for git commands that only collect build metadata. The build doesn't need their
 * results, and slow metadata commands used to fail builds, so the repository's timeout is capped
 * at `DEFAULT_METADATA_GIT_TIMEOUT_MILLISECONDS`.
 *
 * @param repository The repository.
 *
 * @returns The timeout in milliseconds.
 */
function getMetadataGitTimeout(repository: Repository) {
  return Math.min(settingsOf(repository).timeout, DEFAULT_METADATA_GIT_TIMEOUT_MILLISECONDS);
}

/**
 * Determine the date the repository was created
 *
 * @param repository The repository to read.
 *
 *  NOTE: This function is not necessary for the build. It provides metadata to the build, and will return `undefined`
 *       if the command fails or times out.
 *
 * @returns Date The date the repository was created, or `undefined` if the command fails or times out.
 */
export async function getRepositoryCreationDate(repository: Repository) {
  try {
    const dateString = await runGitFirstLine(
      settingsOf(repository),
      ['git', 'log', '--reverse', '--format=%cd', '--date=iso'],
      { timeout: getMetadataGitTimeout(repository) }
    );

    return new Date(dateString);
  } catch {
    return undefined;
  }
}

/**
 * Determine the date the storybook was added to the repository
 *
 * @param repository The repository to read.
 * @param configDirectory Storybook's configured config directory, if set
 *
 *  NOTE: This function is not necessary for the build. It provides metadata to the build, and will return `undefined`
 *       if the command fails or times out.
 *
 * @returns Date The date the storybook was added, or `undefined` if the command fails or times out.
 */
export async function getStorybookCreationDate(repository: Repository, configDirectory?: string) {
  try {
    const directory = configDirectory ?? '.storybook';
    const dateString = await runGitFirstLine(
      settingsOf(repository),
      ['git', 'log', '--follow', '--reverse', '--format=%cd', '--date=iso', '--', directory],
      { timeout: getMetadataGitTimeout(repository) }
    );
    return new Date(dateString);
  } catch {
    return undefined;
  }
}

/**
 * Determine the number of committers in the last 6 months
 *
 * @param repository The repository to read.
 *
 *  NOTE: This function is not necessary for the build. It provides metadata to the build, and will return `undefined`
 *       if the command fails or times out.
 *
 * @returns number The number of committers, or `undefined` if the command fails or times out.
 */
export async function getNumberOfCommitters(repository: Repository) {
  try {
    return await runGitCountLines(
      settingsOf(repository),
      ['git', 'shortlog', '-sn', '--all', '--since=6 months ago'],
      { timeout: getMetadataGitTimeout(repository) }
    );
  } catch {
    return undefined;
  }
}

/**
 * Find the number of files in the git index that include a name with the given prefixes.
 *
 * @param repository The repository to read.
 * @param nameMatches The names to match - will be matched with upper and lowercase first letter
 * @param extensions The filetypes to match
 *
 * NOTE: This function is not necessary for the build. It provides metadata to the build, and will return `undefined`
 *       if the command fails or times out.
 *
 * @returns The number of files matching the above, or `undefined` if the command fails
 */
export async function getCommittedFileCount(
  repository: Repository,
  nameMatches: string[],
  extensions: string[]
) {
  try {
    const bothCasesNameMatches = nameMatches.flatMap((match) => [
      match,
      [match[0].toUpperCase(), ...match.slice(1)].join(''),
    ]);

    const globs = bothCasesNameMatches.flatMap((match) =>
      extensions.map((extension) => `*${match}*.${extension}`)
    );
    return await runGitCountLines(settingsOf(repository), ['git', 'ls-files', '--', ...globs], {
      timeout: getMetadataGitTimeout(repository),
    });
  } catch {
    return undefined;
  }
}

/**
 * Determine whether the current repository has a shallow clone (truncated commit history).
 *
 * Uses `git rev-parse --is-shallow-repository` (available since Git 2.15). The depth only
 * describes the clone and marks shallow boundaries, so a failure is logged instead.
 *
 * @param repository The repository to read.
 *
 * @returns `'shallow'` if the repository has truncated history, `'full'` otherwise, or undefined
 * when git fails.
 */
export async function getCloneDepth(repository: Repository): Promise<CloneDepth | undefined> {
  return orUndefined(
    repository,
    async () => {
      const result = await runGitFirstLine(settingsOf(repository), [
        'git',
        'rev-parse',
        '--is-shallow-repository',
      ]);
      return result.trim() === 'true' ? 'shallow' : 'full';
    },
    (log, error) => log.debug({ err: error }, 'Failed to detect clone depth')
  );
}

/**
 * Return the shallow boundary commits: commits that are present locally but whose parents were
 * not fetched. These are the SHAs listed in the `.git/shallow` file.
 *
 * The file path is resolved via `git rev-parse --git-path shallow` so that git worktrees are
 * handled correctly. If the file does not exist (i.e. the repository is not shallow) an empty
 * array is returned. Callers ask only when `getCloneDepth` says the clone is shallow.
 *
 * @param repository The repository to read.
 *
 * @returns A list of commit SHAs at the shallow boundary, `[]` for a non-shallow repository, or
 * undefined when git fails.
 */
export async function getShallowBoundaryCommits(repository: Repository) {
  return orUndefined(
    repository,
    () => readShallowBoundaryCommits(repository),
    (log, error) => log.debug({ err: error }, 'Failed to retrieve shallow boundary commits')
  );
}

async function readShallowBoundaryCommits(repository: Repository): Promise<string[]> {
  const settings = settingsOf(repository);
  const shallowFilePath = await runGitFirstLine(settings, [
    'git',
    'rev-parse',
    '--git-path',
    'shallow',
  ]);
  // Security check: ensure the shallow file path looks right before reading it
  if (!/\.git[/\\]shallow$/.test(shallowFilePath.trim())) {
    throw new Error(`Unexpected shallow file path: ${shallowFilePath}`);
  }
  // Git prints the path relative to where it ran.
  const contents = await readFile(
    path.resolve(settings.cwd ?? '', shallowFilePath.trim()),
    'utf8'
  ).catch(() => '');
  return contents.split(newline).filter(Boolean);
}

/**
 * Determine whether the repository uses a partial clone filter, and if so which kind.
 *
 * Reads `remote.origin.partialclonefilter` from the git config. Git exits non-zero when the key
 * is absent (i.e. for a standard full clone), so the non-zero case is treated as `'full'`.
 *
 * @param repository The repository to read.
 *
 * @returns
 *   - `'blobless'` when cloned with `--filter=blob:none`
 *   - `'treeless'` when cloned with `--filter=tree:0`
 *   - `'full'` for a standard clone (no filter configured)
 */
export async function getCloneFilter(repository: Repository): Promise<CloneFilter> {
  // git config exits non-zero when the key is absent, which is the normal case for a full clone.
  const result = await runGitFirstLine(settingsOf(repository), [
    'git',
    'config',
    'remote.origin.partialclonefilter',
  ]).catch(() => '');
  if (result.trim() === 'blob:none') return 'blobless';
  if (result.trim() === 'tree:0') return 'treeless';
  return 'full';
}
