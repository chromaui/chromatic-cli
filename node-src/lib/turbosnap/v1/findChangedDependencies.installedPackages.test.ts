import { describe, expect, it, vi } from 'vitest';

import { getContext } from './__fixtures__/dependencyMocks';
import {
  getStatsContext,
  lodash,
  mockWorkspace,
  reactBump,
  stats,
  statsWithImport,
  uiModules,
  workspaces,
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
});
