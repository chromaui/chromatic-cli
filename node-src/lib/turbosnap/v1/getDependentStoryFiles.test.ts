import { stripVTControlCharacters } from 'util';
import { describe, expect, it } from 'vitest';

import {
  buildModule,
  CSF_GLOB,
  getContext,
  log,
  statsPath,
} from './__fixtures__/storyFilesContext';
import { getDependentStoryFiles } from './getDependentStoryFiles';

describe('getDependentStoryFiles', () => {
  it('detects direct changes to CSF files', async () => {
    const changedFiles = ['src/foo.stories.js'];
    const modules = [
      {
        id: './src/foo.stories.js',
        name: './src/foo.stories.js',
        reasons: [{ moduleName: CSF_GLOB }],
      },
      {
        id: CSF_GLOB,
        name: CSF_GLOB,
        reasons: [{ moduleName: './.storybook/generated-stories-entry.js' }],
      },
    ];
    const ctx = getContext();
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: {
        './src/foo.stories.js': ['src/foo.stories.js'],
      },
    });
  });

  it('detects direct changes to CSF files, 6.4 v6 store', async () => {
    const changedFiles = ['src/foo.stories.js'];
    const modules = [
      {
        id: './src/foo.stories.js',
        name: './src/foo.stories.js',
        reasons: [{ moduleName: CSF_GLOB }],
      },
      {
        id: CSF_GLOB,
        name: CSF_GLOB,
        reasons: [{ moduleName: './generated-stories-entry.js' }],
      },
    ];
    const ctx = getContext();
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: {
        './src/foo.stories.js': ['src/foo.stories.js'],
      },
    });
  });

  it('detects direct changes to CSF files, 6.4 v6 store in subdirectory', async () => {
    const changedFiles = ['path/to/project/src/foo.stories.js'];
    const modules = [
      {
        id: './src/foo.stories.js',
        name: './src/foo.stories.js',
        reasons: [{ moduleName: CSF_GLOB }],
      },
      {
        id: CSF_GLOB,
        name: CSF_GLOB,
        reasons: [{ moduleName: './generated-stories-entry.js' }],
      },
    ];
    const ctx = getContext({ storybookBaseDir: 'path/to/project' });
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: {
        './src/foo.stories.js': ['path/to/project/src/foo.stories.js'],
      },
    });
  });

  it('detects direct changes to CSF files, 6.5 v6 store', async () => {
    const changedFiles = ['src/foo.stories.js'];
    const modules = [
      {
        id: './src/foo.stories.js',
        name: './src/foo.stories.js',
        reasons: [{ moduleName: CSF_GLOB }],
      },
      {
        id: CSF_GLOB,
        name: CSF_GLOB,
        reasons: [{ moduleName: './generated-stories-entry.cjs' }],
      },
    ];
    const ctx = getContext();
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: {
        './src/foo.stories.js': ['src/foo.stories.js'],
      },
    });
  });

  it('detects direct changes to CSF files, 6.4 v7 store', async () => {
    const changedFiles = ['src/foo.stories.js'];
    const modules = [
      {
        id: './src/foo.stories.js',
        name: './src/foo.stories.js',
        reasons: [{ moduleName: CSF_GLOB }],
      },
      {
        id: CSF_GLOB,
        name: CSF_GLOB,
        reasons: [{ moduleName: './storybook-stories.js' }],
      },
    ];
    const ctx = getContext();
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: {
        './src/foo.stories.js': ['src/foo.stories.js'],
      },
    });
  });

  it.each([
    '/virtual:/@storybook/builder-vite/storybook-stories.js',
    'virtual:@storybook/builder-vite/storybook-stories.js',
  ])('detects direct changes to CSF files, vite', async (viteEntry) => {
    const changedFiles = ['src/foo.stories.js'];
    const modules = [
      {
        id: './src/foo.stories.js',
        name: './src/foo.stories.js',
        reasons: [{ moduleName: viteEntry }],
      },
      {
        id: viteEntry,
        name: viteEntry,
        reasons: [{ moduleName: '/virtual:/@storybook/builder-vite/vite-app.js' }],
      },
    ];
    const ctx = getContext();
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: {
        './src/foo.stories.js': ['src/foo.stories.js'],
      },
    });
  });

  it.each([
    [`./node_modules/.cache/storybook/default/dev-server/storybook-stories.js`],
    ['./node_modules/.cache/storybook-rsbuild-builder/storybook-stories.js'],
    [`./node_modules/.cache/storybook/storybook-rsbuild-builder/storybook-config-entry.js`],
    [`./node_modules/.cache/storybook-rsbuild-builder/storybook-config-entry.js`],
    [`./storybook-config-entry.js`],
  ])('detects direct changes to CSF files, rspack (%s)', async (resolvedModule) => {
    const changedFiles = ['src/foo.stories.js'];
    const modules = [
      {
        name: './src/foo.stories.js',
        id: './src/foo.stories.js',
        reasons: [
          {
            moduleName: String.raw`/path/to/project|/^\.\/.*$/|include: /(?!.*node_modules)(?:\/\.\.\/(?!\.)(?=.)[^/]*?\.stories\.js)$/|chunkName: [request]|groupOptions: {}|namespace object`,
          },
        ],
      },
      {
        name: String.raw`/path/to/project|/^\.\/.*$/|include: /(?!.*node_modules)(?:\/\.\.\/(?!\.)(?=.)[^/]*?\.stories\.js)$/|chunkName: [request]|groupOptions: {}|namespace object`,
        id: String.raw`./src lazy recursive ^\.\/.*$`,
        reasons: [
          {
            moduleName: `${resolvedModule} + 2 modules`,
          },
        ],
      },
    ];
    const ctx = getContext();
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: {
        './src/foo.stories.js': ['src/foo.stories.js'],
      },
    });
  });

  it('detects indirect changes to CSF files', async () => {
    const changedFiles = ['src/foo.js'];
    const modules = [
      {
        id: './src/foo.js',
        name: './src/foo.js',
        reasons: [{ moduleName: './src/foo.stories.js' }],
      },
      {
        id: './src/foo.stories.js',
        name: './src/foo.stories.js',
        reasons: [{ moduleName: CSF_GLOB }],
      },
      {
        id: CSF_GLOB,
        name: CSF_GLOB,
        reasons: [{ moduleName: './.storybook/generated-stories-entry.js' }],
      },
    ];
    const ctx = getContext();
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: {
        './src/foo.stories.js': ['src/foo.stories.js'],
      },
    });
  });

  it('detects indirect changes to CSF files, angular css resource', async () => {
    const changedFiles = ['src/foo.css'];
    const modules = [
      {
        id: null,
        name: './src/foo.css?ngResource ',
        reasons: [{ moduleName: './src/foo.component.ts' }],
      },
      {
        id: './src/foo.component.ts',
        name: './src/foo.component.ts + 1 modules',
        modules: [{ name: './src/foo.component.ts' }, { name: './src/foo.css?ngResource' }],
        reasons: [{ moduleName: './src/foo.stories.ts' }],
      },
      {
        id: './src/foo.stories.ts',
        name: './src/foo.stories.ts',
        reasons: [{ moduleName: CSF_GLOB }],
      },
      {
        id: CSF_GLOB,
        name: CSF_GLOB,
        reasons: [{ moduleName: './.storybook/generated-stories-entry.js' }],
      },
    ];
    const ctx = getContext();
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: {
        './src/foo.stories.ts': ['src/foo.stories.ts'],
      },
    });
  });

  it('detects indirect changes to CSF files in a single module chunk', async () => {
    const changedFiles = ['src/foo.js'];
    const modules = [
      {
        id: './src/foo.stories.js',
        name: './src/foo.stories.js + 1 modules',
        modules: [{ name: './src/foo.stories.js' }, { name: './src/foo.js' }],
        reasons: [{ moduleName: CSF_GLOB }],
      },
      {
        id: CSF_GLOB,
        name: CSF_GLOB,
        reasons: [{ moduleName: './.storybook/generated-stories-entry.js' }],
      },
    ];
    const ctx = getContext();
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: {
        './src/foo.stories.js': ['src/foo.stories.js', 'src/foo.js'],
      },
    });
  });

  it('detects changes in module dependencies', async () => {
    const changedFiles = [];
    const changedDependencies = ['react'];
    const modules = [
      {
        id: './node_modules/react/index.js',
        name: './node_modules/react/index.js',
        reasons: [{ moduleName: './src/foo.stories.js' }],
      },
      {
        id: './src/foo.stories.js',
        name: './src/foo.stories.js',
        reasons: [{ moduleName: CSF_GLOB }],
      },
      {
        id: CSF_GLOB,
        name: CSF_GLOB,
        reasons: [{ moduleName: './.storybook/generated-stories-entry.js' }],
      },
    ];
    const ctx = getContext();
    const result = await getDependentStoryFiles(
      ctx,
      { modules },
      statsPath,
      changedFiles,
      changedDependencies
    );
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: {
        './src/foo.stories.js': ['src/foo.stories.js'],
      },
    });
  });

  it('traces a changed dependency through every module of its package', async () => {
    const modules = [
      buildModule('./node_modules/react/index.js', './src/foo.stories.js'),
      buildModule('./node_modules/react/jsx-runtime.js', './src/bar.stories.js'),
      buildModule('./src/foo.stories.js', CSF_GLOB),
      buildModule('./src/bar.stories.js', CSF_GLOB),
      buildModule(CSF_GLOB, './.storybook/generated-stories-entry.js'),
    ];
    const ctx = getContext();
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, [], ['react']);

    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: {
        './src/foo.stories.js': ['src/foo.stories.js'],
        './src/bar.stories.js': ['src/bar.stories.js'],
      },
      turboSnap: {
        tracedFiles: ['node_modules/react/index.js', 'node_modules/react/jsx-runtime.js'],
      },
    });
  });

  it('throws on missing CSF glob', async () => {
    const changedFiles = ['src/styles.js'];
    const modules = [
      {
        id: './src/styles.js',
        name: './src/styles.js',
        reasons: [{ moduleName: './path/to/storybook-config/file.js' }],
      },
    ];
    const ctx = getContext({ configDir: 'path/to/storybook-config' });
    let err;
    try {
      await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    } catch (error) {
      err = error;
    }
    expect(err).toBeDefined();
    expect(err.message).toContain('Did not find any CSF globs in preview-stats.json');
  });

  it('names a stories entry file found outside the config dir when there is no CSF glob', async () => {
    const modules = [
      buildModule(CSF_GLOB, './config/generated-stories-entry.js'),
      buildModule('./config/generated-stories-entry.js'),
    ];
    const ctx = getContext();

    await expect(
      getDependentStoryFiles(ctx, { modules }, statsPath, ['src/foo.js'])
    ).rejects.toThrow('Did not find any CSF globs in preview-stats.json');
    expect(stripVTControlCharacters(log.error.mock.calls[0][0])).toContain(
      'Found an entry file at config/generated-stories-entry.js but expected it at .storybook/generated-stories-entry.js.'
    );
  });
});
