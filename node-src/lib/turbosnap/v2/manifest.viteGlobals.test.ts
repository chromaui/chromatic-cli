import { describe, expect, it } from 'vitest';

import { Stats } from '../../../types';
import { createFixture } from './__fixtures__/manifestFixtures';
import { buildManifest } from './manifest';

describe('buildManifest globals through a Vite composition root', () => {
  // Storybook 8 and 9 load preview annotations from Vite's generated app module instead of a config
  // entry. The app module is synthetic, but it serves the same purpose: everything it reaches is
  // loaded for every story. This fixture also checks that an annotation remains global when a story
  // imports it directly.
  const viteApp = '/virtual:/@storybook/builder-vite/vite-app.js';
  const storiesEntry = '/virtual:/@storybook/builder-vite/storybook-stories.js';
  const story = '/repo/packages/ui/src/Button.stories.tsx';
  const annotation = '/repo/packages/ui/node_modules/@storybook/react/dist/entry-preview.mjs';
  const annotationRuntime = '/repo/packages/ui/node_modules/@storybook/react/dist/chunk-abc.mjs';
  const storyOnlyHelper = '/repo/packages/ui/src/format.ts';

  const stats: Stats = {
    modules: [
      { id: 1, name: story, reasons: [{ moduleName: storiesEntry }] },
      {
        id: 2,
        name: annotation,
        reasons: [{ moduleName: viteApp }, { moduleName: story }],
      },
      { id: 3, name: annotationRuntime, reasons: [{ moduleName: annotation }] },
      { id: 4, name: storyOnlyHelper, reasons: [{ moduleName: story }] },
    ],
  };

  const hashes = {
    [story]: 'S',
    [annotation]: 'A',
    [annotationRuntime]: 'AR',
    [storyOnlyHelper]: 'F',
  };

  it('keeps an annotation a story also imports, and its runtime, in globals', async () => {
    const { input } = createFixture({ fileHashes: { ...hashes } });

    const { attribution } = await buildManifest(stats, input);

    expect([...attribution.storybookGlobals].sort()).toEqual([
      './node_modules/@storybook/react/dist/chunk-abc.mjs',
      './node_modules/@storybook/react/dist/entry-preview.mjs',
    ]);
    expect(
      attribution.storyReachable.has('./node_modules/@storybook/react/dist/entry-preview.mjs')
    ).toBe(true);
    // `format.ts` is imported only by the story, so it must not become global.
    expect(attribution.storybookGlobals.has('./src/format.ts')).toBe(false);
  });

  it('moves the globals digest when the annotation runtime changes', async () => {
    const { disk, input } = createFixture({ fileHashes: { ...hashes } });
    const before = await buildManifest(stats, input);

    disk.fileHashes = { ...hashes, [annotationRuntime]: 'AR2' };
    const after = await buildManifest(stats, input);

    expect(after.storybookConfigHashes.get('storybookGlobals')).not.toBe(
      before.storybookConfigHashes.get('storybookGlobals')
    );
  });

  it('still falls back to disconnected real files when no root reaches them', async () => {
    // Some Vite stats omit the composition edge. The fallback treats a hashed file as global when
    // it belongs to neither a story subtree nor the preview subtree.
    const orphan = '/repo/packages/ui/node_modules/storybook/dist/preview/runtime.js';
    const { input } = createFixture({ fileHashes: { ...hashes, [orphan]: 'O' } });

    const { attribution } = await buildManifest(
      { modules: [...stats.modules, { id: 5, name: orphan, reasons: [] }] },
      input
    );

    expect(
      attribution.storybookGlobals.has('./node_modules/storybook/dist/preview/runtime.js')
    ).toBe(true);
  });
});

describe('buildManifest globals through the Storybook 10 Vite annotations module', () => {
  // Since Storybook 10.3.0, Vite loads annotations through `project-annotations` instead of
  // directly from the app module. The globals walk must follow this extra hop while still stopping
  // before the app module's story-discovery branch.
  const viteApp = '/virtual:/@storybook/builder-vite/vite-app.js';
  const annotationsModule = '/virtual:/@storybook/builder-vite/project-annotations.js';
  const storiesEntry = '/virtual:/@storybook/builder-vite/storybook-stories.js';
  const importingStory = '/repo/packages/ui/src/Button.stories.tsx';
  const otherStory = '/repo/packages/ui/src/Badge.stories.tsx';
  const component = '/repo/packages/ui/src/Button.tsx';
  const addonAnnotation = '/repo/packages/ui/local-addon/preview.js';
  const addonRuntime = '/repo/packages/ui/local-addon/runtime.js';

  const stats: Stats = {
    modules: [
      { id: 1, name: annotationsModule, reasons: [{ moduleName: viteApp }] },
      { id: 2, name: storiesEntry, reasons: [{ moduleName: viteApp }] },
      { id: 3, name: importingStory, reasons: [{ moduleName: storiesEntry }] },
      { id: 4, name: otherStory, reasons: [{ moduleName: storiesEntry }] },
      { id: 5, name: component, reasons: [{ moduleName: importingStory }] },
      {
        id: 6,
        name: addonAnnotation,
        reasons: [{ moduleName: annotationsModule }, { moduleName: importingStory }],
      },
      {
        id: 7,
        name: addonRuntime,
        reasons: [{ moduleName: addonAnnotation }, { moduleName: importingStory }],
      },
    ],
  };

  const hashes = {
    [importingStory]: 'S1',
    [otherStory]: 'S2',
    [component]: 'C',
    [addonAnnotation]: 'A',
    [addonRuntime]: 'R',
  };

  it('reaches the annotations through the extra hop and leaves story code alone', async () => {
    const { input } = createFixture({ fileHashes: { ...hashes } });

    const { attribution } = await buildManifest(stats, input);

    expect([...attribution.storybookGlobals].sort()).toEqual([
      './local-addon/preview.js',
      './local-addon/runtime.js',
    ]);
    expect(attribution.storybookGlobals.has('./src/Button.tsx')).toBe(false);
    expect(attribution.storyReachable.has('./src/Button.tsx')).toBe(true);
  });

  it('moves the globals digest when the addon runtime changes, leaving other stories untouched', async () => {
    const { disk, input } = createFixture({ fileHashes: { ...hashes } });
    const before = await buildManifest(stats, input);

    disk.fileHashes = { ...hashes, [addonRuntime]: 'R2' };
    const after = await buildManifest(stats, input);

    expect(after.storybookConfigHashes.get('storybookGlobals')).not.toBe(
      before.storybookConfigHashes.get('storybookGlobals')
    );
    expect(after.storyFileHashes.get('./src/Badge.stories.tsx')).toBe(
      before.storyFileHashes.get('./src/Badge.stories.tsx')
    );
  });
});
