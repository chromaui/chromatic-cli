import { describe, expect, it, vi } from 'vitest';

import {
  copyFileAt,
  copyFileSync,
  getContext,
  getRepositoryRoot,
  inspect,
  mockChangedPackagesGraph,
  mockInspect,
  mockTrackedFiles,
  noStats,
  pnpmLockfileParser,
  pnpmWorkspaceProject,
  tmpdir,
} from './__fixtures__/dependencyMocks';
import { LockFileMissingError, LockFileUnresolvedError } from './errors';
import { findChangedDependencies } from './findChangedDependencies';

vi.mock('snyk-nodejs-lockfile-parser');
vi.mock('snyk-nodejs-plugin');
vi.mock('@snyk/dep-graph');
vi.mock('../../../git', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../git')>()),
  copyFileAt: vi.fn(),
  findFilesFromRepositoryRoot: vi.fn(),
  getRepositoryRoot: vi.fn(),
  pathExistsAt: vi.fn(),
}));
vi.mock('fs');
vi.mock('../../pathKind');

describe('findChangedDependencies', () => {
  it('looks for manifest and lock files in subpackages', async () => {
    mockTrackedFiles(['package.json', 'yarn.lock', 'subdir/package.json', 'subdir/yarn.lock']);

    mockInspect(
      // HEAD /
      ['react@18.2.0'],
      // HEAD /subdir/
      ['lodash@4.17.21'],
      // Baseline A /
      ['react@18.3.0'],
      // Baseline A /subdir/
      ['lodash@4.18.0']
    );

    mockChangedPackagesGraph(['react@18.3.0', 'lodash@4.18.0']);

    const context = getContext({
      git: {
        packageMetadataChanges: [
          { changedFiles: ['package.json', 'subdir/package.json'], commit: 'A' },
        ],
      },
    });

    await expect(findChangedDependencies(context, noStats)).resolves.toEqual(
      expect.arrayContaining(['react', 'lodash'])
    );

    // HEAD and baseline, for both the root and the subpackage.
    expect(inspect).toHaveBeenCalledTimes(4);
    for (const file of ['package.json', 'yarn.lock', 'subdir/package.json', 'subdir/yarn.lock']) {
      expect(copyFileAt).toHaveBeenCalledWith(expect.anything(), 'A', file, tmpdir);
    }
  });

  it('uses root lockfile when subpackage lockfile is missing', async () => {
    mockTrackedFiles(['package.json', 'yarn.lock', 'subdir/package.json']);

    mockInspect(
      // HEAD /
      [],
      // HEAD /subdir/
      [],
      // A /
      [],
      // A /subdir/
      []
    );
    mockChangedPackagesGraph([]);

    const context = getContext({
      git: {
        packageMetadataChanges: [{ changedFiles: ['yarn.lock'], commit: 'A' }],
      },
    });

    await expect(findChangedDependencies(context, noStats)).resolves.toEqual([]);

    expect(inspect).toHaveBeenCalledWith(
      tmpdir,
      expect.stringContaining('/yarn.lock'), // root lockfile
      { dev: true, strictOutOfSync: false }
    );
  });

  it('ignores lockfile changes if metadata file is untraced', async () => {
    mockTrackedFiles(['package.json', 'yarn.lock', 'subdir/package.json']);

    const context = getContext({
      git: {
        // The metadata changes are filtered by untraced, but lockfile changes could still get in here
        packageMetadataChanges: [{ changedFiles: ['yarn.lock'], commit: 'A' }],
      },
      options: {
        untraced: ['package.json', 'subdir/package.json'],
      },
    });

    await expect(findChangedDependencies(context, noStats)).resolves.toEqual([]);

    expect(copyFileAt).not.toHaveBeenCalled();
    expect(inspect).not.toHaveBeenCalled();
  });

  it('pairs each manifest with the lockfile in its own directory', async () => {
    mockTrackedFiles([
      'package.json',
      'yarn.lock',
      // Sorts before the root manifest in index order, without a lockfile of its own.
      '.storybook/package.json',
      // A lockfile in a deeper directory doesn't belong to this manifest.
      'packages/a/package.json',
      'packages/a/sub/yarn.lock',
      // A directory whose name starts with another's must not borrow its lockfile.
      'packages/ab/package.json',
      'packages/ab/yarn.lock',
      // With several lockfiles in one directory, the first in index order wins.
      'packages/c/package.json',
      'packages/c/yarn.lock',
      'packages/c/package-lock.json',
      // A nested workspace root's lockfile wins over the root one for the packages below it.
      'packages/d/yarn.lock',
      'packages/d/packages/e/package.json',
    ]);
    inspect.mockResolvedValue({ scannedProjects: [{ depGraph: { getDepPkgs: () => [] } }] } as any);
    mockChangedPackagesGraph([]);

    // Each manifest changed in its own baseline commit, so the files checked out for a commit are
    // that manifest and the lockfile it was paired with.
    const context = getContext({
      git: {
        packageMetadataChanges: [
          { changedFiles: ['package.json'], commit: 'root' },
          { changedFiles: ['.storybook/package.json'], commit: 'storybook' },
          { changedFiles: ['packages/a/package.json'], commit: 'a' },
          { changedFiles: ['packages/ab/package.json'], commit: 'ab' },
          { changedFiles: ['packages/c/package.json'], commit: 'c' },
          { changedFiles: ['packages/d/packages/e/package.json'], commit: 'e' },
        ],
      },
    });

    await expect(findChangedDependencies(context, noStats)).resolves.toEqual([]);

    const checkedOut: Record<string, string[]> = {};
    for (const [, reference, file] of copyFileAt.mock.calls) {
      (checkedOut[reference] ??= []).push(file);
    }
    expect(
      Object.fromEntries(Object.entries(checkedOut).map(([k, v]) => [k, v.toSorted()]))
    ).toEqual({
      root: ['package.json', 'yarn.lock'],
      storybook: ['.storybook/package.json', 'yarn.lock'],
      a: ['packages/a/package.json', 'yarn.lock'],
      ab: ['packages/ab/package.json', 'packages/ab/yarn.lock'],
      c: ['packages/c/package-lock.json', 'packages/c/package.json'],
      e: ['packages/d/packages/e/package.json', 'packages/d/yarn.lock'],
    });
  });

  it('throws a named error when a changed manifest has no lockfile anywhere', async () => {
    mockTrackedFiles(['package.json', 'subdir/package.json']);

    const context = getContext({
      git: { packageMetadataChanges: [{ changedFiles: ['subdir/package.json'], commit: 'A' }] },
    });

    await expect(findChangedDependencies(context, noStats)).rejects.toThrow(LockFileMissingError);
    expect(copyFileAt).not.toHaveBeenCalled();
  });

  it('uses package-lock.json if yarn.lock is missing', async () => {
    mockTrackedFiles([
      'package.json',
      'package-lock.json',
      'subdir/package.json',
      'subdir/package-lock.json',
    ]);

    mockInspect(/* HEAD */ [], /* Baseline A */ []);
    mockChangedPackagesGraph([]);

    const context = getContext({
      git: {
        packageMetadataChanges: [{ changedFiles: ['subdir/package-lock.json'], commit: 'A' }],
      },
    });

    await expect(findChangedDependencies(context, noStats)).resolves.toEqual([]);

    expect(inspect).toHaveBeenCalledWith(tmpdir, `${tmpdir}/package-lock.json`, {
      dev: true,
      strictOutOfSync: false,
    });
  });

  it('resolves manifest and lockfile paths against the repository root', async () => {
    // Mock the repository root to be different from current working directory
    getRepositoryRoot.mockResolvedValue('/root/subdir');

    mockTrackedFiles(['package.json', 'package-lock.json']);

    mockInspect(/* HEAD */ ['react@18.2.0'], /* Baseline A */ ['react@18.3.0']);
    mockChangedPackagesGraph(['react@18.3.0']);

    const context = getContext({
      git: {
        packageMetadataChanges: [{ changedFiles: ['package.json'], commit: 'A' }],
      },
    });

    await expect(findChangedDependencies(context, noStats)).resolves.toEqual(['react']);

    expect(copyFileSync).toHaveBeenCalledWith(
      '/root/subdir/package.json',
      `${tmpdir}/package.json`
    );
    expect(copyFileSync).toHaveBeenCalledWith(
      '/root/subdir/package-lock.json',
      `${tmpdir}/package-lock.json`
    );
  });

  it('resolves pnpm workspace manifests against their own lockfile importer', async () => {
    // Only the root has a lockfile.
    mockTrackedFiles(['package.json', 'pnpm-lock.yaml', 'packages/ui/package.json']);
    pnpmLockfileParser.mockReturnValue({ importers: { '.': {}, 'packages/ui': {} } } as any);
    const importers: string[] = [];
    pnpmWorkspaceProject.mockImplementation(async (_manifest, _lockfile, _options, importer) => {
      importers.push(importer);
      return { getDepPkgs: () => [] } as any;
    });
    mockChangedPackagesGraph(['moment@2.31.0']);

    const context = getContext({
      git: { packageMetadataChanges: [{ changedFiles: ['pnpm-lock.yaml'], commit: 'A' }] },
    });

    // The changed dependency comes from the mocked graph comparison; the assertions on the
    // importer are what exercise the pnpm path.
    await expect(findChangedDependencies(context, noStats)).resolves.toEqual(['moment']);

    // HEAD and baseline for both the root and the nested package.
    expect(importers.toSorted()).toEqual(['.', '.', 'packages/ui', 'packages/ui']);
    expect(inspect).not.toHaveBeenCalled();
  });

  it('pairs workspace manifests with the lockfile of a workspace root below the repository root', async () => {
    // The repository root has no manifest or lockfile; the pnpm workspace lives in `web/`.
    mockTrackedFiles(['web/package.json', 'web/pnpm-lock.yaml', 'web/packages/ui/package.json']);
    pnpmLockfileParser.mockReturnValue({ importers: { '.': {}, 'packages/ui': {} } } as any);
    const importers: string[] = [];
    pnpmWorkspaceProject.mockImplementation(async (_manifest, _lockfile, _options, importer) => {
      importers.push(importer);
      return { getDepPkgs: () => [] } as any;
    });
    mockChangedPackagesGraph(['moment@2.31.0']);

    const context = getContext({
      git: {
        packageMetadataChanges: [
          { changedFiles: ['web/packages/ui/package.json', 'web/pnpm-lock.yaml'], commit: 'A' },
        ],
      },
    });

    await expect(findChangedDependencies(context, noStats)).resolves.toEqual(['moment']);

    // Importers are relative to the lockfile's directory, not the repository root.
    expect(importers.toSorted()).toEqual(['.', '.', 'packages/ui', 'packages/ui']);
    expect(copyFileAt).toHaveBeenCalledWith(expect.anything(), 'A', 'web/pnpm-lock.yaml', tmpdir);
  });

  // npm's parser keeps the declared range for a copy npm installs under the workspace, which
  // hides an upgrade of that copy. pnpm and Yarn resolve such copies. Only HEAD decides, because a
  // baseline range already differs from an exact HEAD version.
  it.each([
    ['package-lock.json', 'example-lib@^1.0.0', 'example-lib@^1.0.0', true],
    ['package-lock.json', 'example-lib@^1.0.0', 'example-lib@1.0.0', true],
    ['package-lock.json', 'example-lib@1.1.0', 'example-lib@^1.0.0', false],
    ['package-lock.json', 'example-lib@1.1.0', 'example-lib@1.1.0', false],
    ['package-lock.json', 'example-lib@~1.0.0', 'example-lib@1.0.0', true],
    // A versionless workspace linked with "*" comes back without a version.
    ['package-lock.json', 'example-lib', 'example-lib', true],
    ['yarn.lock', 'example-lib@^1.0.0', 'example-lib@^1.0.0', false],
  ])(
    'given %s resolving %s at HEAD and %s at the baseline, bails: %s',
    async (lockfile, head, base, bails) => {
      mockTrackedFiles(['web/package.json', `web/${lockfile}`, 'web/packages/ui/package.json']);
      mockInspect(/* HEAD */ [head], /* Baseline A */ [base]);
      mockChangedPackagesGraph(['example-lib@1.1.0']);

      const context = getContext({
        git: {
          packageMetadataChanges: [{ changedFiles: ['web/packages/ui/package.json'], commit: 'A' }],
        },
      });

      const result = findChangedDependencies(context, noStats);
      await (bails
        ? expect(result).rejects.toThrow(LockFileUnresolvedError)
        : expect(result).resolves.toEqual(['example-lib']));
    }
  );

  it('reports an unresolved npm entry over another pair that has no lockfile', async () => {
    mockTrackedFiles([
      'docs/package.json',
      'web/package.json',
      'web/package-lock.json',
      'web/packages/ui/package.json',
    ]);
    mockInspect(/* HEAD */ ['example-lib@^1.0.0']);

    const changedFiles = ['docs/package.json', 'web/package-lock.json'];
    const context = getContext({
      git: { packageMetadataChanges: [{ changedFiles, commit: 'A' }] },
    });

    await expect(findChangedDependencies(context, noStats)).rejects.toThrow(
      LockFileUnresolvedError
    );
  });
});
