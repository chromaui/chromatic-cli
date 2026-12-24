import { describe, expect, it } from 'vitest';

import { Stats } from '../../../types';
import { createFixture } from './__fixtures__/manifestFixtures';
import { buildManifest, serializeManifest } from './manifest';
import { MissingStorybookConfigError } from './outOfGraphFiles';

describe('buildManifest out-of-graph inputs', () => {
  const story = '/repo/packages/ui/src/Button.stories.tsx';
  const mainConfig = '/repo/packages/ui/.storybook/main.ts';
  const staticAsset = '/repo/packages/ui/.storybook/static/mockServiceWorker.js';

  const stats: Stats = {
    modules: [{ id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] }],
  };

  function fixtureWithAssets() {
    return createFixture({
      directories: {
        '/repo/packages/ui/.storybook': ['main.ts', 'static'],
        '/repo/packages/ui/.storybook/static': ['mockServiceWorker.js'],
      },
      fileHashes: { [story]: 'S', [mainConfig]: 'M', [staticAsset]: 'A' },
    });
  }

  it('reports a config directory without a main config before looking for Storybook in it', async () => {
    // A wrong config directory also has no Storybook install to resolve from. The missing main
    // config is the cause the user can act on, so it is the error that surfaces.
    const { input } = createFixture({ directories: {}, packageVersions: {} });

    await expect(buildManifest(stats, input)).rejects.toBeInstanceOf(MissingStorybookConfigError);
  });

  it('emits a synthetic entry per out-of-graph section', async () => {
    const { input } = fixtureWithAssets();
    const manifest = await buildManifest(stats, input);

    expect([...manifest.storybookConfigHashes.keys()]).toContain('storybookConfigFiles');
    expect([...manifest.storybookConfigHashes.keys()]).toContain('staticFiles');
  });

  it('moves the storybook hash when main.ts changes, leaving story hashes untouched', async () => {
    const { disk, input } = fixtureWithAssets();
    const before = await buildManifest(stats, input);

    disk.fileHashes = { ...disk.fileHashes, [mainConfig]: 'M2' };
    const after = await buildManifest(stats, input);

    // This is the v1-parity regression the mechanism exists to close: v1 bails on any configDir
    // edit, while v2 previously produced a byte-identical manifest.
    expect(after.storybookHash).not.toBe(before.storybookHash);
    expect(after.storyFileHashes).toEqual(before.storyFileHashes);
  });

  it('moves the storybook hash when a static asset changes', async () => {
    const { disk, input } = fixtureWithAssets();
    const before = await buildManifest(stats, input);

    disk.fileHashes = { ...disk.fileHashes, [staticAsset]: 'A2' };
    const after = await buildManifest(stats, input);

    expect(after.storybookHash).not.toBe(before.storybookHash);
  });

  it('moves the storybook hash when a static asset is renamed without changing its bytes', async () => {
    const { disk, input } = fixtureWithAssets();
    const before = await buildManifest(stats, input);

    // Static assets are served by URL, so the same bytes at a new path render differently. A
    // content-only roll-up left both `staticFiles` and the storybook hash byte-identical here.
    disk.directories = {
      '/repo/packages/ui/.storybook': ['main.ts', 'static'],
      '/repo/packages/ui/.storybook/static': ['sw.js'],
    };
    const renamed = '/repo/packages/ui/.storybook/static/sw.js';
    disk.fileHashes = { [story]: 'S', [mainConfig]: 'M', [renamed]: 'A' };
    const after = await buildManifest(stats, input);

    expect(after.storybookHash).not.toBe(before.storybookHash);
  });

  it('moves the storybook hash when two static assets swap contents', async () => {
    const { disk, input } = fixtureWithAssets();
    disk.directories = {
      '/repo/packages/ui/.storybook': ['main.ts', 'static'],
      '/repo/packages/ui/.storybook/static': ['a.png', 'b.png'],
    };
    const [a, b] = [
      '/repo/packages/ui/.storybook/static/a.png',
      '/repo/packages/ui/.storybook/static/b.png',
    ];
    disk.fileHashes = { [story]: 'S', [mainConfig]: 'M', [a]: 'A', [b]: 'B' };
    const before = await buildManifest(stats, input);

    // The multiset of contents is unchanged, so only path-sensitive hashing sees this.
    disk.fileHashes = { [story]: 'S', [mainConfig]: 'M', [a]: 'B', [b]: 'A' };
    const after = await buildManifest(stats, input);

    expect(after.storybookHash).not.toBe(before.storybookHash);
  });

  it('keeps out-of-graph files out of files and attribution, so they miss the globals roll-up', async () => {
    const { input } = fixtureWithAssets();
    const manifest = await buildManifest(stats, input);

    // The globals seed is defined by absence from storyReachable/previewSubtree, which these satisfy by
    // construction — entering `files` would double-hash them into `storybookGlobals`.
    expect(manifest.files.has('./.storybook/main.ts')).toBe(false);
    expect(manifest.attribution.storybookGlobals.has('./.storybook/main.ts')).toBe(false);
    expect(
      manifest.attribution.storybookGlobals.has('./.storybook/static/mockServiceWorker.js')
    ).toBe(false);
  });

  it('serializes the per-file detail sections for the debug view', async () => {
    const { input } = fixtureWithAssets();
    const serialized = serializeManifest(await buildManifest(stats, input));

    // The static dir is nested in the config dir, but the asset isn't a config file.
    expect(serialized.storybookConfigFiles).toEqual({ './.storybook/main.ts': 'M' });
    expect(serialized.staticFiles).toEqual({
      './.storybook/static/mockServiceWorker.js': 'A',
    });
    // eslint-disable-next-line unicorn/prefer-structured-clone -- the point is a JSON round trip, as in the written file, which drops Maps and Sets that structuredClone keeps
    expect(JSON.parse(JSON.stringify(serialized))).toEqual(serialized);
  });

  it('covers a preview.* the builder elided, which has no graph-rolled entry at all', async () => {
    const { disk, input } = fixtureWithAssets();
    // When the builder leaves preview.ts out of the stats, the graph never sees it, while v1 bails
    // on any edit to it. Hashing the config dir off disk covers it either way.
    disk.directories = { '/repo/packages/ui/.storybook': ['main.ts', 'preview.ts'] };
    const preview = '/repo/packages/ui/.storybook/preview.ts';
    disk.fileHashes = { [story]: 'S', [mainConfig]: 'M', [preview]: 'P1' };
    const before = await buildManifest(stats, input);
    expect(before.storybookConfigHashes.has('preview')).toBe(false);

    disk.fileHashes = { ...disk.fileHashes, [preview]: 'P2' };
    const after = await buildManifest(stats, input);

    expect(after.storybookHash).not.toBe(before.storybookHash);
  });
});
