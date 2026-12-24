import { describe, expect, it, vi } from 'vitest';

import { BaselineCheckoutFailedError } from '../../../git';
import { copyFileAt, isFile, pathExistsAt } from './__fixtures__/dependencyMocks';
import {
  getStatsContext,
  mockWorkspace,
  reactBump,
  stats,
  statsWithImport,
  statsWithImporter,
  uiModules,
} from './__fixtures__/workspaceGraphs';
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

describe('findChangedDependencies with stats', () => {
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
