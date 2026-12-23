/**
 * The projects the failure pins run in, as a user has them: a package.json, files, and optionally a
 * git repository.
 */
import { execFileSync } from 'child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

/**
 * Runs git in a directory as a fixed user, without the machine's hooks or commit signing.
 *
 * @param directory Where to run it.
 * @param args The arguments after `git`.
 *
 * @returns What git printed.
 */
export function git(directory: string, ...args: string[]) {
  const config = ['user.name=Pin', 'user.email=pin@example.com', 'commit.gpgsign=false'];
  const settings = [...config, 'core.hooksPath=/dev/null'].flatMap((setting) => ['-c', setting]);
  return execFileSync('git', [...settings, ...args], {
    cwd: directory,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

/** A project for a pin to run in. */
export interface Project {
  /** Files to write, by name. */
  files?: Record<string, string>;
  /** The package.json scripts. */
  scripts?: Record<string, string>;
  /** The package.json's text in place of one with the scripts, or false for none. */
  packageJson?: string | false;
  /** Makes the project a git repository on `main` with its files in one commit. */
  repository?: true;
}

/**
 * Makes a project directory, as `run()` finds it in the working directory.
 *
 * @param project The project.
 * @param project.files Files to write, by name.
 * @param project.scripts The package.json scripts.
 * @param project.packageJson The package.json's text, or false for none.
 * @param project.repository Whether to make it a git repository with one commit.
 *
 * @returns The directory.
 */
export function makeProject({ files = {}, scripts, packageJson, repository }: Project) {
  const directory = realpathSync(mkdtempSync(path.join(tmpdir(), 'failure-pin-')));
  const json = { name: 'my-app', scripts: scripts ?? { 'build-storybook': 'sb build' } };
  if (packageJson !== false) {
    writeFileSync(path.join(directory, 'package.json'), packageJson ?? JSON.stringify(json));
  }
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(directory, name)), { recursive: true });
    writeFileSync(path.join(directory, name), text);
  }
  if (repository) {
    git(directory, 'init', '--initial-branch=main');
    git(directory, 'add', '.');
    git(directory, 'commit', '--message', 'Initial commit');
  }
  return directory;
}
