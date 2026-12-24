import { describe, expect, it } from 'vitest';

import { Module } from '../../../types';
import {
  bothOrders,
  buildModule,
  CSF_GLOB,
  csfGlobModule,
  getContext,
  log,
  statsPath,
} from './__fixtures__/storyFilesContext';
import { getDependentStoryFiles } from './getDependentStoryFiles';

describe('getDependentStoryFiles', () => {
  it('supports webpack projectRoot in git subdirectory', async () => {
    const changedFiles = ['services/webapp/src/foo.js'];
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
    const ctx = getContext({ storybookBaseDir: 'services/webapp' });
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: {
        './src/foo.stories.js': ['services/webapp/src/foo.stories.js'],
      },
    });
  });

  it('supports absolute module paths', async () => {
    const absoluteCsfGlob = `/path/to/project/${CSF_GLOB.slice(2)}`;
    const changedFiles = ['src/foo.js'];
    const modules = [
      {
        id: '/path/to/project/src/foo.js',
        name: '/path/to/project/src/foo.js',
        reasons: [{ moduleName: '/path/to/project/src/foo.stories.js' }],
      },
      {
        id: '/path/to/project/src/foo.stories.js',
        name: '/path/to/project/src/foo.stories.js',
        reasons: [{ moduleName: absoluteCsfGlob }],
      },
      {
        id: absoluteCsfGlob,
        name: absoluteCsfGlob,
        // path to generated-stories-entry.js is always relative
        reasons: [{ moduleName: './.storybook/generated-stories-entry.js' }],
      },
    ];
    const ctx = getContext();
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: {
        '/path/to/project/src/foo.stories.js': ['src/foo.stories.js'],
      },
    });
  });

  it('supports absolute module paths with deviating working dir', async () => {
    const absoluteCsfGlob = `/path/to/project/packages/webapp/${CSF_GLOB.slice(2)}`;
    const changedFiles = ['packages/webapp/src/foo.js'];
    const modules = [
      {
        id: '/path/to/project/packages/webapp/src/foo.js',
        name: '/path/to/project/packages/webapp/src/foo.js',
        reasons: [{ moduleName: '/path/to/project/packages/webapp/src/foo.stories.js' }],
      },
      {
        id: '/path/to/project/packages/webapp/src/foo.stories.js',
        name: '/path/to/project/packages/webapp/src/foo.stories.js',
        reasons: [{ moduleName: absoluteCsfGlob }],
      },
      {
        id: absoluteCsfGlob,
        name: absoluteCsfGlob,
        // path to generated-stories-entry.js is always relative
        reasons: [{ moduleName: './.storybook/generated-stories-entry.js' }],
      },
    ];
    const ctx = getContext({ storybookBaseDir: 'packages/storybook' });
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, changedFiles);
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: {
        '/path/to/project/packages/webapp/src/foo.stories.js': [
          'packages/webapp/src/foo.stories.js',
        ],
      },
    });
  });

  it('stops tracing at a module whose id is an array', async () => {
    // The stats file is the builder's JSON, and only its modules array is checked on read.
    const modules = [
      {
        id: ['source'] as any,
        name: './src/source.js',
        reasons: [{ moduleName: './src/middle.js' }],
      },
      buildModule('./src/middle.js', './src/foo.stories.js'),
      buildModule('./src/foo.stories.js', CSF_GLOB),
      buildModule(CSF_GLOB, './.storybook/generated-stories-entry.js'),
    ];
    const ctx = getContext();
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, ['src/source.js']);

    expect(result.status).toBe('traced');
    expect(result.status === 'traced' && result.onlyStoryFiles).toEqual({});
    expect(log.debug).toHaveBeenCalledWith('Trace ID is an unexpected value, skipping');
  });

  const rsbuildStory = buildModule('./src/Button.stories.tsx', CSF_GLOB);
  const rsbuildStoryStub = buildModule('src/Button.stories.tsx');

  it.each(bothOrders(rsbuildStory, rsbuildStoryStub, [csfGlobModule]))(
    'keeps the ./-prefixed id for an rsbuild story stub collision (module order %#)',
    async (modules) => {
      const ctx = getContext();
      const result = await getDependentStoryFiles(ctx, { modules }, statsPath, [
        'src/Button.stories.tsx',
      ]);
      expect(result).toMatchObject({
        status: 'traced',
        onlyStoryFiles: { './src/Button.stories.tsx': ['src/Button.stories.tsx'] },
      });
    }
  );

  // rsbuild (storybook-builder-rsbuild 3.x) emits a concatenated story next to a plain copy of
  // the story and a bare stub; the container's `+ N modules` id matches no story's filename.
  const rsbuildStoryContainer: Module = {
    id: './src/Button.stories.tsx + 1 modules',
    name: './src/Button.stories.tsx + 1 modules',
    modules: [{ name: './src/Button.stories.tsx' }, { name: './src/Button.tsx' }],
    reasons: [{ moduleName: CSF_GLOB }],
  };

  it.each(bothOrders(rsbuildStoryContainer, rsbuildStory, [rsbuildStoryStub, csfGlobModule]))(
    'reports the plain ./ id when an rsbuild concatenated story contains a plain story (module order %#)',
    async (modules) => {
      const ctx = getContext();
      const result = await getDependentStoryFiles(ctx, { modules }, statsPath, [
        'src/Button.stories.tsx',
      ]);
      if (result.status !== 'traced') throw new Error('expected traced');
      expect(result.onlyStoryFiles).toEqual({
        './src/Button.stories.tsx': ['src/Button.stories.tsx'],
      });
    }
  );

  const rsbuildCss = buildModule(
    './src/styles.module.css',
    './src/PathDerived.stories.tsx',
    './src/PathDerivedShared.stories.tsx'
  );
  const rsbuildCssStub = buildModule('src/styles.module.css');
  const pathDerivedStory = buildModule('./src/PathDerived.stories.tsx', CSF_GLOB);
  const pathDerivedSharedStory = buildModule('./src/PathDerivedShared.stories.tsx', CSF_GLOB);

  it.each(
    bothOrders(rsbuildCss, rsbuildCssStub, [
      pathDerivedStory,
      pathDerivedSharedStory,
      csfGlobModule,
    ])
  )(
    'reports both stories when an rsbuild bare stub collides with the CSS module (module order %#)',
    async (modules) => {
      const ctx = getContext();
      const result = await getDependentStoryFiles(ctx, { modules }, statsPath, [
        'src/styles.module.css',
      ]);
      expect(result).toMatchObject({
        status: 'traced',
        onlyStoryFiles: {
          './src/PathDerived.stories.tsx': ['src/PathDerived.stories.tsx'],
          './src/PathDerivedShared.stories.tsx': ['src/PathDerivedShared.stories.tsx'],
        },
      });
    }
  );

  const concatenatedA: Module = {
    id: 1,
    name: './src/foo.js + 1 modules',
    modules: [{ name: './src/foo.js' }, { name: './src/bar.js' }],
    reasons: [{ moduleName: './src/foo.stories.js' }],
  };
  const concatenatedB: Module = {
    id: 2,
    name: './src/foo.js + 1 modules',
    modules: [{ name: './src/foo.js' }, { name: './src/bar.js' }],
    reasons: [{ moduleName: './src/baz.stories.js' }],
  };

  it.each(
    bothOrders(concatenatedA, concatenatedB, [
      buildModule('./src/foo.stories.js', CSF_GLOB),
      buildModule('./src/baz.stories.js', CSF_GLOB),
      csfGlobModule,
    ])
  )(
    'merges reasons of concatenated modules sharing one name (module order %#)',
    async (modules) => {
      const ctx = getContext();
      const result = await getDependentStoryFiles(ctx, { modules }, statsPath, ['src/foo.js']);
      expect(result).toMatchObject({
        status: 'traced',
        onlyStoryFiles: {
          './src/foo.stories.js': ['src/foo.stories.js'],
          './src/baz.stories.js': ['src/baz.stories.js'],
        },
      });
    }
  );

  it('keeps webpack lazy context names containing a question mark intact', async () => {
    const lazyContext = String.raw`./src lazy recursive ^\.\/.*\?raw$`;
    const modules = [
      buildModule(lazyContext, './.storybook/generated-stories-entry.js'),
      buildModule('./src/foo.js', './src/Foo.stories.js'),
      buildModule('./src/Foo.stories.js', lazyContext),
    ];
    const ctx = getContext();
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, ['src/foo.js']);
    expect(result).toMatchObject({
      status: 'traced',
      onlyStoryFiles: { './src/Foo.stories.js': ['src/Foo.stories.js'] },
    });
    expect(result.turboSnap.globs).toEqual([String.raw`src lazy recursive ^\.\/.*\?raw$`]);
  });
});
