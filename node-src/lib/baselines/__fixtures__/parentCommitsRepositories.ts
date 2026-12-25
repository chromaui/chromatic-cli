/**
 * The git repositories and mock index `getParentCommits.*.test.ts` files share. Importing it
 * registers the hook that generates each repository described in ../mocks/ once, before the file's tests.
 */
import { exec, execFileSync } from 'child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import process from 'process';
import tmp from 'tmp-promise';
import { promisify } from 'util';
import { beforeAll, expect, onTestFinished, vi } from 'vitest';

import { GitTimeout, openRepository } from '../../../git';
import generateGitRepository from '../generateGitRepository';
import doubleLoopDescription from '../mocks/doubleLoop';
import longLineDescription from '../mocks/longLine';
import longLoopDescription from '../mocks/longLoop';
import createMockIndex from '../mocks/mockIndex';
import simpleLoopDescription from '../mocks/simpleLoop';
import threeParentsDescription from '../mocks/threeParents';
import twoRootsDescription from '../mocks/twoRoots';

const descriptions = {
  simpleLoop: simpleLoopDescription,
  longLine: longLineDescription,
  longLoop: longLoopDescription,
  doubleLoop: doubleLoopDescription,
  threeParents: threeParentsDescription,
  twoRoots: twoRootsDescription,
};

const execPromise = promisify(exec);
export function makeRunGit(directory) {
  return async function runGit(command) {
    return execPromise(command, { cwd: directory });
  };
}

export function createClient({
  repository,
  builds,
  prs,
}: {
  repository: Pick<Repository, 'commitMap'>;
  builds: [string, string][];
  prs?: [string, string][];
}) {
  const mockIndex = createMockIndex(repository, builds, prs);
  return {
    runQuery(query, variables) {
      const queryName = query.match(/query ([A-Za-z]+)/)[1];
      return mockIndex(queryName, variables);
    },
  };
}

export function expectCommitsToEqualNames(hashes, names, { commitMap }) {
  return expect(hashes).toEqual(names.map((name) => commitMap[name]?.hash || name));
}

export function withGit(git: unknown, extra: Record<string, unknown> = {}) {
  return { git: git as any, ...extra };
}

export async function checkoutCommit(name, branch, { dirname, runGit, commitMap }) {
  process.chdir(dirname);
  await runGit(`git checkout ${branch === 'HEAD' ? '' : `-B ${branch}`} ${commitMap[name].hash}`);

  return commitMap[name].hash;
}

/**
 * Put a `git` first on PATH for the rest of the test. It runs the real git, records each call's
 * arguments, and prints `revListPrefix` before every `rev-list`'s output, as a git that warns on
 * stdout would.
 *
 * @param settings What the wrapper changes.
 * @param settings.revListPrefix Text printed before each `git rev-list`'s own output.
 *
 * @returns The arguments of every git call so far, one array per call.
 */
export function wrapGit({ revListPrefix = '' } = {}) {
  const realGit = execFileSync('sh', ['-c', 'command -v git'], {
    encoding: 'utf8',
    timeout: 10_000,
  }).trim();
  const bin = mkdtempSync(path.join(os.tmpdir(), 'chromatic-git-'));
  const calls = path.join(bin, 'calls.jsonl');
  writeFileSync(calls, '');
  writeFileSync(
    path.join(bin, 'git.cjs'),
    `const { spawnSync } = require('child_process');
const fs = require('fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + '\\n');
const git = spawnSync(${JSON.stringify(realGit)}, args, {
  stdio: ['inherit', 'pipe', 'inherit'],
  timeout: 10000,
});
if (args[0] === 'rev-list') process.stdout.write(${JSON.stringify(revListPrefix)});
process.stdout.write(git.stdout);
process.exitCode = git.status ?? 1;
`
  );
  writeFileSync(
    path.join(bin, 'git'),
    `#!/bin/sh\nexec '${process.execPath}' '${path.join(bin, 'git.cjs')}' "$@"\n`
  );
  chmodSync(path.join(bin, 'git'), 0o755);
  const originalPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${originalPath}`;
  onTestFinished(() => {
    process.env.PATH = originalPath;
    rmSync(bin, { recursive: true, force: true });
  });
  return (): string[][] =>
    readFileSync(calls, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
}

export const log = { debug: vi.fn() };
export const options = {};
// Each test changes into its repository's directory, so git runs there.
export const checkout = openRepository({ log: log as any, timeout: GitTimeout.default() });

// TypeScript has had a built-in `Awaited` since 4.5; this local copy shadows it.
type Awaited<T> = T extends Promise<infer U> ? U : T;

export interface Repository {
  dirname: string;
  runGit: ReturnType<typeof makeRunGit>;
  commitMap: Awaited<ReturnType<typeof generateGitRepository>>;
}

export const repositories: Record<string, Repository> = {};
beforeAll(async () => {
  await Promise.all(
    Object.keys(descriptions).map(async (key) => {
      const { path: dirname } = await tmp.dir({ unsafeCleanup: true, prefix: `chromatictest-` });
      const runGit = makeRunGit(dirname);
      const commitMap = await generateGitRepository(runGit, descriptions[key]);
      repositories[key] = { dirname, runGit, commitMap };
    })
  );
});
