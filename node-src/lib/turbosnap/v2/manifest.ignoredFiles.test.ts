import { describe, expect, it } from 'vitest';

import { Stats } from '../../../types';
import { createFixture, syntheticAbsent } from './__fixtures__/manifestFixtures';
import { buildManifest } from './manifest';

describe('buildManifest attribution of files git ignores', () => {
  // One generated file in each hashing home: imported by a story, by the preview config, and only by
  // the builder's config entry (a synthetic globals root, so the globals walk is its only way in).
  const story = '/repo/packages/ui/src/Button.stories.tsx';
  const preview = '/repo/packages/ui/.storybook/preview.ts';
  const storyData = '/repo/packages/ui/src/generated/story-data.json';
  const previewData = '/repo/packages/ui/src/generated/preview-data.json';
  const globalData = '/repo/packages/ui/src/generated/global-data.json';
  const configEntry = './storybook-config-entry.js';

  const stats: Stats = {
    modules: [
      { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
      { id: 2, name: storyData, reasons: [{ moduleName: story }] },
      { id: 3, name: preview, reasons: [{ moduleName: configEntry }] },
      { id: 4, name: previewData, reasons: [{ moduleName: preview }] },
      { id: 5, name: globalData, reasons: [{ moduleName: configEntry }] },
    ],
  };

  function fixture() {
    return createFixture({
      fileHashes: { [story]: 'S', [preview]: 'P' },
      isAbsent: syntheticAbsent,
      isUntracked: (candidate) => candidate.includes('generated'),
    });
  }

  it('lands a skipped file in no hashing home, whichever one reaches it', async () => {
    const manifest = await buildManifest(stats, fixture().input);

    // The walks did reach the skipped files: their importers are home, with the edges intact.
    expect(
      manifest.files
        .get('./src/Button.stories.tsx')
        ?.dependencies.has('./src/generated/story-data.json')
    ).toBe(true);
    expect(manifest.attribution.storyReachable.has('./src/Button.stories.tsx')).toBe(true);
    expect(manifest.attribution.previewSubtree.has('./.storybook/preview.ts')).toBe(true);

    expect(manifest.attribution.storyReachable.has('./src/generated/story-data.json')).toBe(false);
    expect(manifest.attribution.previewSubtree.has('./src/generated/preview-data.json')).toBe(
      false
    );
    expect(manifest.attribution.storybookGlobals.has('./src/generated/global-data.json')).toBe(
      false
    );
    expect([...manifest.skippedFiles.keys()].sort()).toEqual([
      './src/generated/global-data.json',
      './src/generated/preview-data.json',
      './src/generated/story-data.json',
    ]);
  });

  it('leaves every roll-up alone when the skipped files leave the graph', async () => {
    const { input } = fixture();
    const before = await buildManifest(stats, input);
    const after = await buildManifest(
      {
        modules: stats.modules.filter(
          (module) => ![storyData, previewData, globalData].includes(module.name)
        ),
      },
      input
    );

    expect(after.storybookHash).toBe(before.storybookHash);
    expect([...after.storyFileHashes]).toEqual([...before.storyFileHashes]);
    expect([...after.storybookConfigHashes]).toEqual([...before.storybookConfigHashes]);
  });
});

describe('buildManifest of files build tools generate under node_modules', () => {
  // An rsbuild-style project: module federation writes a content-hashed entry under
  // `node_modules/.federation` that no story reaches. Git ignores all of `node_modules`.
  const storiesEntry = './node_modules/.cache/storybook-rsbuild-builder/storybook-stories.js';
  const configEntry = './node_modules/.cache/storybook-rsbuild-builder/storybook-config-entry.js';
  const story = '/repo/packages/ui/src/Button.stories.tsx';
  const preview = '/repo/packages/ui/.storybook/preview.ts';
  const entryPreview = '/repo/packages/ui/node_modules/@storybook/react/dist/entry-preview.js';
  const reactDom =
    '/repo/packages/ui/node_modules/.pnpm/react-dom@19.0.0/node_modules/react-dom/index.js';

  function makeStats(federationEntry: string): Stats {
    return {
      modules: [
        { id: 1, name: storiesEntry, reasons: [{ moduleName: configEntry }] },
        { id: 2, name: configEntry, reasons: [] },
        { id: 3, name: story, reasons: [{ moduleName: storiesEntry }] },
        { id: 4, name: preview, reasons: [{ moduleName: configEntry }] },
        { id: 5, name: entryPreview, reasons: [{ moduleName: configEntry }] },
        { id: 6, name: reactDom, reasons: [{ moduleName: entryPreview }] },
        { id: 7, name: federationEntry, reasons: [] },
      ],
    };
  }

  const firstEntry = './node_modules/.federation/entry.3f2a1b.js';
  const secondEntry = './node_modules/.federation/entry.9c8d7e.js';
  const baseHashes = {
    [`/repo/packages/ui/${storiesEntry.slice(2)}`]: 'SE',
    [`/repo/packages/ui/${configEntry.slice(2)}`]: 'CE',
    [story]: 'S',
    [preview]: 'P',
    [entryPreview]: 'EP',
    [reactDom]: 'RD',
    [`/repo/packages/ui/${firstEntry.slice(2)}`]: 'F1',
    [`/repo/packages/ui/${secondEntry.slice(2)}`]: 'F2',
  };

  function fixture() {
    return createFixture({
      fileHashes: { ...baseHashes },
      isUntracked: (candidate) => candidate.includes('/node_modules/'),
    });
  }

  it('leaves the Storybook-wide hashes alone when the federation entry is renamed and rewritten', async () => {
    const { input } = fixture();

    const before = await buildManifest(makeStats(firstEntry), input);
    const after = await buildManifest(makeStats(secondEntry), input);

    expect([...after.storybookConfigHashes]).toEqual([...before.storybookConfigHashes]);
    expect(after.storybookHash).toBe(before.storybookHash);
    expect(after.skippedFiles.get(secondEntry)).toBe('untracked');
  });

  it('moves the globals hash when an installed package changes, though git ignores it too', async () => {
    const { disk, input } = fixture();
    const before = await buildManifest(makeStats(firstEntry), input);

    disk.fileHashes = { ...baseHashes, [reactDom]: 'RD2' };
    const after = await buildManifest(makeStats(firstEntry), input);

    expect(after.storybookConfigHashes.get('storybookGlobals')).not.toBe(
      before.storybookConfigHashes.get('storybookGlobals')
    );
  });
});
