/* eslint-disable max-lines */
import snykGraph from '@snyk/dep-graph';
import {
  copyFileSync as unMockedCopyFileSync,
  mkdtempSync as unMockedMkdtempSync,
  readFileSync as unMockedReadFileSync,
  statSync as unMockedStatSync,
} from 'fs';
import path from 'path';
import * as snykParser from 'snyk-nodejs-lockfile-parser';
import { getPnpmLockfileParser, parsePnpmWorkspaceProject } from 'snyk-nodejs-lockfile-parser';
import snyk from 'snyk-nodejs-plugin';
import { afterEach, beforeEach, describe, expect, it, Mock, vi } from 'vitest';

import * as git from '../../../git';
import { BaselineCheckoutFailedError, GitTimeout, openRepository } from '../../../git';
import { Context } from '../../../types';
import getEnvironment from '../../getEnvironment';
import { isFile as unMockedIsFile } from '../../pathKind';
import TestLogger from '../../testLogger';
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

const tmpdir = '/tmpdir';

const statSync = unMockedStatSync as Mock;
statSync.mockReturnValue({ size: 1 });

const copyFileSync = unMockedCopyFileSync as Mock;
copyFileSync.mockReturnValue(undefined);

const mkdtempSync = unMockedMkdtempSync as Mock;
mkdtempSync.mockReturnValue(tmpdir);

const isFile = unMockedIsFile as Mock;

const readFileSync = unMockedReadFileSync as Mock;
readFileSync.mockReturnValue('');

const getRepositoryRoot = vi.mocked(git.getRepositoryRoot);
const copyFileAt = vi.mocked(git.copyFileAt);
const findFilesFromRepositoryRoot = vi.mocked(git.findFilesFromRepositoryRoot);
const pathExistsAt = vi.mocked(git.pathExistsAt);
const pnpmLockfileParser = vi.mocked(getPnpmLockfileParser);
const pnpmWorkspaceProject = vi.mocked(parsePnpmWorkspaceProject);
const inspect = vi.mocked(snyk.inspect);
const createChangedPackagesGraph = vi.mocked(snykGraph.createChangedPackagesGraph);

// Emulates `git ls-files` over the given tracked files: a `**/` pattern matches the name in any
// subdirectory (but not the root), other patterns match exactly, and results come back sorted the
// way the git index is.
function mockTrackedFiles(files: string[]) {
  findFilesFromRepositoryRoot.mockImplementation((_, __, ...patterns) =>
    Promise.resolve(
      files
        .toSorted()
        .filter((file) =>
          patterns.some((pattern) =>
            pattern.startsWith('**/') ? file.endsWith(pattern.slice(2)) : file === pattern
          )
        )
    )
  );
}

beforeEach(() => {
  getRepositoryRoot.mockResolvedValue('/root');
  mockTrackedFiles(['package.json', 'yarn.lock']);
  copyFileAt.mockResolvedValue();
  pathExistsAt.mockResolvedValue(false);
});
afterEach(() => {
  getRepositoryRoot.mockReset();
  copyFileAt.mockReset();
  findFilesFromRepositoryRoot.mockReset();
  pnpmLockfileParser.mockReset();
  pnpmWorkspaceProject.mockReset();
  inspect.mockReset();
  createChangedPackagesGraph.mockReset();
});

const getContext = (
  input: Partial<Omit<Context, 'git' | 'options'>> & {
    git: Partial<Context['git']>;
    options?: Partial<Context['options']>;
  }
) =>
  ({
    log: new TestLogger(),
    options: {},
    env: getEnvironment(),
    repository: openRepository({ log: new TestLogger(), timeout: GitTimeout.default() }),
    // A Storybook at the repository root that getRepositoryRoot's mock returns.
    storybook: { projectRoot: '/root' },
    ...input,
  }) as Context;

// Stats that load no workspace, so every change counts, as it did before scoping.
const noStats = { modules: [] };

const AMetadataChanges = [{ changedFiles: ['package.json'], commit: 'A' }];

type builDepGraphInput = string | { name: string; dependencies: builDepGraphInput[] };

function buildDepGraph(depSpec: builDepGraphInput[]) {
  return depSpec.map((dep) => {
    if (typeof dep === 'string') {
      const [name, version] = dep.split('@');
      return { name, version, dependencies: {} };
    } else {
      const [name, version] = dep.name.split('@');
      return {
        name,
        version,
        dependencies: Object.fromEntries(buildDepGraph(dep.dependencies).map((d) => [d.name, d])),
      };
    }
  });
}

function mockInspect(...inspectCalls: builDepGraphInput[][]) {
  for (const dependencies of inspectCalls) {
    inspect.mockResolvedValueOnce({
      scannedProjects: [
        {
          depGraph: {
            getDepPkgs: () => buildDepGraph(dependencies),
          },
        },
      ],
    } as any);
  }
}

function mockChangedPackagesGraph(dependencies: string[]) {
  createChangedPackagesGraph.mockResolvedValue({
    getDepPkgs: () =>
      dependencies.map((dep: string) => {
        const [name, version] = dep.split('@');
        return { name, version };
      }),
  } as any);
}

describe('findChangedDependencies', () => {
  it('returns nothing given no changes', async () => {
    const context = getContext({ git: { packageMetadataChanges: [] } });

    await expect(findChangedDependencies(context, noStats)).resolves.toEqual([]);
    expect(copyFileAt).not.toHaveBeenCalled();
    expect(inspect).not.toHaveBeenCalled();
  });

  it('throws when the repository has no manifest with a lockfile', async () => {
    mockTrackedFiles(['src/index.js']);
    const context = getContext({ git: { packageMetadataChanges: AMetadataChanges } });

    await expect(findChangedDependencies(context, noStats)).rejects.toThrow(
      'Could not find any pairs of package.json + yarn.lock / pnpm-lock.yaml / package-lock.json'
    );
  });

  it('returns nothing given no changes to found package metadata', async () => {
    const context = getContext({
      // The only metadata change is to a manifest git doesn't track.
      git: { packageMetadataChanges: [{ changedFiles: ['foo/package.json'], commit: 'A' }] },
    });

    await expect(findChangedDependencies(context, noStats)).resolves.toEqual([]);

    expect(copyFileAt).not.toHaveBeenCalled();
    expect(inspect).not.toHaveBeenCalled();
  });

  it('returns nothing when dependency tree is unchanged', async () => {
    mockInspect(/* HEAD */ ['react@18.2.0'], /* Baseline A */ ['react@18.2.0']);
    mockChangedPackagesGraph([]);

    const context = getContext({ git: { packageMetadataChanges: AMetadataChanges } });

    await expect(findChangedDependencies(context, noStats)).resolves.toEqual([]);
  });

  it('returns nothing when dependency tree is empty', async () => {
    mockInspect(/* HEAD */ [], /* Baseline A */ []);
    mockChangedPackagesGraph([]);

    const context = getContext({ git: { packageMetadataChanges: AMetadataChanges } });

    await expect(findChangedDependencies(context, noStats)).resolves.toEqual([]);
  });

  it('returns nothing when dependency tree is unchanged', async () => {
    mockInspect(/* HEAD */ ['react@18.2.0'], /* Baseline A */ ['react@18.2.0']);
    mockChangedPackagesGraph([]);

    const context = getContext({ git: { packageMetadataChanges: AMetadataChanges } });

    await expect(findChangedDependencies(context, noStats)).resolves.toEqual([]);
  });

  it('returns updated dependencies', async () => {
    mockInspect(/* HEAD */ ['react@18.2.0'], /* Baseline A */ ['react@18.3.0']);
    mockChangedPackagesGraph(['react@18.3.0']);

    const context = getContext({ git: { packageMetadataChanges: AMetadataChanges } });

    await expect(findChangedDependencies(context, noStats)).resolves.toEqual(['react']);
  });

  it('returns added/removed dependencies', async () => {
    mockInspect(/* HEAD */ ['react@18.2.0'], /* Baseline A */ ['vue@3.2.0']);
    mockChangedPackagesGraph(['vue@3.2.0', 'react@18.2.0']);

    const context = getContext({ git: { packageMetadataChanges: AMetadataChanges } });

    await expect(findChangedDependencies(context, noStats)).resolves.toEqual(['vue', 'react']);
  });

  it('finds updated transient dependencies', async () => {
    mockInspect(
      // HEAD
      [{ name: 'react@18.2.0', dependencies: ['loose-envify@1.3.1'] }],
      // Baseline A
      [{ name: 'react@18.2.0', dependencies: ['loose-envify@1.4.0'] }]
    );
    mockChangedPackagesGraph(['loose-envify']);

    const context = getContext({ git: { packageMetadataChanges: AMetadataChanges } });

    await expect(findChangedDependencies(context, noStats)).resolves.toEqual(['loose-envify']);
  });

  it('combines and dedupes changes for multiple baselines', async () => {
    mockInspect(
      // HEAD
      ['react@18.2.0', 'lodash@4.17.21'],
      // Baseline A
      ['react@18.3.0', 'lodash@4.17.3'],
      // Baseline B
      ['react@18.3.0', 'lodash@4.18.0']
    );

    mockChangedPackagesGraph(['react@18.3.0', 'lodash@4.18.0']);

    const context = getContext({
      git: {
        packageMetadataChanges: [
          { changedFiles: ['package.json'], commit: 'A' },
          { changedFiles: ['package.json'], commit: 'B' },
        ],
      },
    });

    await expect(findChangedDependencies(getContext(context), noStats)).resolves.toEqual([
      'react',
      'lodash',
    ]);
  });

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

// A fake dependency graph of a workspace, its own package plus its dependencies.
const fakeGraph = (name: string, dependencies: string[]) => {
  const depPkgs = dependencies.map((dep) => {
    const [, depName, version] = dep.match(/^(.+)@(.+)$/) || [];
    return { name: depName, version };
  });
  return { getDepPkgs: () => depPkgs, getPkgs: () => [{ name }, ...depPkgs] };
};

// The last name only appears as the importer of the module before it, as Vite lists
// `.storybook/preview.ts`.
const statsWithImporter = (...names: string[]) => ({
  modules: names.slice(0, -1).map((name, id) => ({
    id,
    name,
    reasons: id === names.length - 2 ? [{ moduleName: names.at(-1) as string }] : [],
  })),
});
// Installed modules are imported by `./src/Button.tsx`, as a story's component would import them.
const stats = (...names: string[]) => ({
  modules: names.map((name, id) => ({
    id,
    name,
    reasons: name.includes('node_modules/') ? [{ moduleName: './src/Button.tsx' }] : [],
  })),
});

// Stats where `name` is imported by each of `importers`.
const statsWithImport = (name: string, ...importers: string[]) => ({
  modules: [
    ...stats('./src/Button.tsx').modules,
    { id: name, name, reasons: importers.map((moduleName) => ({ moduleName })) },
  ],
});

const lodash = './../../node_modules/lodash/index.js';
// ui declares its own lodash, shared declares `sharedDeclares`, and backend bumps the hoisted copy.
const workspaces = (sharedDeclares: string[]) => ({
  'packages/ui': { name: '@myorg/ui', head: ['react@19.0.1', 'lodash@3.10.1'] },
  'packages/shared': { name: '@myorg/shared', head: sharedDeclares },
  'packages/backend': {
    name: '@myorg/backend',
    head: ['lodash@4.17.21'],
    base: ['lodash@4.17.20'],
  },
});

// ui declares react, and backend, which the Storybook doesn't load, bumps its own.
const reactBump = {
  'packages/ui': { name: '@myorg/ui', head: ['react@19.0.1'] },
  'packages/backend': { name: '@myorg/backend', head: ['react@19.0.2'], base: ['react@19.0.1'] },
};

const packageKey = ({ name, version }: { name: string; version: string }) => `${name}@${version}`;

describe('findChangedDependencies with stats', () => {
  const parsePnpmProject = vi.mocked(snykParser.parsePnpmProject);

  // `declares` lists the packages a workspace's manifest declares, by default all of `head`.
  type Graphs = Record<
    string,
    { name?: string; head: string[]; base?: string[]; declares?: string[] }
  >;

  // Serve each workspace's HEAD or baseline graph from the pnpm workspace parser, keyed by its
  // importer and by whether the manifest was read from the baseline checkout.
  // The root, which has no dependencies unless a test gives it some, changes with the lockfile.
  function mockWorkspace(workspaces: Graphs) {
    const graphs: Graphs = { '.': { name: 'root', head: [] }, ...workspaces };
    const manifestPaths = Object.keys(graphs).map((directory) =>
      directory === '.' ? 'package.json' : `${directory}/package.json`
    );
    mockTrackedFiles([...manifestPaths, 'pnpm-lock.yaml']);
    readFileSync.mockImplementation((file: string) => {
      if (file.endsWith('pnpm-lock.yaml')) return '';
      const directory =
        path.posix.relative(
          path.posix.dirname(file).startsWith(tmpdir) ? tmpdir : '/root',
          path.posix.dirname(file)
        ) || '.';
      const { name, head = [], declares = head } = graphs[directory] ?? {};
      const dependencies = Object.fromEntries(declares.map((dep) => dep.split(/(?!^)@/)));
      return JSON.stringify({ name, file, dependencies });
    });
    pnpmLockfileParser.mockReturnValue({
      importers: Object.fromEntries(Object.keys(graphs).map((directory) => [directory, {}])),
    } as any);
    pnpmWorkspaceProject.mockImplementation(async (manifest, _lockfile, _options, importer) => {
      // The parser names the root of a manifest without a name `package.json`.
      const { name = 'package.json', head, base = head } = graphs[importer];
      return fakeGraph(name, JSON.parse(manifest).file.startsWith(tmpdir) ? base : head) as any;
    });
    createChangedPackagesGraph.mockImplementation(async (from: any, to: any) => {
      // The packages one graph has that the other doesn't, by name and version.
      const fromKeys = new Set(from.getDepPkgs().map((pkg) => packageKey(pkg)));
      return {
        getDepPkgs: () => to.getDepPkgs().filter((pkg) => !fromKeys.has(packageKey(pkg))),
      } as any;
    });
  }

  const lockfileChange = {
    git: { packageMetadataChanges: [{ changedFiles: ['pnpm-lock.yaml'], commit: 'A' }] },
  };
  const getStatsContext = () =>
    getContext({ ...lockfileChange, storybook: { projectRoot: '/root/packages/ui' } as any });

  const uiModules = [
    './src/Button.tsx',
    './../../node_modules/.pnpm/react@19.0.1/node_modules/react/index.js',
  ];

  // Every first-party file the stats name exists unless a test says otherwise.
  beforeEach(() => {
    isFile.mockReturnValue(true);
  });

  afterEach(() => {
    isFile.mockReset();
    readFileSync.mockReset();
    readFileSync.mockReturnValue('');
    parsePnpmProject.mockReset();
  });

  it('ignores installed packages the tracer cannot name when scoping', async () => {
    mockWorkspace({
      // The root adds a package the Storybook installs too, at the same version.
      '.': { name: 'root', head: ['react@19.0.1'], base: [] },
      'packages/ui': {
        name: '@myorg/ui',
        head: ['react@19.0.1', 'lodash.debounce@4.0.8'],
        base: ['react@19.0.1', 'lodash.debounce@4.0.8'],
      },
    });

    await expect(
      findChangedDependencies(
        getStatsContext(),
        stats(...uiModules, './../../node_modules/.vite/deps/lodash_debounce.js')
      )
    ).resolves.toEqual([]);
  });

  it('does not mistake an installed package for a workspace with the same name', async () => {
    mockWorkspace({
      'packages/ui': { name: '@myorg/ui', head: ['react@19.0.1'] },
      // A tracked example that shares its name with the installed package.
      'examples/react': { name: 'react', head: ['react@18.3.1'], base: [] },
    });

    await expect(
      findChangedDependencies(
        getStatsContext(),
        stats('./src/Button.tsx', './../../node_modules/react/index.js')
      )
    ).resolves.toEqual([]);
  });

  it('ignores a dependency another workspace adds when the Storybook declares it', async () => {
    mockWorkspace({
      'packages/ui': { name: '@myorg/ui', head: ['react@19.0.1'] },
      'packages/backend': { name: '@myorg/backend', head: ['react@18.3.1'], base: [] },
    });

    await expect(findChangedDependencies(getStatsContext(), stats(...uiModules))).resolves.toEqual(
      []
    );
  });

  it('reports a change to the copy the Storybook declares', async () => {
    mockWorkspace({
      'packages/ui': { name: '@myorg/ui', head: ['react@19.0.1'], base: ['react@19.0.0'] },
      'packages/backend': { name: '@myorg/backend', head: ['react@19.0.1'], base: [] },
    });

    await expect(findChangedDependencies(getStatsContext(), stats(...uiModules))).resolves.toEqual([
      'react',
    ]);
  });

  it('reports changes of a workspace the Storybook loads through a relative import', async () => {
    mockWorkspace({
      'packages/ui': { name: '@myorg/ui', head: ['react@19.0.1'] },
      'packages/backend': {
        name: '@myorg/backend',
        head: ['react@19.0.2'],
        base: ['react@19.0.1'],
      },
    });

    await expect(
      findChangedDependencies(getStatsContext(), stats(...uiModules, './../backend/src/index.ts'))
    ).resolves.toEqual(['react']);
  });

  it('reports changes of a workspace whose files only appear as importers', async () => {
    mockWorkspace({
      'packages/ui': { name: '@myorg/ui', head: ['react@19.0.1'] },
      'packages/backend': {
        name: '@myorg/backend',
        head: ['react@19.0.2'],
        base: ['react@19.0.1'],
      },
    });

    await expect(
      findChangedDependencies(
        getStatsContext(),
        statsWithImporter(...uiModules, './../backend/src/index.ts')
      )
    ).resolves.toEqual(['react']);
  });

  it('reports changes to a package the Storybook does not declare, since it may load a hoisted copy', async () => {
    mockWorkspace({
      'packages/ui': { name: '@myorg/ui', head: ['react@19.0.1'] },
      'packages/backend': {
        name: '@myorg/backend',
        head: ['lodash@4.17.21'],
        base: ['lodash@4.17.20'],
      },
    });

    await expect(
      findChangedDependencies(
        getStatsContext(),
        stats(...uiModules, './../../node_modules/lodash/index.js')
      )
    ).resolves.toEqual(['lodash']);
  });

  it('does not let an untraced manifest cover changes of other workspaces', async () => {
    mockWorkspace({
      'packages/ui': { name: '@myorg/ui', head: ['react@19.0.2'], base: ['react@19.0.1'] },
      'packages/backend': {
        name: '@myorg/backend',
        head: ['react@19.0.2'],
        base: ['react@19.0.1'],
      },
    });
    const ctx = getStatsContext();
    ctx.options.untraced = ['packages/ui/package.json'];

    await expect(findChangedDependencies(ctx, stats(...uiModules))).resolves.toEqual(['react']);
  });

  it.each([
    ['an installed package', './../../node_modules/react-dom/index.js', true],
    ['a workspace reached through a symlink', './node_modules/@myorg/backend/src/index.ts', true],
    ['a stylesheet', './src/Button.css', true],
    // Bundler-generated modules named as if they were files in the project.
    ['a virtual module', 'virtual:@storybook/builder-vite/project-annotations.js', false],
    ['a webpack builder entry', './storybook-config-entry.js', false],
    ['an opaque module', '\0commonjsHelpers.js', false],
    // Yarn PnP's patched `fs` reports its virtual paths as files on disk.
    [
      'a Yarn PnP virtual path',
      './../../.yarn/__virtual__/x-virtual-0123456789/1/packages/x/a.js',
      true,
    ],
    [
      'a Yarn 2 virtual path',
      './../../.yarn/$$virtual/x-virtual-0123456789/1/packages/x/a.js',
      true,
    ],
    [
      'a v6 stories entry in the config directory',
      './.storybook/generated-stories-entry.js',
      false,
    ],
    ['a module the bundler named after no file', './__generated__/remote-entry.js', false],
  ])('reports a change to a hoisted package imported by %s', async (_, importer, onDisk) => {
    if (!onDisk) isFile.mockImplementation((file: string) => file.endsWith('src/Button.tsx'));
    // ui and the root declare their own react, but the importer may resolve the copy backend bumps.
    mockWorkspace({
      '.': { name: 'root', head: ['react@19.0.1'] },
      'packages/ui': { name: '@myorg/ui', head: ['react@19.0.1'] },
      'packages/backend': {
        name: '@myorg/backend',
        head: ['react@19.0.2'],
        base: ['react@19.0.1'],
      },
    });
    await expect(
      findChangedDependencies(
        getStatsContext(),
        statsWithImport('./../../node_modules/react/index.js', './src/Button.tsx', importer)
      )
    ).resolves.toEqual(['react']);
  });

  it.each([
    [
      'a package named only in `nameForCondition`',
      {
        modules: [
          ...stats('./src/Button.tsx').modules,
          {
            id: 1,
            name: 'react group',
            nameForCondition: '/root/node_modules/react/index.js',
            reasons: [{ moduleName: null }],
          },
        ],
      },
    ],
    [
      'an importer named only in `nameForCondition`',
      {
        modules: [
          ...stats('./src/Button.tsx').modules,
          {
            id: 1,
            name: './../../node_modules/react/index.js',
            reasons: [{ moduleName: 'react-dom group' }],
          },
          {
            id: 2,
            name: 'react-dom group',
            nameForCondition: '/root/node_modules/react-dom/index.js',
            reasons: [{ moduleName: './src/Button.tsx' }],
          },
        ],
      },
    ],
  ])('reports a change to %s that no workspace vouches for', async (_, statsJson) => {
    mockWorkspace(reactBump);
    await expect(findChangedDependencies(getStatsContext(), statsJson)).resolves.toEqual(['react']);
  });

  it('reports a change to a loader runtime a loader chain imports', async () => {
    // ui declares its own css-loader, but the builder resolves the copy backend bumps.
    mockWorkspace({
      'packages/ui': { name: '@myorg/ui', head: ['css-loader@6.0.0'] },
      'packages/backend': {
        name: '@myorg/backend',
        head: ['css-loader@7.1.2'],
        base: ['css-loader@7.1.1'],
      },
    });
    const chain =
      './../../node_modules/css-loader/dist/cjs.js??ruleSet[1].rules[4].use[1]!./src/Button.css';
    await expect(
      findChangedDependencies(getStatsContext(), {
        modules: [
          ...stats('./src/Button.tsx').modules,
          {
            id: 1,
            name: chain,
            nameForCondition: '/root/packages/ui/src/Button.css',
            reasons: [{ moduleName: './src/Button.tsx' }],
          },
          {
            id: 2,
            name: './../../node_modules/css-loader/dist/runtime/api.js',
            reasons: [{ moduleName: chain }],
          },
        ],
      })
    ).resolves.toEqual(['css-loader']);
  });

  describe('when a loaded workspace resolves the package to a range', () => {
    // backend bumps the hoisted copy, but the parser can't place ui's copy and falls back to the
    // range ui declares, so ui's own pair can't show whether its copy changed too.
    const rangeOnly = {
      'packages/ui': { name: '@myorg/ui', head: ['react@^19.0.0'] },
      'packages/backend': {
        name: '@myorg/backend',
        head: ['react@19.0.2'],
        base: ['react@19.0.1'],
      },
    };

    it('reports the change', async () => {
      mockWorkspace(rangeOnly);
      await expect(
        findChangedDependencies(getStatsContext(), stats(...uiModules))
      ).resolves.toEqual(['react']);
    });

    it('reports the change when only the other workspace changed', async () => {
      mockWorkspace(rangeOnly);
      const ctx = getContext({
        git: {
          packageMetadataChanges: [
            { changedFiles: ['packages/backend/package.json'], commit: 'A' },
          ],
        },
        storybook: { projectRoot: '/root/packages/ui' } as any,
      });
      await expect(findChangedDependencies(ctx, stats(...uiModules))).resolves.toEqual(['react']);
    });

    it('ignores the change when only the other workspace changed and ui resolves it', async () => {
      mockWorkspace(reactBump);
      const ctx = getContext({
        git: {
          packageMetadataChanges: [
            { changedFiles: ['packages/backend/package.json'], commit: 'A' },
          ],
        },
        storybook: { projectRoot: '/root/packages/ui' } as any,
      });
      await expect(findChangedDependencies(ctx, stats(...uiModules))).resolves.toEqual([]);
    });
  });

  describe('with a package of several files', () => {
    const react = './../../node_modules/react/index.js';
    const reactImpl = './../../node_modules/react/cjs/react.production.js';

    it('ignores the change when only its own files import each other', async () => {
      mockWorkspace(reactBump);
      await expect(
        findChangedDependencies(getStatsContext(), {
          modules: [
            ...statsWithImport(react, './src/Button.tsx').modules,
            { id: reactImpl, name: reactImpl, reasons: [{ moduleName: react }] },
          ],
        })
      ).resolves.toEqual([]);
    });

    it('reports the change when nothing outside the package imports it', async () => {
      mockWorkspace(reactBump);
      await expect(
        findChangedDependencies(getStatsContext(), {
          modules: [
            ...stats('./src/Button.tsx').modules,
            { id: react, name: react, reasons: [{ moduleName: null }] },
          ],
        })
      ).resolves.toEqual(['react']);
    });
  });

  describe('when a loaded workspace imports a hoisted package', () => {
    it('ignores the change when every importing workspace declares it', async () => {
      mockWorkspace(workspaces(['lodash@4.17.21']));
      await expect(
        findChangedDependencies(
          getStatsContext(),
          statsWithImport(lodash, './.storybook/preview.ts', './../shared/src/index.ts')
        )
      ).resolves.toEqual([]);
    });

    it('reports the change when an importing workspace does not declare it', async () => {
      mockWorkspace(workspaces([]));
      await expect(
        findChangedDependencies(
          getStatsContext(),
          statsWithImport(lodash, './.storybook/preview.ts', './../shared/src/index.ts')
        )
      ).resolves.toEqual(['lodash']);
    });

    it('reports the change when the importer belongs to no workspace', async () => {
      mockWorkspace(workspaces(['lodash@4.17.21']));
      await expect(
        findChangedDependencies(
          getStatsContext(),
          statsWithImport(lodash, './.storybook/preview.ts', '/elsewhere/src/index.js')
        )
      ).resolves.toEqual(['lodash']);
    });

    it('counts the members of a concatenated module as importers', async () => {
      mockWorkspace(workspaces([]));
      const concatenated = {
        id: 1,
        name: './../shared/src/index.ts + 1 modules',
        modules: [{ name: './../shared/src/index.ts' }, { name: lodash }],
        reasons: [{ moduleName: './src/Button.tsx' }],
      };
      await expect(
        findChangedDependencies(getStatsContext(), {
          modules: [...stats('./src/Button.tsx').modules, concatenated],
        })
      ).resolves.toEqual(['lodash']);
    });
  });

  it('reports changes to a package the Storybook only installs indirectly', async () => {
    mockWorkspace({
      // is-number@7.0.1 comes in through is-odd, and the preview imports the hoisted copy.
      'packages/ui': {
        name: '@myorg/ui',
        head: ['react@19.0.1', 'is-odd@3.0.1', 'is-number@7.0.1'],
        declares: ['react@19.0.1', 'is-odd@3.0.1'],
      },
      // Moves onto the version the Storybook's tree already has, so its own graph doesn't change.
      'packages/backend': {
        name: '@myorg/backend',
        head: ['is-number@7.0.1'],
        base: ['is-number@7.0.0'],
      },
    });

    await expect(
      findChangedDependencies(
        getStatsContext(),
        stats(...uiModules, './../../node_modules/is-number/index.js')
      )
    ).resolves.toEqual(['is-number']);
  });

  it('reports changes of tooling declared only at the root', async () => {
    mockWorkspace({
      '.': { name: 'root', head: ['storybook@10.0.1'], base: ['storybook@10.0.0'] },
      'packages/ui': { name: '@myorg/ui', head: ['react@19.0.1'] },
      'packages/backend': { name: '@myorg/backend', head: ['react@19.0.1'], base: [] },
    });

    await expect(
      findChangedDependencies(
        getStatsContext(),
        stats(...uiModules, './../../node_modules/storybook/dist/index.js')
      )
    ).resolves.toEqual(['storybook']);
  });

  it('reports everything a workspace added since the baseline installs', async () => {
    mockWorkspace({
      // The Storybook reaches the new workspace by path, so only its own pair names it.
      'packages/ui': { name: '@myorg/ui', head: ['react@19.0.1'] },
      'packages/extra': { name: '@myorg/extra', head: ['is-odd@3.0.1'] },
      // The Storybook doesn't load this one, so the `react` the Storybook declares is dropped. It
      // has no name, so nothing stands for the workspace itself.
      'packages/unused': { head: ['react@19.0.1', 'moment@2.31.0'] },
    });
    copyFileAt.mockImplementation(async (_, reference, file) => {
      if (file === 'packages/extra/package.json' || file === 'packages/unused/package.json') {
        throw new BaselineCheckoutFailedError(`${reference}:${file}`, { fileMissing: true });
      }
    });

    const changes = await findChangedDependencies(
      getStatsContext(),
      stats(...uiModules, './../extra/src/index.ts')
    );
    expect(changes.toSorted()).toEqual(['@myorg/extra', 'is-odd', 'moment']);
  });

  it.each([
    ['the folder existed at the baseline', () => pathExistsAt.mockResolvedValue(true)],
    ['git cannot tell', () => pathExistsAt.mockRejectedValue(new Error('bad ref'))],
  ])('throws when a manifest is added and %s', async (_, mockFolder) => {
    // A `package.json` added to an existing folder can change what the folder resolves to.
    mockWorkspace({ 'packages/ui': { name: '@myorg/ui', head: ['react@19.0.1'] } });
    const error = new BaselineCheckoutFailedError('A:packages/ui/package.json', {
      fileMissing: true,
    });
    copyFileAt.mockImplementation(async (_, __, file) => {
      if (file === 'packages/ui/package.json') throw error;
    });
    mockFolder();

    await expect(findChangedDependencies(getStatsContext(), stats(...uiModules))).rejects.toBe(
      error
    );
    expect(pathExistsAt).toHaveBeenCalledWith(expect.anything(), 'A', 'packages/ui');
  });

  it('throws when the baseline lockfile is missing', async () => {
    mockWorkspace({ 'packages/ui': { name: '@myorg/ui', head: ['react@19.0.1'] } });
    const error = new BaselineCheckoutFailedError('A:pnpm-lock.yaml', { fileMissing: true });
    copyFileAt.mockImplementation(async (_, __, file) => {
      if (file === 'pnpm-lock.yaml') throw error;
    });

    await expect(findChangedDependencies(getStatsContext(), stats(...uiModules))).rejects.toBe(
      error
    );
  });

  it.each([true, false])(
    'throws the manifest error when both checkouts fail (manifest missing: %s)',
    async (fileMissing) => {
      mockWorkspace({ 'packages/ui': { name: '@myorg/ui', head: ['react@19.0.1'] } });
      copyFileAt.mockImplementation(async (_, reference, file) => {
        throw new BaselineCheckoutFailedError(`${reference}:${file}`, {
          fileMissing: fileMissing || file === 'pnpm-lock.yaml',
        });
      });

      // The bail keeps the same error and pathspec as before added workspaces were handled. Every
      // pair fails, so any manifest may be the one named.
      await expect(
        findChangedDependencies(getStatsContext(), stats(...uiModules))
      ).rejects.toMatchObject({
        name: 'BaselineCheckoutFailedError',
        message: expect.stringMatching(/^Failed to check out baseline file: A:.*package\.json$/),
      });
    }
  );

  it('throws when a manifest that may exist at the baseline cannot be checked out', async () => {
    mockWorkspace({ 'packages/ui': { name: '@myorg/ui', head: ['react@19.0.1'] } });
    const error = new BaselineCheckoutFailedError('A:packages/ui/package.json');
    copyFileAt.mockImplementation(async (_, __, file) => {
      if (file === 'packages/ui/package.json') throw error;
    });

    await expect(findChangedDependencies(getStatsContext(), stats(...uiModules))).rejects.toBe(
      error
    );
  });
});
