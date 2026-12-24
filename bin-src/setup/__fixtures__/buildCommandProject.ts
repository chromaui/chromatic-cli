/**
 * The temporary project the build command check's test files run doctor in, and the helpers that
 * set it up and read its checks. Importing this module registers the hooks that create the folder
 * before each test and remove it after.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, vi } from 'vitest';

import { collectChecks } from '../../doctor';

/** The project's root folder, new for each test. */
export let root: string;
const previous = process.cwd();

/** Installs a package as a build resolves it, from the Storybook config directory. */
export function install(name: string, version: string, folder = root) {
  const directory = path.join(folder, 'node_modules', name);
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ name, version }));
}

/** A git repository with a Storybook, this Chromatic config and these package scripts. */
export function project(
  config: Record<string, unknown>,
  scripts: Record<string, string> = {},
  storybook: [string, string] | null = ['storybook', '9.1.0']
) {
  if (storybook) install(...storybook);
  mkdirSync(path.join(root, '.storybook'));
  writeFileSync(path.join(root, '.storybook', 'main.ts'), 'export default {}\n');
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({ name: 'ui', devDependencies: { chromatic: '^18.0.0' }, scripts })
  );
  writeFileSync(path.join(root, 'chromatic.config.json'), JSON.stringify(config, undefined, 2));
  execFileSync('git', ['init', '-q'], { cwd: root });
}

/** The finding about the build command, if any; a command that takes the argument passes. */
export async function buildCommandCheck(argv: string[] = []) {
  const checks = await collectChecks(root, ['--skip-update-check', ...argv]);
  return checks.find((check) => check.title.includes('build command') && check.status !== 'pass');
}

/** Rewrites the Chromatic config and the package scripts. */
export function write(config: Record<string, unknown>, scripts: Record<string, string>) {
  writeFileSync(path.join(root, 'chromatic.config.json'), JSON.stringify(config));
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'ui', scripts }));
}

/** The titles of every check doctor reports for the project. */
export async function titles() {
  const checks = await collectChecks(root, ['--skip-update-check']);
  return checks.map((check) => check.title);
}

/** Commits everything in the project. */
export function commit() {
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=x', 'commit', '-qm', 'init'], {
    cwd: root,
  });
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'build-command-'));
  vi.stubEnv('CI', '1');
  vi.stubEnv('CHROMATIC_INDEX_URL', 'http://127.0.0.1:9');
});

afterEach(() => {
  process.chdir(previous);
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});
