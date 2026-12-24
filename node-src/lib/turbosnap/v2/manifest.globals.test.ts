import { describe, expect, it } from 'vitest';

import { Stats } from '../../../types';
import { createFixture, syntheticAbsent } from './__fixtures__/manifestFixtures';
import { buildManifest } from './manifest';

describe('buildManifest globals closure on a webpack-shaped graph', () => {
  // The builder's generated entries are not files on disk, so nothing seeds the walk from them. The
  // framework's preview runtime is a real file that no story reaches, so it is a seed, and it imports
  // the React runtime that every story also imports. A React upgrade must move the globals digest.
  const story = '/repo/packages/ui/src/lib/Button/Button.stories.tsx';
  const impl = '/repo/packages/ui/src/lib/Button/Button.tsx';
  const preview = '/repo/packages/ui/.storybook/preview.ts';
  const decorator = '/repo/packages/ui/.storybook/decorator.ts';
  const entryPreview = '/repo/packages/ui/node_modules/@storybook/react/dist/entry-preview.js';
  const react = '/repo/packages/ui/node_modules/react/index.js';
  const configEntry = './storybook-config-entry.js';
  const glob = './src/lib/ lazy namespace object';
  const globalsKey = 'storybookGlobals';

  const stats: Stats = {
    modules: [
      { id: 1, name: glob, reasons: [{ moduleName: './storybook-stories.js' }] },
      { id: 2, name: story, reasons: [{ moduleName: glob }] },
      { id: 3, name: impl, reasons: [{ moduleName: story }] },
      { id: 4, name: react, reasons: [{ moduleName: impl }, { moduleName: entryPreview }] },
      { id: 5, name: preview, reasons: [{ moduleName: configEntry }] },
      { id: 6, name: decorator, reasons: [{ moduleName: preview }] },
      { id: 7, name: entryPreview, reasons: [{ moduleName: configEntry }] },
    ],
  };
  const hashes = {
    [story]: 'S',
    [impl]: 'B',
    [preview]: 'P',
    [decorator]: 'D',
    [entryPreview]: 'EP',
    [react]: 'R',
  };

  it('puts the React runtime in both the story subtree and globals', async () => {
    const { disk, input } = createFixture({ isAbsent: syntheticAbsent });
    disk.fileHashes = { ...hashes };

    const { attribution } = await buildManifest(stats, input);

    expect(attribution.storyReachable.has('./node_modules/react/index.js')).toBe(true);
    expect([...attribution.storybookGlobals].sort()).toEqual([
      './node_modules/@storybook/react/dist/entry-preview.js',
      './node_modules/react/index.js',
    ]);
  });

  it('moves the globals digest when the React runtime changes', async () => {
    const { disk, input } = createFixture({ isAbsent: syntheticAbsent });
    disk.fileHashes = { ...hashes };
    const before = await buildManifest(stats, input);
    disk.fileHashes = { ...hashes, [react]: 'R2' };
    const after = await buildManifest(stats, input);

    expect(after.storybookConfigHashes.get(globalsKey)).not.toBe(
      before.storybookConfigHashes.get(globalsKey)
    );
  });

  it('keeps the preview subtree and the story implementation out of globals', async () => {
    const { disk, input } = createFixture({ isAbsent: syntheticAbsent });
    disk.fileHashes = { ...hashes };

    const { attribution } = await buildManifest(stats, input);

    expect(attribution.storybookGlobals.has('./.storybook/preview.ts')).toBe(false);
    expect(attribution.storybookGlobals.has('./.storybook/decorator.ts')).toBe(false);
    expect(attribution.storybookGlobals.has('./src/lib/Button/Button.tsx')).toBe(false);
  });
});

describe('buildManifest globals through the builder config entry', () => {
  // Webpack and Rspack use a generated config entry to load preview annotations for every story.
  // Because that entry has no file on disk, the stats reader recognizes its name and supplies it as
  // a global root. These tests cover both cases: a story imports the addon annotation directly, or
  // only the config entry imports it. The addon must remain global in either case so all stories
  // are retested when its runtime changes.
  const configEntry = './storybook-config-entry.js';
  const glob = './src/ lazy namespace object';
  const importingStory = '/repo/packages/ui/src/Button.stories.tsx';
  const otherStory = '/repo/packages/ui/src/Badge.stories.tsx';
  const addonAnnotation = '/repo/packages/ui/local-addon/preview.js';
  const addonRuntime = '/repo/packages/ui/local-addon/runtime.js';
  const storyOnlyHelper = '/repo/packages/ui/src/format.ts';

  function makeStats(storyImportsAddon: boolean): Stats {
    return {
      modules: [
        { id: 1, name: glob, reasons: [{ moduleName: './storybook-stories.js' }] },
        { id: 2, name: importingStory, reasons: [{ moduleName: glob }] },
        { id: 3, name: otherStory, reasons: [{ moduleName: glob }] },
        {
          id: 4,
          name: addonAnnotation,
          reasons: storyImportsAddon
            ? [{ moduleName: configEntry }, { moduleName: importingStory }]
            : [{ moduleName: configEntry }],
        },
        { id: 5, name: addonRuntime, reasons: [{ moduleName: addonAnnotation }] },
        { id: 6, name: storyOnlyHelper, reasons: [{ moduleName: importingStory }] },
      ],
    };
  }

  const hashes = {
    [importingStory]: 'S1',
    [otherStory]: 'S2',
    [addonAnnotation]: 'A',
    [addonRuntime]: 'R',
    [storyOnlyHelper]: 'F',
  };

  it.each([
    ['the story does not import the addon entry', false],
    ['the story imports the addon entry', true],
  ])('keeps the addon annotation and its runtime global when %s', async (_, storyImportsAddon) => {
    const { input } = createFixture({ isAbsent: syntheticAbsent, fileHashes: { ...hashes } });

    const { attribution } = await buildManifest(makeStats(storyImportsAddon), input);

    expect([...attribution.storybookGlobals].sort()).toEqual([
      './local-addon/preview.js',
      './local-addon/runtime.js',
    ]);
    // `format.ts` is imported only by the story, so it must not become global.
    expect(attribution.storybookGlobals.has('./src/format.ts')).toBe(false);
    expect(attribution.storyReachable.has('./src/format.ts')).toBe(true);
  });

  it.each([
    ['the story does not import the addon entry', false],
    ['the story imports the addon entry', true],
  ])(
    'moves the globals digest when the addon runtime changes and %s',
    async (_, storyImportsAddon) => {
      const { disk, input } = createFixture({
        isAbsent: syntheticAbsent,
        fileHashes: { ...hashes },
      });
      const stats = makeStats(storyImportsAddon);
      const before = await buildManifest(stats, input);

      disk.fileHashes = { ...hashes, [addonRuntime]: 'R2' };
      const after = await buildManifest(stats, input);

      expect(after.storybookConfigHashes.get('storybookGlobals')).not.toBe(
        before.storybookConfigHashes.get('storybookGlobals')
      );
      // Badge does not import the addon, so its story hash stays the same. The changed globals hash
      // is what ensures Badge is retested.
      expect(after.storyFileHashes.get('./src/Badge.stories.tsx')).toBe(
        before.storyFileHashes.get('./src/Badge.stories.tsx')
      );
    }
  );

  it('moves the importing story hash as well, only when that story imports the addon', async () => {
    const overlapping = createFixture({ isAbsent: syntheticAbsent, fileHashes: { ...hashes } });
    const separate = createFixture({ isAbsent: syntheticAbsent, fileHashes: { ...hashes } });
    const changed = { ...hashes, [addonRuntime]: 'R2' };

    const beforeOverlap = await buildManifest(makeStats(true), overlapping.input);
    overlapping.disk.fileHashes = { ...changed };
    const afterOverlap = await buildManifest(makeStats(true), overlapping.input);

    const beforeSeparate = await buildManifest(makeStats(false), separate.input);
    separate.disk.fileHashes = { ...changed };
    const afterSeparate = await buildManifest(makeStats(false), separate.input);

    const story = './src/Button.stories.tsx';
    expect(afterOverlap.storyFileHashes.get(story)).not.toBe(
      beforeOverlap.storyFileHashes.get(story)
    );
    expect(afterSeparate.storyFileHashes.get(story)).toBe(
      beforeSeparate.storyFileHashes.get(story)
    );
  });

  it('keeps the generated config entry out of every attribution set', async () => {
    const { input } = createFixture({ isAbsent: syntheticAbsent, fileHashes: { ...hashes } });

    const { attribution } = await buildManifest(makeStats(true), input);

    const all = [
      ...attribution.storyReachable,
      ...attribution.previewSubtree,
      ...attribution.storybookGlobals,
    ];
    expect(all.some((filePath) => filePath.includes('storybook-config-entry'))).toBe(false);
    expect(all.some((filePath) => filePath.includes('lazy'))).toBe(false);
  });

  it('covers every hashed file with at least one attribution home', async () => {
    const { input } = createFixture({ isAbsent: syntheticAbsent, fileHashes: { ...hashes } });

    const manifest = await buildManifest(makeStats(true), input);
    const { storyReachable, previewSubtree, storybookGlobals } = manifest.attribution;
    const attributed = new Set([...storyReachable, ...previewSubtree, ...storybookGlobals]);

    // Attribution sets may overlap, but their union must contain every hashed file.
    expect([...attributed].sort()).toEqual(
      [...manifest.files]
        .filter(([, file]) => file.hash !== '')
        .map(([filePath]) => filePath)
        .sort()
    );
  });

  it('does not enter a story subtree through the entry that discovers stories', async () => {
    // The config entry also imports the story-discovery glob. The globals walk must stop at story
    // files; otherwise every story dependency would be incorrectly classified as global.
    const component = '/repo/packages/ui/src/Button.tsx';
    const { input } = createFixture({
      isAbsent: syntheticAbsent,
      fileHashes: { ...hashes, [component]: 'C' },
    });
    const stats = makeStats(true);
    stats.modules.push({ id: 7, name: component, reasons: [{ moduleName: importingStory }] });
    stats.modules[0].reasons = [{ moduleName: configEntry }];

    const { attribution } = await buildManifest(stats, input);

    expect(attribution.storybookGlobals.has('./src/Button.tsx')).toBe(false);
    expect(attribution.storybookGlobals.has('./src/Button.stories.tsx')).toBe(false);
    expect(attribution.storyReachable.has('./src/Button.tsx')).toBe(true);
  });
  it.each([
    ['the story does not import the addon', false],
    ['the story imports the addon', true],
  ])(
    'keeps a runtime upgrade global when the story imports the runtime directly and %s',
    async (_, storyImportsAddon) => {
      // The story imports the runtime itself, not only through the addon. The runtime is
      // story-reachable either way, so only the walk from the config entry keeps it global.
      const runtime = '/repo/packages/ui/node_modules/example-runtime/index.js';
      const stats: Stats = {
        modules: [
          { id: 1, name: glob, reasons: [{ moduleName: './storybook-stories.js' }] },
          { id: 2, name: importingStory, reasons: [{ moduleName: glob }] },
          { id: 3, name: otherStory, reasons: [{ moduleName: glob }] },
          {
            id: 4,
            name: addonAnnotation,
            reasons: storyImportsAddon
              ? [{ moduleName: configEntry }, { moduleName: importingStory }]
              : [{ moduleName: configEntry }],
          },
          {
            id: 5,
            name: runtime,
            reasons: [{ moduleName: addonAnnotation }, { moduleName: importingStory }],
          },
        ],
      };
      const runtimeHashes = {
        [importingStory]: 'S1',
        [otherStory]: 'S2',
        [addonAnnotation]: 'A',
        [runtime]: 'R1',
      };
      const { disk, input } = createFixture({
        isAbsent: syntheticAbsent,
        fileHashes: { ...runtimeHashes },
      });
      const before = await buildManifest(stats, input);

      disk.fileHashes = { ...runtimeHashes, [runtime]: 'R2' };
      const after = await buildManifest(stats, input);

      expect(after.storyFileHashes.get('./src/Button.stories.tsx')).not.toBe(
        before.storyFileHashes.get('./src/Button.stories.tsx')
      );
      expect(after.storyFileHashes.get('./src/Badge.stories.tsx')).toBe(
        before.storyFileHashes.get('./src/Badge.stories.tsx')
      );
      expect(after.storybookConfigHashes.get('storybookGlobals')).not.toBe(
        before.storybookConfigHashes.get('storybookGlobals')
      );
    }
  );
});
