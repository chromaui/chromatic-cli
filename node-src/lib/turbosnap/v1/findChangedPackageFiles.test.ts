import { beforeEach, describe, expect, it, vi } from 'vitest';

import { GitTimeout, openRepository } from '../../../git';
import * as runner from '../../../git/runner';
import TestLogger from '../../testLogger';
import { findChangedPackageFiles } from './findChangedPackageFiles';

// Below readFileAt, so the tests see each `git show` its concurrency limit lets through.
vi.mock('../../../git/runner');

const log = new TestLogger();
const ctx = { repository: openRepository({ log, timeout: GitTimeout.default() }) };
const runGit = vi.mocked(runner.runGit);

const mockFileContents = (packagesCommitsByFile) => {
  runGit.mockImplementation(async (_, input) => {
    const regexResults = /show\s([^:]*):(.*)/g.exec(input.join(' '));
    if (!regexResults) return '';

    const commit = regexResults[1];
    const fileName = regexResults[2];

    const packageObject = packagesCommitsByFile[fileName][commit];

    return JSON.stringify(packageObject);
  });
};

beforeEach(() => {
  runGit.mockReset();
});

describe('findChangedPackageFiles', () => {
  it('returns empty array when there are no changed package files', async () => {
    expect(await findChangedPackageFiles(ctx, [])).toStrictEqual([]);
  });

  it('returns empty array when there are package files with no changed dependencies', async () => {
    mockFileContents({
      'package.json': { A: { dependencies: { a: '1' } }, HEAD: { dependencies: { a: '1' } } },
    });

    expect(
      await findChangedPackageFiles(ctx, [{ commit: 'A', changedFiles: ['package.json'] }])
    ).toStrictEqual([]);
  });

  it('returns array with single item when there is one dependency-changed package file', async () => {
    mockFileContents({
      'package.json': { A: { dependencies: { a: '1' } }, HEAD: { dependencies: { a: '2' } } },
    });

    expect(
      await findChangedPackageFiles(ctx, [{ commit: 'A', changedFiles: ['package.json'] }])
    ).toStrictEqual(['package.json']);
  });

  it('returns array with multilple items when there are multiple dependency-changed package files', async () => {
    mockFileContents({
      'package.json': { A: { dependencies: { a: '1' } }, HEAD: { dependencies: { a: '2' } } },
      'src/another/package.json': {
        A: { dependencies: { b: '3' } },
        HEAD: { dependencies: { b: '4' } },
      },
    });

    expect(
      await findChangedPackageFiles(ctx, [
        { commit: 'A', changedFiles: ['package.json', 'src/another/package.json'] },
      ])
    ).toStrictEqual(['package.json', 'src/another/package.json']);
  });

  it('returns array with single item when there are multiple package files but only one has dependency changes', async () => {
    mockFileContents({
      // same deps
      'package.json': { A: { dependencies: { a: '1' } }, HEAD: { dependencies: { a: '1' } } },
      // different deps
      'src/another/package.json': {
        A: { dependencies: { b: '3' } },
        HEAD: { dependencies: { b: '4' } },
      },
    });

    expect(
      await findChangedPackageFiles(ctx, [
        { commit: 'A', changedFiles: ['package.json', 'src/another/package.json'] },
      ])
    ).toStrictEqual(['src/another/package.json']);
  });

  it('returns item when last baseline commit has the package dependency change', async () => {
    mockFileContents({
      'package.json': {
        A: { dependencies: { a: '2' } },
        B: { dependencies: { a: '1' } },
        HEAD: { dependencies: { a: '2' } },
      },
    });

    expect(
      await findChangedPackageFiles(ctx, [
        { commit: 'A', changedFiles: [] },
        { commit: 'B', changedFiles: ['package.json'] },
      ])
    ).toStrictEqual(['package.json']);
  });

  it('returns item when first baseline commit has the package dependency change', async () => {
    mockFileContents({
      'package.json': {
        A: { dependencies: { a: '1' } },
        B: { dependencies: { a: '2' } },
        HEAD: { dependencies: { a: '2' } },
      },
    });

    expect(
      await findChangedPackageFiles(ctx, [
        { commit: 'A', changedFiles: ['package.json'] },
        { commit: 'B', changedFiles: [] },
      ])
    ).toStrictEqual(['package.json']);
  });

  it('dedupes when both commits have the same file as package dependency change', async () => {
    mockFileContents({
      'package.json': {
        A: { dependencies: { a: '1' } },
        B: { dependencies: { a: '1' } },
        HEAD: { dependencies: { a: '2' } },
      },
    });

    expect(
      await findChangedPackageFiles(ctx, [
        { commit: 'A', changedFiles: ['package.json'] },
        { commit: 'B', changedFiles: ['package.json'] },
      ])
    ).toStrictEqual(['package.json']);
  });

  it('runs at most 2 git show at once and reads each HEAD file once', async () => {
    const files = ['package.json', 'a/package.json', 'b/package.json'];
    const commits = ['A', 'B', 'C', 'D'];
    let running = 0;
    let maxRunning = 0;
    const reads: string[] = [];
    runGit.mockImplementation(async (_, input) => {
      const key = input[2];
      reads.push(key);
      running++;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running--;
      const [commit, fileName] = key.split(':');
      const dependencyRange = commit === 'HEAD' || fileName === 'b/package.json' ? '2' : '1';
      // `version` differs on every commit, so only the dependency range decides the result.
      return JSON.stringify({ version: commit, dependencies: { x: dependencyRange } });
    });

    expect(
      await findChangedPackageFiles(
        ctx,
        commits.map((commit) => ({ commit, changedFiles: files }))
      )
    ).toStrictEqual(['package.json', 'a/package.json']);
    expect(maxRunning).toBe(2);
    expect(reads.filter((key) => key.startsWith('HEAD:')).sort()).toStrictEqual(
      files.map((file) => `HEAD:${file}`).sort()
    );
    expect(reads).toHaveLength(commits.length * files.length + files.length);
  });

  it("gives each repository its own 2 git show, so one build doesn't wait on another", async () => {
    let running = 0;
    let maxRunning = 0;
    runGit.mockImplementation(async () => {
      running++;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running--;
      return '{}';
    });
    const changes = ['A', 'B', 'C'].map((commit) => ({ commit, changedFiles: ['package.json'] }));
    await Promise.all(
      ['first', 'second'].map(() =>
        findChangedPackageFiles(
          { repository: openRepository({ log, timeout: GitTimeout.default() }) },
          changes
        )
      )
    );
    expect(maxRunning).toBe(4);
  });

  it('considers the file changed if it fails to parse', async () => {
    mockFileContents({
      'package.json': {
        A: null,
        HEAD: { dependencies: { a: '2' } },
      },
    });

    expect(
      await findChangedPackageFiles(ctx, [{ commit: 'A', changedFiles: ['package.json'] }])
    ).toStrictEqual(['package.json']);
  });
});

const arePackageDependenciesEqual = async (
  base: Record<string, unknown>,
  head: Record<string, unknown>
) => {
  mockFileContents({ 'package.json': { A: base, HEAD: head } });
  const changed = await findChangedPackageFiles(ctx, [
    { commit: 'A', changedFiles: ['package.json'] },
  ]);
  return changed.length === 0;
};

describe('comparing package.json dependencies', () => {
  it('returns true if dependencies objects have same number of keys', async () => {
    expect(
      await arePackageDependenciesEqual(
        { dependencies: { a: '1', b: '2' } },
        { dependencies: { a: '1', b: '2' } }
      )
    ).toBe(true);
  });

  it("returns false if dependencies objects don't have same number of keys", async () => {
    expect(
      await arePackageDependenciesEqual(
        { dependencies: { a: '1', b: '2' } },
        { dependencies: { a: '1' } }
      )
    ).toBe(false);
  });

  it('returns false if dependencies have same number of keys but keys not the same keys', async () => {
    expect(
      await arePackageDependenciesEqual(
        { dependencies: { a: '1', b: '2' } },
        { dependencies: { a: '1', c: '3' } }
      )
    ).toBe(false);
  });

  it('returns false if values of dependencies entries are not the same', async () => {
    expect(
      await arePackageDependenciesEqual(
        { dependencies: { a: '1', b: '2' } },
        { dependencies: { a: '1', b: '1.1' } }
      )
    ).toBe(false);
  });

  it('returns true if dependencies objects have same number of keys, same keys, and same values', async () => {
    expect(
      await arePackageDependenciesEqual(
        { dependencies: { a: '1', b: '2', c: '3' } },
        { dependencies: { a: '1', b: '2', c: '3' } }
      )
    ).toBe(true);
  });

  it('returns true for dependencies objects with same keys and values, even if properties are in different order', async () => {
    expect(
      await arePackageDependenciesEqual(
        { dependencies: { a: '1', b: '2', c: '3' } },
        { dependencies: { c: '3', a: '1', b: '2' } }
      )
    ).toBe(true);
  });

  it('returns false if devDependencies are different', async () => {
    expect(
      await arePackageDependenciesEqual(
        { devDependencies: { a: '1', b: '2' } },
        { devDependencies: { a: '1', b: '2.2' } }
      )
    ).toBe(false);
  });

  it('returns false if peerDependencies are different', async () => {
    expect(
      await arePackageDependenciesEqual(
        { peerDependencies: { a: '1', b: '2' } },
        { peerDependencies: { a: '1', b: '2.2' } }
      )
    ).toBe(false);
  });

  it('returns false if overrides are different', async () => {
    expect(
      await arePackageDependenciesEqual(
        { overrides: { a: '1', b: '2' } },
        { overrides: { a: '1', b: '2.2' } }
      )
    ).toBe(false);
  });

  it('returns true if nested overrides are same', async () => {
    expect(
      await arePackageDependenciesEqual(
        { overrides: { a: '1', b: { c: '1' } } },
        { overrides: { a: '1', b: { c: '1' } } }
      )
    ).toBe(true);
  });

  it('returns false if nested overrides values have different values', async () => {
    expect(
      await arePackageDependenciesEqual(
        { overrides: { a: '1', b: { c: '1' } } },
        { overrides: { a: '1', b: { c: '2' } } }
      )
    ).toBe(false);
  });

  it('returns false if nested overrides are not same type', async () => {
    expect(
      await arePackageDependenciesEqual(
        { overrides: { a: '1', b: { c: '1' } } },
        { overrides: { a: '1', b: '2' } }
      )
    ).toBe(false);
  });

  it('returns false if optionalDependencies are different', async () => {
    expect(
      await arePackageDependenciesEqual(
        { optionalDependencies: { a: '1', b: '1' } },
        { optionalDependencies: { a: '1', b: '2' } }
      )
    ).toBe(false);
  });

  it('returns false if resolutions are different', async () => {
    expect(
      await arePackageDependenciesEqual(
        { resolutions: { a: '1', b: '1' } },
        { resolutions: { a: '1', b: '2' } }
      )
    ).toBe(false);
  });

  it('returns false if peerDependenciesMeta are different', async () => {
    expect(
      await arePackageDependenciesEqual(
        { peerDependenciesMeta: { a: { optional: true } } },
        { peerDependenciesMeta: { a: { optional: false } } }
      )
    ).toBe(false);
  });

  it('returns false if dependenciesMeta are different', async () => {
    expect(
      await arePackageDependenciesEqual(
        { dependenciesMeta: { a: { optional: true } } },
        { dependenciesMeta: { a: { optional: false } } }
      )
    ).toBe(false);
  });

  it('returns false if pnpm-specific fields are different', async () => {
    expect(
      await arePackageDependenciesEqual(
        { pnpm: { overrides: { foo: '1' } } },
        { pnpm: { overrides: { foo: '2' } } }
      )
    ).toBe(false);
  });

  it("returns true if differing object fields aren't dependency-related", async () => {
    expect(
      await arePackageDependenciesEqual(
        {
          scripts: {
            test: 'yarn jest --watch',
          },
          dependencies: { a: '1' },
        },
        {
          scripts: {
            test: 'yarn jest --watch',
            build: 'yarn esbuild',
          },
          dependencies: { a: '1' },
        }
      )
    ).toBe(true);
  });

  it("returns true if differing non-object fields aren't dependency-related", async () => {
    expect(
      await arePackageDependenciesEqual(
        {
          version: '1.0',
          dependencies: { a: '1' },
        },
        {
          name: '1.1',
          dependencies: { a: '1' },
        }
      )
    ).toBe(true);
  });

  it('returns false if multiple dependency fields differ', async () => {
    expect(
      await arePackageDependenciesEqual(
        {
          dependencies: { a: '1' },
          devDependencies: { c: '3' },
        },
        {
          dependencies: { a: '1', b: '2' },
          devDependencies: { c: '3', d: '4' },
        }
      )
    ).toBe(false);
  });

  it('returns true if all dependency fields are the same', async () => {
    expect(
      await arePackageDependenciesEqual(
        {
          dependencies: { a: '1', b: '2', c: '3' },
          devDependencies: { d: '4', e: '5', f: '6' },
          peerDependencies: { g: '7', h: '8', i: '9' },
          overrides: { a: '1', b: { c: '1' } },
          optionalDependencies: { a: '1', b: '1' },
          resolutions: { a: '1', b: '2' },
          peerDependenciesMeta: { a: { optional: true } },
          dependenciesMeta: { a: { optional: true } },
          pnpm: {
            overrides: { foo: '1' },
            packageExtensions: {
              c: {
                peerDependencies: {
                  d: '*',
                },
              },
            },
            allowedDeprecatedVersions: {
              g: '1',
            },
          },
        },
        {
          dependencies: { a: '1', b: '2', c: '3' },
          devDependencies: { d: '4', e: '5', f: '6' },
          peerDependencies: { g: '7', h: '8', i: '9' },
          overrides: { a: '1', b: { c: '1' } },
          optionalDependencies: { a: '1', b: '1' },
          resolutions: { a: '1', b: '2' },
          peerDependenciesMeta: { a: { optional: true } },
          dependenciesMeta: { a: { optional: true } },
          pnpm: {
            overrides: { foo: '1' },
            packageExtensions: {
              c: {
                peerDependencies: {
                  d: '*',
                },
              },
            },
            allowedDeprecatedVersions: {
              g: '1',
            },
          },
        }
      )
    ).toBe(true);
  });

  it('returns false if dependency moves from one dependency object to the other', async () => {
    expect(
      await arePackageDependenciesEqual(
        // Each field keeps one key, but `a` and `b` swap fields.
        { dependencies: { a: '1' }, devDependencies: { b: '2' } },
        { dependencies: { b: '2' }, devDependencies: { a: '1' } }
      )
    ).toBe(false);
  });

  it('returns true if non-dependency fields are added or removed', async () => {
    expect(
      await arePackageDependenciesEqual(
        {
          name: 'foo',
          scripts: { test: 'yarn jest --watch' },
          dependencies: { a: '1' },
        },
        {
          name: 'foo',
          license: 'MIT',
          dependencies: { a: '1' },
        }
      )
    ).toBe(true);
  });

  it('returns false if dependency objects are added', async () => {
    expect(await arePackageDependenciesEqual({}, { dependencies: { a: '1' } })).toBe(false);
  });

  it('returns false if dependency objects are removed', async () => {
    expect(await arePackageDependenciesEqual({ dependencies: { a: '1' } }, {})).toBe(false);
  });

  it('returns true if dependencies are null', async () => {
    expect(await arePackageDependenciesEqual({ dependencies: null }, { dependencies: null })).toBe(
      true
    );
  });
});
