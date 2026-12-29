import { describe, expect, it } from 'vitest';

import { normalizeStatsName } from '../statsPaths';
import {
  bothOrders,
  buildModule,
  CSF_GLOB,
  csfGlobModule,
  getContext,
  statsPath,
} from './__fixtures__/storyFilesContext';
import { getDependentStoryFiles } from './getDependentStoryFiles';

describe('getDependentStoryFiles', () => {
  // CAP-5106: distinct modules can normalize to one name (Vue/Svelte SFC sub-modules, CommonJS
  // proxies, rsbuild stubs). They must merge into one group instead of overwriting each other
  // (last write wins), which made the losers' importers unreachable and untraced globs miss
  // NUL-prefixed proxies.

  const vueStyleFacet = './src/Foo.vue?vue&type=style&index=0&scoped=abc123&lang.css';
  const vueSfc = buildModule('./src/Foo.vue', './src/Foo.stories.ts', vueStyleFacet);
  const vueStyleModule = buildModule(vueStyleFacet, './src/Foo.vue');
  const vueStory = buildModule('./src/Foo.stories.ts', CSF_GLOB);

  it.each(bothOrders(vueSfc, vueStyleModule, [vueStory, csfGlobModule]))(
    'merges a Vue SFC and its ?vue&type=style sub-module (module order %#)',
    async (modules) => {
      const ctx = getContext();
      const result = await getDependentStoryFiles(ctx, { modules }, statsPath, ['src/Foo.vue']);
      expect(result).toMatchObject({
        status: 'traced',
        onlyStoryFiles: { './src/Foo.stories.ts': ['src/Foo.stories.ts'] },
      });
    }
  );

  const svelteStyleFacet =
    './src/Foo.stories.svelte?svelte&type=style&index=0&scoped=abc123&lang.css';
  const svelteStory = buildModule('./src/Foo.stories.svelte', CSF_GLOB);
  const svelteStyleModule = buildModule(svelteStyleFacet, './src/Foo.stories.svelte');

  it.each(bothOrders(svelteStory, svelteStyleModule, [csfGlobModule]))(
    'merges a Svelte CSF story and its ?svelte&type=style sub-module, reporting the plain ./ id (module order %#)',
    async (modules) => {
      const ctx = getContext();
      const result = await getDependentStoryFiles(ctx, { modules }, statsPath, [
        'src/Foo.stories.svelte',
      ]);
      expect(result).toMatchObject({
        status: 'traced',
        onlyStoryFiles: { './src/Foo.stories.svelte': ['src/Foo.stories.svelte'] },
      });
    }
  );

  const proxyEsId = '\0./node_modules/react/index.js?commonjs-es-import';
  const proxyRequestId = '\0./node_modules/react/index.js?commonjs-proxy';
  const proxyEs = buildModule(proxyEsId, './src/foo.stories.js');
  const proxyRequest = buildModule(proxyRequestId);
  const reactStory = buildModule('./src/foo.stories.js', CSF_GLOB);

  it.each(bothOrders(proxyEs, proxyRequest, [reactStory, csfGlobModule]))(
    'merges two NUL proxies of one dependency with different queries (module order %#)',
    async (modules) => {
      const ctx = getContext();
      const result = await getDependentStoryFiles(ctx, { modules }, statsPath, [], ['react']);
      expect(result).toMatchObject({
        status: 'traced',
        onlyStoryFiles: { './src/foo.stories.js': ['src/foo.stories.js'] },
      });
    }
  );

  const hoistedProxyId = '\0./../node_modules/react/index.js?commonjs-es-import';
  const hoistedProxy = buildModule(hoistedProxyId, './src/foo.stories.js');
  const hoistedPlain = buildModule('./../node_modules/react/index.js');

  it.each(bothOrders(hoistedProxy, hoistedPlain, [reactStory, csfGlobModule]))(
    'merges a hoisted NUL proxy with the plain file it proxies, project root below git root (module order %#)',
    async (modules) => {
      const ctx = getContext({ storybookBaseDir: 'webapp' });
      const result = await getDependentStoryFiles(ctx, { modules }, statsPath, [], ['react']);
      expect(result.turboSnap.tracedFiles).toEqual(['node_modules/react/index.js']);
      expect(result).toMatchObject({
        status: 'traced',
        onlyStoryFiles: { './src/foo.stories.js': ['webapp/src/foo.stories.js'] },
      });
    }
  );

  // CAP-5336: only a NUL proxy for a relative path stands for a file. Stripping the NUL from an
  // opaque id turned it into a phantom project file that a real changed file could match.
  it.each([
    '\0commonjsHelpers.js',
    '\0vite/preload-helper.js',
    '\0plugin-vue:export-helper',
    '\0/@data-uri/data:text/javascript,export default 1',
  ])('does not trace a changed file through the opaque NUL module %j', async (helperId) => {
    const ctx = getContext({ storybookBaseDir: 'packages/ui' });
    // The name the id had when the NUL was stripped
    const phantomFile = normalizeStatsName(
      helperId.slice(1),
      '/path/to/project',
      ctx.storybook.projectRoot
    );
    const modules = [
      buildModule(helperId, './src/foo.js'),
      buildModule('./src/foo.js', './src/foo.stories.js'),
      reactStory,
      csfGlobModule,
    ];
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, [phantomFile]);
    expect(result).toMatchObject({ status: 'traced', onlyStoryFiles: {} });
    expect(result.turboSnap.modules).not.toContain(phantomFile);
  });

  it('untraces NUL proxy ids matching an untraced glob', async () => {
    const modules = [
      proxyEs,
      buildModule('./node_modules/react/index.js', './src/foo.stories.js'),
      reactStory,
      csfGlobModule,
    ];
    const ctx = getContext({ untraced: ['node_modules/**'] });
    const result = await getDependentStoryFiles(ctx, { modules }, statsPath, [], ['react']);
    if (result.status !== 'traced') throw new Error('expected traced');
    expect(result.onlyStoryFiles).toEqual({});
    expect(result.untracedFiles).toEqual([
      { filepath: 'node_modules/react/index.js', glob: 'node_modules/**' },
    ]);
    expect(result.turboSnap.bailReason).toBeUndefined();
  });

  // CAP-5104: the Vite builder (storybookjs/storybook#36345) reports `project-annotations.js` as
  // the importer of every `previewAnnotations` entry and addon or framework `preview.js`. Those
  // apply to every story, so a change reaching them must bail, not report them as story files.
  describe.each([
    '/virtual:/@storybook/builder-vite/project-annotations.js',
    'virtual:@storybook/builder-vite/project-annotations.js',
  ])('with Vite project annotations (%s)', (projectAnnotations) => {
    const viteApp = '/virtual:/@storybook/builder-vite/vite-app.js';
    const storiesEntry = '/virtual:/@storybook/builder-vite/storybook-stories.js';
    const a11yPreview = './node_modules/@storybook/addon-a11y/dist/preview.js';
    const reactEntryPreview = './node_modules/@storybook/react/dist/entry-preview.js';
    const modules = [
      buildModule(viteApp),
      buildModule(storiesEntry, viteApp),
      buildModule(projectAnnotations, viteApp),
      buildModule('./.storybook/preview.tsx', projectAnnotations),
      buildModule('./src/stories/components/index.js', projectAnnotations),
      buildModule(a11yPreview, projectAnnotations),
      buildModule(reactEntryPreview, projectAnnotations),
      buildModule('./node_modules/axe-core/axe.js', a11yPreview),
      buildModule('./node_modules/react/index.js', reactEntryPreview, './src/Button.jsx'),
      buildModule('./src/Button.stories.jsx', storiesEntry),
      buildModule(
        './src/Button.jsx',
        './src/Button.stories.jsx',
        './src/stories/components/index.js'
      ),
      buildModule('./src/Header.jsx', './src/Header.stories.jsx'),
      buildModule('./src/Header.stories.jsx', storiesEntry),
    ];
    const trace = (changedFiles: string[], changedDependencies: string[] = []) =>
      getDependentStoryFiles(
        getContext(),
        { modules },
        statsPath,
        changedFiles,
        changedDependencies
      );

    it('bails on a changed preview annotation outside the config dir', async () => {
      const result = await trace(['src/stories/components/index.js']);
      const {
        status,
        turboSnap: { bailReason, bailPath },
      } = result;
      expect({ status, bailReason, bailPath }).toEqual({
        status: 'bailed',
        bailReason: {
          changedStorybookFiles: ['src/stories/components/index.js'],
          bailSubreason: 'importsOfPreviewConfig',
        },
        bailPath: ['src/stories/components/index.js'],
      });
      expect(result.turboSnap.globs).not.toContain(projectAnnotations);
    });

    it('bails on a changed file imported by a story and a preview annotation', async () => {
      const result = await trace(['src/Button.jsx']);
      expect(result.status).toBe('bailed');
      expect(result.turboSnap.bailPath).toEqual([
        'src/Button.jsx',
        'src/stories/components/index.js',
      ]);
    });

    it('bails on a dependency of an addon preview', async () => {
      const result = await trace([], ['axe-core']);
      expect(result.status).toBe('bailed');
      expect(result.turboSnap.bailReason).toEqual({
        changedStorybookFiles: ['node_modules/@storybook/addon-a11y/dist/preview.js'],
        bailSubreason: 'importsOfPreviewConfig',
      });
      expect(result.turboSnap.bailPath).toEqual([
        'node_modules/axe-core/axe.js',
        'node_modules/@storybook/addon-a11y/dist/preview.js',
      ]);
    });

    it('bails on a dependency of the framework preview', async () => {
      const result = await trace([], ['react']);
      expect(result.status).toBe('bailed');
      expect(result.turboSnap.bailReason).toEqual({
        changedStorybookFiles: ['node_modules/@storybook/react/dist/entry-preview.js'],
        bailSubreason: 'importsOfPreviewConfig',
      });
    });

    it('still bails on the config dir preview with its usual reason', async () => {
      const result = await trace(['.storybook/preview.tsx']);
      expect(result.turboSnap.bailReason).toEqual({
        changedStorybookFiles: ['.storybook/preview.tsx'],
        bailSubreason: 'previewConfig',
      });
    });

    it('still traces a component only stories import', async () => {
      const result = await trace(['src/Header.jsx']);
      expect(result).toMatchObject({
        status: 'traced',
        onlyStoryFiles: { './src/Header.stories.jsx': ['src/Header.stories.jsx'] },
      });
    });

    it('does not bail on an untraced preview annotation', async () => {
      const result = await getDependentStoryFiles(
        getContext({ untraced: ['src/stories/components/**'] }),
        { modules },
        statsPath,
        ['src/Button.jsx']
      );
      expect(result).toMatchObject({
        status: 'traced',
        onlyStoryFiles: { './src/Button.stories.jsx': ['src/Button.stories.jsx'] },
      });
    });
  });
});
