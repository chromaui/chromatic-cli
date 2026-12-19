import { readFileSync, symlinkSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

import TestLogger from '../lib/testLogger';
import { BaselineCheckoutFailedError } from '../lib/turbosnap/v1/errors';
import {
  copyFileAt,
  findFilesFromRepositoryRoot,
  GitTimeout,
  listTrackedFiles,
  openRepository,
  pathExistsAt,
  readFileAt,
  Reference,
  Sha,
} from '.';
import { createDirectory, createRepository } from './pin/repository';

const open = (cwd: string) =>
  openRepository({ log: new TestLogger(), timeout: GitTimeout.default(), cwd });

// A monorepo with a package that the CLI runs from.
function monorepo() {
  const repository = createRepository();
  const commit = repository.commit('first', {
    'package.json': '{"root":true}',
    'packages/ui/package.json': '{"ui":true}',
    'packages/ui/src/Button.tsx': 'button',
    'tailwind.config.js': 'config',
  }) as Sha;
  return { repository, commit, inPackage: open(path.join(repository.root, 'packages/ui')) };
}

describe('listTrackedFiles', () => {
  it('streams the whole index from the root, wherever the CLI runs', async () => {
    const { repository, inPackage } = monorepo();
    repository.write({ 'untracked.js': '1' });

    expect(await Array.fromAsync(listTrackedFiles(inPackage, repository.root))).toEqual([
      'package.json',
      'packages/ui/package.json',
      'packages/ui/src/Button.tsx',
      'tailwind.config.js',
    ]);
  });

  it("narrows the listing to the globs' literal prefixes", async () => {
    const { repository, inPackage } = monorepo();

    expect(
      await Array.fromAsync(listTrackedFiles(inPackage, repository.root, ['packages/ui/src/**']))
    ).toEqual(['packages/ui/src/Button.tsx']);
  });
});

describe('findFilesFromRepositoryRoot', () => {
  it('finds files matching patterns from the root, wherever the CLI runs', async () => {
    const { repository, inPackage } = monorepo();

    expect(
      await findFilesFromRepositoryRoot(
        inPackage,
        repository.root,
        'package.json',
        '**/package.json'
      )
    ).toEqual(['package.json', 'packages/ui/package.json']);
  });
});

describe('readFileAt and pathExistsAt', () => {
  it('read the tree at a revision, not the working tree', async () => {
    const { repository, commit, inPackage } = monorepo();
    repository.commit('second', { 'package.json': '{"root":2}' });

    expect(await readFileAt(inPackage, commit, 'package.json')).toBe('{"root":true}');
    expect(await pathExistsAt(inPackage, commit, 'packages/ui')).toBe(true);
    expect(await pathExistsAt(inPackage, commit, 'packages/new')).toBe(false);
    await expect(pathExistsAt(inPackage, 'f'.repeat(40) as Sha, 'packages/ui')).rejects.toThrow();
    await expect(pathExistsAt(inPackage, '--output=x' as Reference, 'packages/ui')).rejects.toThrow(
      'Invalid revision'
    );
  });
});

const copied = (directory: string, file: string) =>
  readFileSync(path.join(directory, file), 'utf8');

describe('copyFileAt', () => {
  it('writes the file to its repository path under the directory', async () => {
    const { repository, commit, inPackage } = monorepo();
    repository.commit('second', { 'packages/ui/package.json': '{"ui":2}' });
    const directory = createDirectory();

    await copyFileAt(inPackage, commit, 'packages/ui/package.json', directory);

    expect(copied(directory, 'packages/ui/package.json')).toBe('{"ui":true}');
  });

  it('follows committed symlinks to the linked file', async () => {
    const repository = createRepository();
    repository.write({ 'shared/pnpm-lock.yaml': 'lockfile', 'packages/app/package.json': '{}' });
    symlinkSync(
      '../../shared/pnpm-lock.yaml',
      path.join(repository.root, 'packages/app/pnpm-lock.yaml')
    );
    const commit = repository.commit('first') as Sha;
    const directory = createDirectory();

    await copyFileAt(open(repository.root), commit, 'packages/app/pnpm-lock.yaml', directory);

    // The linked file's contents land at the symlink's own path, which is where callers look.
    expect(copied(directory, 'packages/app/pnpm-lock.yaml')).toBe('lockfile');
  });

  it('wraps a symlink cycle in BaselineCheckoutFailedError', async () => {
    const repository = createRepository();
    repository.write({ 'a/.keep': '', 'b/.keep': '' });
    symlinkSync('../b/two', path.join(repository.root, 'a/one'));
    symlinkSync('../a/one', path.join(repository.root, 'b/two'));
    const commit = repository.commit('first') as Sha;

    await expect(
      copyFileAt(open(repository.root), commit, 'a/one', createDirectory())
    ).rejects.toMatchObject({
      name: 'BaselineCheckoutFailedError',
      fileMissing: false,
      cause: { message: `Symbolic link cycle: ${commit}:a/one` },
    });
  });

  it('marks the error when the revision does not have the file', async () => {
    const { commit, inPackage } = monorepo();

    const error = await copyFileAt(
      inPackage,
      commit,
      'packages/new/package.json',
      createDirectory()
    ).catch((error_) => error_);

    expect(error).toBeInstanceOf(BaselineCheckoutFailedError);
    expect(error).toMatchObject({ fileMissing: true });
    // `git show` still ran, so the error is the one it always failed with.
    expect(error.cause.message).toContain("fatal: path 'packages/new/package.json' does not exist");
  });

  it.each([
    ['the revision is missing', () => 'f'.repeat(40)],
    ['the revision starts with -', () => '--output=x'],
  ])('does not report a missing file when %s', async (_, revision) => {
    const { inPackage } = monorepo();

    await expect(
      copyFileAt(inPackage, revision(), 'package.json', createDirectory())
    ).rejects.toMatchObject({ name: 'BaselineCheckoutFailedError', fileMissing: false });
  });

  it('does not report a missing file when a symlink target is missing', async () => {
    const repository = createRepository();
    repository.write({ 'packages/ui/.keep': '' });
    symlinkSync('../gone/package.json', path.join(repository.root, 'packages/ui/package.json'));
    const commit = repository.commit('first') as Sha;

    await expect(
      copyFileAt(open(repository.root), commit, 'packages/ui/package.json', createDirectory())
    ).rejects.toMatchObject({ name: 'BaselineCheckoutFailedError', fileMissing: false });
  });
});
