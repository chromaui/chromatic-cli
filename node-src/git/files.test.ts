import { execa as execaDefault } from 'execa';
import { readdirSync, readFileSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import TestLogger from '../lib/testLogger';
import {
  BaselineCheckoutFailedError,
  copyFileAt,
  findFilesFromRepositoryRoot,
  GitTimeout,
  isIgnored,
  isTracked,
  listFilesChangedByCommit,
  listTrackedFiles,
  listUnignoredFiles,
  openRepository,
  pathExistsAt,
  readFileAt,
  Reference,
  Sha,
} from '.';
import { createDirectory, createRepository } from './pin/repository';

// So a test can give isIgnored a temporary directory of its own. Setting TMPDIR can't: Node reads
// the real environment, which the pin fixture's copy of `process.env` doesn't change.
vi.mock('os', async (importOriginal) => {
  const os = await importOriginal<typeof import('os')>();
  return { ...os, default: os, tmpdir: vi.fn(os.tmpdir) };
});

// Real execa, which a test may wrap to watch the commands start and finish.
vi.mock('execa', async (importOriginal) => {
  const actual = await importOriginal<typeof import('execa')>();
  return { ...actual, execa: vi.fn(actual.execa) };
});
const execa = vi.mocked(execaDefault);
const { execa: realExeca } = await vi.importActual<{ execa: typeof execaDefault }>('execa');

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

describe('listUnignoredFiles', () => {
  it('lists tracked and untracked files git does not ignore from the root, wherever the CLI runs', async () => {
    const { repository, inPackage } = monorepo();
    repository.write({ '.gitignore': 'dist\n', 'dist/out.js': '1', 'packages/ui/new.js': '1' });

    const listed = await Array.fromAsync(listUnignoredFiles(inPackage, repository.root));

    expect(listed.sort()).toEqual([
      '.gitignore',
      'package.json',
      'packages/ui/new.js',
      'packages/ui/package.json',
      'packages/ui/src/Button.tsx',
      'tailwind.config.js',
    ]);
  });
});

describe('listFilesChangedByCommit', () => {
  it("yields each commit's changed paths, newest first, with no empty entries", async () => {
    const repository = createRepository();
    const first = repository.commit('first', { 'a.js': '1', 'src/b.js': '1' });
    // A commit that changes nothing, as a merge commit lists no files.
    repository.commit('empty');
    repository.commit('third', { 'a.js': '2' });
    // The fixture dates its commits in the past, so the window reaches back to the first.
    const days = Math.ceil((Date.now() - repository.committedAt(first)) / 86_400_000) + 1;

    expect(await Array.fromAsync(listFilesChangedByCommit(open(repository.root), days))).toEqual([
      ['a.js'],
      [],
      ['a.js', 'src/b.js'],
    ]);
  });
});

describe('isTracked', () => {
  it("answers from the file's own folder, wherever the CLI runs", async () => {
    const { repository, inPackage } = monorepo();
    repository.write({ 'packages/ui/src/New.tsx': 'new' });
    const atRoot = open(repository.root);
    const inRoot = (file: string) => path.join(repository.root, file);

    expect(await isTracked(atRoot, inRoot('packages/ui/src/Button.tsx'))).toBe(true);
    expect(await isTracked(inPackage, inRoot('tailwind.config.js'))).toBe(true);
    expect(await isTracked(atRoot, inRoot('packages/ui/src/New.tsx'))).toBe(false);
  });
});

// A repository whose excludes file ignores *.local and whose .gitignore ignores dist.
function ignoringRepository() {
  const repository = createRepository();
  const excludes = path.join(createDirectory(), 'exclude');
  writeFileSync(excludes, '*.local\n');
  repository.git('config', 'core.excludesFile', excludes);
  repository.commit('first', { '.gitignore': 'dist\n', 'src/Button.tsx': 'button' });
  return { repository, inRoot: (file: string) => path.join(repository.root, file) };
}

describe('isIgnored', () => {
  it.each([
    ['dist/out.js', undefined, true],
    ['settings.local', undefined, true],
    ['src/Button.tsx', undefined, false],
    ['debug.log', '*.log', true],
    ['dist/out.js', '*.log', true],
    // The extra pattern's excludes file stands in for the repository's.
    ['settings.local', '*.log', false],
    ['src/Button.tsx', '*.log', false],
  ])('answers %s with extra pattern %s as %s', async (file, extraPattern, expected) => {
    const { repository, inRoot } = ignoringRepository();

    expect(await isIgnored(open(repository.root), inRoot(file), extraPattern)).toBe(expected);
  });

  it('rethrows any git failure but "not ignored", and removes its excludes file either way', async () => {
    const { repository, inRoot } = ignoringRepository();
    const temporary = createDirectory();
    vi.mocked(tmpdir).mockReturnValue(temporary);
    onTestFinished(() => {
      vi.mocked(tmpdir).mockReset();
    });
    const atRoot = open(repository.root);

    expect(await isIgnored(atRoot, inRoot('debug.log'), '*.log')).toBe(true);
    await expect(
      isIgnored(atRoot, path.join(createDirectory(), 'debug.log'), '*.log')
    ).rejects.toThrow('is outside repository');
    expect(readdirSync(temporary)).toEqual([]);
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

// The most git commands running at once while `reads` runs, counted as execa starts and settles them.
async function mostAtOnce(reads: () => Promise<unknown>) {
  let running = 0;
  let most = 0;
  execa.mockImplementation(((file, commandArguments, options) => {
    const subprocess = realExeca(file, commandArguments, options);
    most = Math.max(most, ++running);
    const done = () => {
      running--;
    };
    subprocess.then(done, done);
    return subprocess;
  }) as typeof execa);
  onTestFinished(() => {
    execa.mockImplementation(realExeca);
  });
  await reads();
  return most;
}

describe('readFileAt', () => {
  it('runs at most 2 git show at once for a repository', async () => {
    const { commit, inPackage } = monorepo();
    const reads = () =>
      Promise.all(Array.from({ length: 6 }, () => readFileAt(inPackage, commit, 'package.json')));

    expect(await mostAtOnce(reads)).toBe(2);
  });

  it("gives each repository its own 2 git show, so one build doesn't wait on another", async () => {
    const { repository, commit } = monorepo();
    const repositories = [open(repository.root), open(repository.root)];
    const reads = () =>
      Promise.all(
        repositories.flatMap((each) =>
          Array.from({ length: 3 }, () => readFileAt(each, commit, 'package.json'))
        )
      );

    expect(await mostAtOnce(reads)).toBe(4);
  });
});

const copied = (directory: string, file: string) =>
  readFileSync(path.join(directory, file), 'utf8');

describe('copyFileAt', () => {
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
    ['the revision is missing', () => 'f'.repeat(40), expect.anything()],
    // Refused before any git command runs, so git never reads it as an option.
    [
      'the revision starts with -',
      () => '--output=x',
      expect.objectContaining({ message: "Invalid revision '--output=x'" }),
    ],
  ])('does not report a missing file when %s', async (_, revision, cause) => {
    const { inPackage } = monorepo();

    await expect(
      copyFileAt(inPackage, revision(), 'package.json', createDirectory())
    ).rejects.toMatchObject({ name: 'BaselineCheckoutFailedError', fileMissing: false, cause });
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
