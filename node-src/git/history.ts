import { NULL_BYTE } from '../lib/utilities';
import type { VisitedCommit } from '../types';
import { GitError } from './gitError';
import { Repository, settingsOf } from './repository';
import {
  assertNotOption,
  isCommitSha,
  MissingReferenceError,
  type Reference,
  type Revision,
  type Sha,
} from './revisions';
import { runGit } from './runner';

const newline = /\r\n|\r|\n/; // Git may return \n even on Windows, so we can't use EOL

// Lists `git diff` paths from the root despite a user's `diff.relative`, on any git (not --no-relative, which needs 2.28).
const fromRepositoryRoot = ['-c', 'diff.relative=false'] as const;

// NOTE: At some point we should check that the commit has been pushed to the
// remote and the branch matches with origin/REF, but for now we are naive about
// adhoc builds.

/**
 * Read a commit's SHA, date and author.
 *
 * @param repository The repository to read.
 * @param revision The commit, or a branch from the environment. HEAD when unset.
 *
 * @returns The commit's details. Rejects with "Invalid revision" for a revision that starts with
 * `-`, so a caller's `.catch` handles it like any other failure.
 */
export async function getCommit(repository: Repository, revision = '') {
  // The revision can be a branch name from the environment (GITHUB_HEAD_REF).
  assertNotOption(revision);
  const result = await runGit(settingsOf(repository), [
    'git',
    '--no-pager',
    'log',
    '-n',
    '1',
    // Technically this yields the author info, not committer info
    '--format=%H ## %ct ## %ae ## %an',
    ...(revision ? [revision] : []),
  ]);

  // Ignore lines that don't match the expected format (e.g. gpg signature info)
  const format = new RegExp('^[a-f0-9]+ ## ');
  const data = result.split('\n').find((line: string) => format.test(line));

  const [commit, committedAtSeconds, committerEmail, committerName] = data?.split(' ## ') || [];
  const committedAt = Number(committedAtSeconds) * 1000;
  return { commit, committedAt, committerEmail, committerName };
}

/**
 * Whether a commit is in the repository, with one `git cat-file -e`.
 *
 * @param repository The repository to look in.
 * @param commit The commit. Anything other than a SHA doesn't exist, and git doesn't run.
 *
 * @returns True if the commit exists. Any git failure counts as missing.
 */
export async function commitExists(repository: Repository, commit: Sha): Promise<boolean> {
  if (!isCommitSha(commit)) return false;
  try {
    await runGit(settingsOf(repository), ['git', 'cat-file', '-e', `${commit}^{commit}`]);
    return true;
  } catch {
    // eslint-disable-next-line no-restricted-syntax -- Callers treat a commit git can't check like a missing one, and look further back for a baseline.
    return false;
  }
}

/**
 * Check commits one at a time with `commitExists`.
 *
 * @param repository The repository to look in.
 * @param commits The commits to check.
 *
 * @returns The subset of `commits` that exist.
 */
async function checkEachCommit(repository: Repository, commits: readonly Sha[]) {
  const existing = new Set<Sha>();
  for (const commit of commits) {
    if (await commitExists(repository, commit)) existing.add(commit);
  }
  return existing;
}

/**
 * Which of several commits are in the repository, with one `git cat-file --batch-check` that reads
 * them from stdin. Falls back to one `commitExists` per commit if that call fails.
 *
 * @param repository The repository to look in.
 * @param commits The commits.
 *
 * @returns The commits that exist, as given (not expanded to full SHAs).
 */
export async function commitsExist(
  repository: Repository,
  commits: readonly Sha[]
): Promise<Set<Sha>> {
  if (commits.length === 0) return new Set();
  const { log } = settingsOf(repository);

  let result: string;
  try {
    result = await runGit(settingsOf(repository), ['git', 'cat-file', '--batch-check'], {
      input: commits.map((commit) => `${commit}^{commit}`).join('\n'),
    });
  } catch (error) {
    // The single call can fail where individual checks would not, e.g. by hitting the git timeout
    // while a partial clone tries to lazily fetch several missing commits.
    log.debug(`git cat-file --batch-check failed, checking one at a time: ${error}`);
    return checkEachCommit(repository, commits);
  }

  // Git prints one line per input line, in order. Match by position, since an existing commit is
  // printed as its full SHA (`<sha> commit <size>`) which may differ from a short input SHA.
  // Anything else, such as `<input> missing` or `<input> ambiguous`, means it doesn't exist.
  const lines = result.split(newline);
  if (lines.length !== commits.length) {
    // Positions would no longer line up with the input, so don't trust any of them.
    log.debug(
      `git cat-file --batch-check returned ${lines.length} lines for ${commits.length} commits, checking one at a time`
    );
    return checkEachCommit(repository, commits);
  }
  return new Set(commits.filter((_, index) => lines[index]?.split(' ')[1] === 'commit'));
}

/**
 * Error thrown when the baseline commit can't be resolved locally (e.g. `git diff` rejects with
 * "bad object").
 */
export class AncestorMissingError extends Error {
  constructor(
    public commit: string,
    options?: { cause?: unknown }
  ) {
    super(`Baseline commit not resolvable locally: ${commit}`, options);
    this.name = 'AncestorMissingError';
  }
}

/**
 * Error thrown when a `git` subprocess fails for an unknown reason.
 */
export class GitCommandError extends Error {
  constructor(
    public command: string,
    options?: { cause?: unknown }
  ) {
    super(`Git command failed: ${command}`, options);
    this.name = 'GitCommandError';
  }
}

/**
 * The files changed between a commit and the working tree, including uncommitted changes to tracked
 * files, as paths from the repository root. Untracked files are not listed.
 *
 * @param repository The repository to read.
 * @param commit The commit to compare with. Anything other than a SHA is missing.
 *
 * @returns The changed files. Throws `AncestorMissingError` when git reports a bad object, as for a
 * full SHA the repository doesn't have, and `GitCommandError` for any other failure, including an
 * abbreviated SHA git can't resolve.
 */
export async function getChangedFilesSince(repository: Repository, commit: Sha) {
  if (!isCommitSha(commit)) {
    throw new AncestorMissingError(commit);
  }
  const command = [
    'git',
    '--no-pager',
    ...fromRepositoryRoot,
    'diff',
    '--name-only',
    commit,
  ] as const;
  try {
    const files = await runGit(settingsOf(repository), command);
    return files.split(newline).filter(Boolean);
  } catch (error) {
    // Read git's own diagnostic, not the message, which also holds the command.
    if (error instanceof GitError && /bad object/.test(error.stderr ?? '')) {
      throw new AncestorMissingError(commit, { cause: error });
    }
    throw new GitCommandError(command.join(' '), { cause: error });
  }
}

/**
 * Returns the git merge base between two branches, which is the best common ancestor between the
 * last commit on either branch. The "best" is defined by not having any descendants which are a
 * common ancestor themselves. Consider this example:
 *
 *   - A - M  <= main
 *      \ /
 *       B    <= develop
 *        \
 *         C  <= feature
 *
 * The merge base between main and feature is B, because it's the best common ancestor of C and M.
 * A is a common ancestor too, but it isn't the "best" one because it's an ancestor of B.
 *
 * It's also possible to have a situation with two merge bases, where there isn't one "best" option:
 *
 *   - A - M  <= main
 *      \ /
 *       x    (not a commit)
 *      / \
 *   - B - N  <= develop
 *
 * Here, both A and B are the best common ancestor between main and develop. Neither one is the
 * single "best" option because they aren't ancestors of each other. In this case we try to pick the
 * one on the base branch, but if that fails we just pick the first one and hope it works out.
 * Luckily this is an uncommon scenario.
 *
 * @param repository The repository to search.
 * @param head The head branch.
 * @param base The base branch.
 *
 * @returns The merge base, or undefined when the refs share no history. Throws
 * `MissingReferenceError` when git can't find either ref.
 */
export async function findMergeBase(
  repository: Repository,
  head: Reference,
  base: Reference
): Promise<Sha | undefined> {
  // Both come from `--patch-build`.
  assertNotOption(head);
  assertNotOption(base);
  const settings = settingsOf(repository);
  let result: string;
  try {
    result = await runGit(settings, ['git', 'merge-base', '--all', head, base]);
  } catch (error) {
    // git exits 1 when the refs share no history, and 128 with this diagnostic when a branch name
    // doesn't exist, such as a base branch that CI only fetched as `origin/<branch>`. Both are the
    // user's to fix. Read stderr, not the message, which also holds the refs themselves.
    if (error.exitCode === 1) return undefined;
    const missingReference =
      error.exitCode === 128 && error.stderr?.match(/^fatal: Not a valid object name (.+)/m)?.[1];
    if (missingReference) throw new MissingReferenceError(missingReference, error);
    throw error;
  }
  // `git merge-base` prints only full SHAs.
  const mergeBases = result
    .split(newline)
    .filter((line): line is Sha => !!line && !line.startsWith('warning: '));
  if (mergeBases.length === 0) return undefined;
  if (mergeBases.length === 1) return mergeBases[0];

  // If we find multiple merge bases, look for one on the base branch.
  // If we don't find a merge base on the base branch, just return the first one.
  const branchNames = await Promise.all(
    mergeBases.map(async (sha) => {
      const name = await runGit(settings, [
        'git',
        'name-rev',
        '--name-only',
        '--exclude=tags/*',
        sha,
      ]);
      return name.replace(/~\d+$/, ''); // Drop the potential suffix
    })
  );
  const baseReferenceIndex = branchNames.indexOf(base);
  return mergeBases[baseReferenceIndex] || mergeBases[0];
}

// `git rev-list` prints one full SHA-1 or SHA-256 per line. Keep only those, so nothing else that
// reaches its output, such as a warning, is ever sent to the index as a commit.
const FULL_SHA = /^(?:[\da-f]{40}|[\da-f]{64})$/;

/**
 * List commits with `git rev-list`, newest first: those reachable from `from` and not from
 * `exclude`. The revisions go on stdin, since a baseline walk can list enough of them to exceed the
 * OS limit on command line length (E2BIG). Excluded ones are written as `^<rev>`, because `--not`
 * on stdin needs git 2.42.
 *
 * @param repository The repository to read.
 * @param query Which commits to list.
 * @param query.from Revisions whose history to list.
 * @param query.exclude Revisions whose history to leave out.
 * @param query.since Leave out commits older than this, in seconds since the epoch. Ignored when 0.
 * @param query.max List at most this many commits.
 *
 * @returns The commits, as full SHAs.
 */
export async function listCommits(
  repository: Repository,
  {
    from,
    exclude,
    since,
    max,
  }: { from: Revision[]; exclude: Revision[]; since?: number; max?: number }
): Promise<Sha[]> {
  const output = await runGit(
    settingsOf(repository),
    [
      'git',
      'rev-list',
      ...(since ? ['--since', String(since)] : []),
      ...(max === undefined ? [] : ['-n', String(max)]),
      '--stdin',
    ],
    { input: [...from, ...exclude.map((revision) => `^${revision}`)].join('\n') }
  );
  return output.split(/\r?\n/).filter((line): line is Sha => FULL_SHA.test(line));
}

// Matches the `(#N)` suffix that GitHub and Bitbucket Cloud append to squash merge subjects.
const PROBABLE_SQUASH_MERGE_RE = /\(#\d+\)/;

type VisitedCommitDetail = Pick<
  VisitedCommit,
  'commit' | 'parentCommits' | 'isProbableSquashMerge'
>;

/**
 * Read each commit's parents, and whether its subject looks like a squash merge, with one
 * `git log --no-walk=unsorted --stdin`, so git reads only the listed objects with no ancestor
 * traversal. The `hasBuild` and `isMergePoint` fields are left out; callers annotate them from
 * their own data. Only for diagnostics, so it never fails.
 *
 * @param repository The repository to read.
 * @param commits The commits.
 *
 * @returns One entry per commit git found, or none if `commits` is empty or git fails.
 */
export async function getVisitedCommitDetails(
  repository: Repository,
  commits: readonly Sha[]
): Promise<VisitedCommitDetail[]> {
  if (commits.length === 0) return [];

  // %H = full SHA, %P = space-separated parent SHAs, %s = subject line (first line of message)
  // %x00 = NUL field separator (safe even with special chars in subject)
  // --no-walk=unsorted shows only the listed objects, no ancestor traversal
  // The SHAs are passed via stdin rather than as arguments, since a long ancestor walk can visit
  // enough commits to exceed the OS limit on command line length (E2BIG).
  // This data is only used for diagnostics, so a failure here must never fail the build.
  let result: string;
  try {
    result = await runGit(
      settingsOf(repository),
      ['git', 'log', '--no-walk=unsorted', '--stdin', '--format=%H%x00%P%x00%s%x00'],
      { input: commits.join('\n') }
    );
  } catch (error) {
    settingsOf(repository).log.debug(
      `Failed to retrieve visited commit details, skipping: ${error}`
    );
    // eslint-disable-next-line no-restricted-syntax -- Diagnostics only: the list never changes a build, and a failure here must never fail one.
    return [];
  }
  if (!result.trim()) return [];

  // Output is a sequence of: <sha>\0<parents>\0<subject>\0 per commit
  const fields = result.split(NULL_BYTE);
  const details: VisitedCommitDetail[] = [];
  for (let index = 0; index + 2 < fields.length; index += 3) {
    const commit = fields[index].trim();
    const parents = fields[index + 1].trim();
    const subject = fields[index + 2].trim();
    if (!commit) continue;
    details.push({
      commit,
      parentCommits: parents ? parents.split(' ') : [],
      isProbableSquashMerge: PROBABLE_SQUASH_MERGE_RE.test(subject),
    });
  }
  return details;
}
