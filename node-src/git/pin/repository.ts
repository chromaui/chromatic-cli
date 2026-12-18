/**
 * Real temporary repositories for the tests that pin how the CLI's git code behaves today, so a
 * rewrite of that code can show it changes nothing.
 */
import { execFileSync } from 'child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach } from 'vitest';

const identity = [
  '-c',
  'user.name=Pin Tester',
  '-c',
  'user.email=pin@example.com',
  '-c',
  'commit.gpgsign=false',
];

export interface TestRepository {
  root: string;
  /** Runs git in the repository and returns its trimmed stdout. */
  git: (...args: string[]) => string;
  /** The commit's committer date in milliseconds, as the index stores it. */
  committedAt: (commit: string) => number;
  /** Writes the files, commits everything with the message, and returns the new commit's SHA. */
  commit: (message: string, files?: Record<string, string>) => string;
  write: (files: Record<string, string>) => void;
}

// Fixture git calls get their own limit, apart from the `gitTimeout` the tests pass to the CLI.
const timeout = 10_000;

let clock = Date.UTC(2026, 0, 1) / 1000;
let directories: string[] = [];
let originalDirectory: string;
let originalEnvironment: NodeJS.ProcessEnv;

beforeEach(() => {
  originalDirectory = process.cwd();
  originalEnvironment = process.env;
  // Fixed dates give the same commit SHAs on every run and every git version.
  clock = Date.UTC(2026, 0, 1) / 1000;
  const home = createDirectory();
  // Only what finding git needs. The CLI reads the branch and commit from CI variables, such as
  // GitHub Actions', so they would change what the tests record when CI runs them.
  process.env = {
    ...Object.fromEntries(
      ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'TMPDIR', 'TMP', 'TEMP', 'GIT_EXEC_PATH']
        .filter((name) => originalEnvironment[name] !== undefined)
        .map((name) => [name, originalEnvironment[name]])
    ),
    // Keep the developer's and the machine's git config, such as their email, out of what the CLI
    // reads. `GIT_CONFIG_GLOBAL` needs git 2.32, so point HOME at an empty folder instead.
    HOME: home,
    XDG_CONFIG_HOME: home,
    GIT_CONFIG_NOSYSTEM: '1',
    // Nothing outside a test's folders counts as a repository, such as a checkout `/tmp` sits in.
    GIT_CEILING_DIRECTORIES: os.tmpdir(),
  };
});

afterEach(() => {
  process.chdir(originalDirectory);
  process.env = originalEnvironment;
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
  directories = [];
});

/**
 * Create an empty directory that is removed after the test. Its path is resolved through symlinks,
 * as git prints it, such as `/private/var` on macOS.
 *
 * @returns The directory's path.
 */
export function createDirectory() {
  const directory = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'chromatic-pin-')));
  directories.push(directory);
  return directory;
}

/**
 * Open a repository in `root`, or `git init` a new one on branch `main`.
 *
 * @param root An existing repository to use, such as a clone.
 *
 * @returns Helpers to change the repository.
 */
export function createRepository(root?: string): TestRepository {
  const directory = root ?? createDirectory();
  const git = (...args: string[]) => {
    clock += 60;
    const date = `${clock} +0000`;
    return execFileSync('git', [...identity, ...args], {
      cwd: directory,
      encoding: 'utf8',
      env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout,
    }).trim();
  };
  const write = (files: Record<string, string>) => {
    for (const [file, contents] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(directory, file)), { recursive: true });
      writeFileSync(path.join(directory, file), contents);
    }
  };
  if (!root) {
    git('init', '-q');
    // `init.defaultBranch` needs git 2.28.
    git('symbolic-ref', 'HEAD', 'refs/heads/main');
  }
  // The CLI reads the email from the repository's config, as CI usually sets it.
  git('config', 'user.email', 'pin@example.com');
  return {
    root: directory,
    git,
    write,
    committedAt: (commit) => Number(git('log', '-1', '--format=%ct', commit)) * 1000,
    commit: (message, files = {}) => {
      write(files);
      git('add', '-A');
      git('commit', '-q', '--allow-empty', '-m', message);
      return git('rev-parse', 'HEAD');
    },
  };
}

/**
 * Clone a repository into a new folder, as CI checks out a project.
 *
 * @param origin The repository to clone.
 * @param args Options for `git clone`, such as `--depth=1`.
 *
 * @returns The clone.
 */
export function cloneRepository(origin: TestRepository, ...args: string[]) {
  const directory = createDirectory();
  origin.git('clone', '-q', ...args, `file://${origin.root}`, directory);
  return createRepository(directory);
}

/**
 * Replace temporary paths and the given commits by stable names, so values read the same on every
 * run.
 *
 * @param value The value to normalize.
 * @param names Strings to replace, such as `{ [repository.root]: '<repo>', [sha]: '<main>' }`.
 *
 * @returns The value with every occurrence replaced, through strings, arrays, and objects.
 */
export function normalize<T>(value: T, names: Record<string, string>): T {
  let text = JSON.stringify(value);
  for (const [from, to] of Object.entries(names)) {
    text = text.split(from).join(to);
    if (/^[\da-f]{40}$/.test(from)) text = text.split(from.slice(0, 7)).join(`${to}:short`);
  }
  return JSON.parse(text);
}

interface FakeBuild {
  number: number;
  commit: string;
  branch: string;
  committedAt: number;
  uncommittedHash?: string;
  isLocalBuild?: boolean;
  status?: string;
}

/**
 * A stand-in for the index that answers the queries the gitInfo task runs, from a list of builds.
 *
 * @param builds The project's builds, oldest first.
 *
 * @returns A client with the `runQuery` the task calls, and the names of the queries it ran.
 */
export function fakeIndex(builds: FakeBuild[]) {
  const all = builds.map((build) => ({
    id: `build-${build.number}`,
    uncommittedHash: '',
    isLocalBuild: false,
    status: 'PASSED',
    changeCount: 0,
    ...build,
  }));
  const queries: string[] = [];
  const answers: Partial<Record<string, (variables: any) => unknown>> = {
    FirstCommittedAtQuery: ({ branch }) => ({
      app: {
        firstBuild: all[0] && { committedAt: all[0].committedAt },
        lastBuild: all.findLast((build) => build.branch === branch),
      },
    }),
    HasBuildsWithCommitsQuery: ({ commits }) => ({
      app: { hasBuildsWithCommits: commits.filter((c) => all.some((b) => b.commit === c)) },
    }),
    MergeCommitsQuery: () => ({ app: { mergedPullRequests: [] } }),
    BaselineCommitsQuery: ({ parentCommits }) => ({
      app: { baselineBuilds: all.filter((build) => parentCommits.includes(build.commit)) },
    }),
    LastBuildQuery: ({ commit, branch }) => ({
      app: {
        isOnboarding: false,
        lastBuild: all.findLast((build) => build.commit === commit && build.branch === branch),
      },
    }),
  };
  return {
    queries,
    client: {
      runQuery: async (query: string, variables: unknown) => {
        const name = /(?:query|mutation) (\w+)/.exec(query)?.[1] ?? query;
        queries.push(name);
        const answer = answers[name];
        if (!answer) throw new Error(`fakeIndex has no answer for ${name}`);
        return answer(variables);
      },
    } as any,
  };
}
