/**
 * The temporary repository init's test files run init in, and the helpers that write and read its
 * files. Importing this module registers the hooks that create the repository, with a root
 * package.json and packages/app, before each test and remove it after.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, vi } from 'vitest';

/** The repository's root folder, new for each test. */
export let root: string;
let outsideFolder: string | undefined;
const previous = process.cwd();

/** A folder outside the repository, owned by this test. */
export function outside() {
  outsideFolder ??= mkdtempSync(path.join(tmpdir(), 'init-test-outside-'));
  return outsideFolder;
}

/** Writes a file in the repository. */
export function write(file: string, content: string) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), content);
}

/** Makes the folder a git repository and commits everything in it. */
export function commit() {
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=x', 'commit', '-qm', 'init'], {
    cwd: root,
  });
}

/** What git status reports as changed, including every untracked file. */
export const changedFiles = () =>
  execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], {
    cwd: root,
    encoding: 'utf8',
  });

/** The Chromatic config init wrote for packages/app. */
export const config = () =>
  JSON.parse(readFileSync(path.join(root, 'packages/app/chromatic.config.json'), 'utf8'));

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'init-test-'));
  write('package.json', JSON.stringify({ name: 'root', private: true }));
  write('packages/app/package.json', JSON.stringify({ name: 'app' }));
  vi.stubEnv('CI', '1');
  vi.stubEnv('CHROMATIC_PROJECT_TOKEN', 'chpt_test');
});

afterEach(() => {
  process.chdir(previous);
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
  if (outsideFolder) rmSync(outsideFolder, { recursive: true, force: true });
  outsideFolder = undefined;
});
