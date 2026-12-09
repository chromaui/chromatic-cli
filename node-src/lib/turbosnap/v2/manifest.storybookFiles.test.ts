/* eslint-disable max-lines */
import { describe, expect, it } from 'vitest';

import { Stats } from '../../../types';
import { createFixture, syntheticAbsent } from './__fixtures__/manifestFixtures';
import { buildManifest, serializeManifest } from './manifest';
import { MissingStorybookConfigError } from './outOfGraphFiles';

describe('buildManifest storybookFiles', () => {
  // Two stories imported straight from the stories entry (Vite style). Button also imports moment,
  // a per-story dependency. The config entry imports `.storybook/preview.ts`, which imports a
  // helper — preview and its helper form the preview subtree that no story reaches.
  const buttonStory = '/repo/packages/ui/src/Button.stories.tsx';
  const headerStory = '/repo/packages/ui/src/Header.stories.tsx';
  const moment = '/repo/packages/ui/node_modules/moment/moment.js';
  const preview = '/repo/packages/ui/.storybook/preview.ts';
  const previewHelper = '/repo/packages/ui/.storybook/theme.ts';
  const configEntry = './storybook-config-entry.js';
  // A Storybook global: the framework's preview annotations are wired into the config entry
  // alongside preview.ts, so they are neither story-reachable nor in the preview subtree.
  const entryPreview = '/repo/packages/ui/node_modules/@storybook/react/dist/entry-preview.js';
  const reactDom = '/repo/packages/ui/node_modules/react-dom/index.js';

  const previewKey = 'preview';
  const globalsKey = 'storybookGlobals';

  function makeStats(): Stats {
    return {
      modules: [
        { id: 1, name: buttonStory, reasons: [{ moduleName: './storybook-stories.js' }] },
        { id: 2, name: headerStory, reasons: [{ moduleName: './storybook-stories.js' }] },
        { id: 3, name: moment, reasons: [{ moduleName: buttonStory }] },
        { id: 4, name: preview, reasons: [{ moduleName: configEntry }] },
        { id: 5, name: previewHelper, reasons: [{ moduleName: preview }] },
        { id: 6, name: entryPreview, reasons: [{ moduleName: configEntry }] },
        { id: 7, name: reactDom, reasons: [{ moduleName: entryPreview }] },
      ],
    };
  }

  const baseHashes = {
    [buttonStory]: 'S1',
    [headerStory]: 'S2',
    [moment]: 'M',
    [preview]: 'P',
    [previewHelper]: 'PT',
    [entryPreview]: 'EP',
    [reactDom]: 'RD',
  };

  it('keys the preview subtree under the `preview` category', async () => {
    const { input } = createFixture({ fileHashes: { ...baseHashes } });

    const manifest = await buildManifest(makeStats(), input);

    expect([...manifest.storybookConfigHashes.keys()]).toContain(previewKey);
  });

  it('rolls the globals into a single storybookGlobals entry', async () => {
    const { input } = createFixture({ fileHashes: { ...baseHashes } });

    const manifest = await buildManifest(makeStats(), input);

    expect([...manifest.storybookConfigHashes.keys()]).toContain(globalsKey);
  });

  it('changes the globals entry when a global file changes', async () => {
    const { disk, input } = createFixture({ fileHashes: { ...baseHashes } });
    const before = await buildManifest(makeStats(), input);

    // reactDom is reached only via the framework's preview annotations, so it lands in globals.
    disk.fileHashes = { ...baseHashes, [reactDom]: 'RD2' };
    const after = await buildManifest(makeStats(), input);

    expect(after.storybookConfigHashes.get(globalsKey)).not.toBe(
      before.storybookConfigHashes.get(globalsKey)
    );
  });

  it('changes the storybook hash when the preview config changes, leaving story hashes pure', async () => {
    const { disk, input } = createFixture({ fileHashes: { ...baseHashes } });
    const before = await buildManifest(makeStats(), input);

    disk.fileHashes = { ...baseHashes, [preview]: 'P2' };
    const after = await buildManifest(makeStats(), input);

    expect(after.storybookHash).not.toBe(before.storybookHash);
    // Pure per-story hashes: a config change must not perturb any individual story's hash. The
    // backend notices it via storybookHash and drills into storybookFiles instead.
    expect([...after.storyFileHashes]).toEqual([...before.storyFileHashes]);
  });

  it('changes the storybook hash when a global changes', async () => {
    const { disk, input } = createFixture({ fileHashes: { ...baseHashes } });
    const before = await buildManifest(makeStats(), input);

    disk.fileHashes = { ...baseHashes, [entryPreview]: 'EP2' };
    const after = await buildManifest(makeStats(), input);

    expect(after.storybookHash).not.toBe(before.storybookHash);
    expect([...after.storyFileHashes]).toEqual([...before.storyFileHashes]);
  });

  it('keeps a story-only dependency out of globals, scoping the change to that story', async () => {
    const { disk, input } = createFixture({ fileHashes: { ...baseHashes } });
    const before = await buildManifest(makeStats(), input);

    // moment lives only in Button's subtree, so it is story-reachable and must stay out of globals.
    disk.fileHashes = { ...baseHashes, [moment]: 'M2' };
    const after = await buildManifest(makeStats(), input);

    expect(after.storyFileHashes.get('./src/Button.stories.tsx')).not.toBe(
      before.storyFileHashes.get('./src/Button.stories.tsx')
    );
    expect(after.storyFileHashes.get('./src/Header.stories.tsx')).toBe(
      before.storyFileHashes.get('./src/Header.stories.tsx')
    );
    expect(after.storybookConfigHashes.get(globalsKey)).toBe(
      before.storybookConfigHashes.get(globalsKey)
    );
  });

  it('skips a gitignored preview config but keeps what it imports in the preview roll-up', async () => {
    // A generated preview.ts is skipped like any other gitignored project file, but its edges
    // survive, so the tracked helper it imports still moves the preview hash.
    const { disk, input } = createFixture({
      fileHashes: { ...baseHashes },
      isUntracked: (candidate) => candidate === preview,
    });
    const before = await buildManifest(makeStats(), input);

    disk.fileHashes = { ...baseHashes, [previewHelper]: 'PT2' };
    const after = await buildManifest(makeStats(), input);

    expect([...before.skippedFiles]).toEqual([['./.storybook/preview.ts', 'untracked']]);
    expect([...before.attribution.previewSubtree]).toEqual(['./.storybook/theme.ts']);
    expect(before.attribution.storybookGlobals.has('./.storybook/theme.ts')).toBe(false);
    expect(after.storybookConfigHashes.get(previewKey)).not.toBe(
      before.storybookConfigHashes.get(previewKey)
    );
  });

  it('leaves the preview hash alone when the gitignored preview itself changes', async () => {
    const { disk, input } = createFixture({
      fileHashes: { ...baseHashes },
      isUntracked: (candidate) => candidate === preview,
    });
    const before = await buildManifest(makeStats(), input);

    disk.fileHashes = { ...baseHashes, [preview]: 'P2' };
    const after = await buildManifest(makeStats(), input);

    expect(after.storybookConfigHashes.get(previewKey)).toBe(
      before.storybookConfigHashes.get(previewKey)
    );
    expect(after.storybookHash).toBe(before.storybookHash);
  });

  it('omits the preview entry when the untraced preview has nothing hashed beneath it', async () => {
    // An untraced file is a wall, so its subtree is just itself and there is nothing to roll up.
    const { input } = createFixture({ fileHashes: { ...baseHashes } });

    const manifest = await buildManifest(makeStats(), {
      ...input,
      untraced: ['**/.storybook/preview.ts'],
    });

    expect([...manifest.skippedFiles]).toEqual([['./.storybook/preview.ts', 'untraced']]);
    expect(manifest.storybookConfigHashes.has(previewKey)).toBe(false);
    expect(manifest.attribution.previewSubtree.size).toBe(0);
  });

  describe('a config dir file off the allowlist', () => {
    const fixture = '/repo/packages/ui/.storybook/fixture.ts';
    const mocks = '/repo/packages/ui/.storybook/mocks.json';
    const directories = {
      '/repo/packages/ui/.storybook': [
        'main.ts',
        'preview.ts',
        'theme.ts',
        'fixture.ts',
        'mocks.json',
      ],
    };
    const stats = (): Stats => ({
      modules: [
        ...makeStats().modules,
        { id: 8, name: fixture, reasons: [{ moduleName: buttonStory }] },
      ],
    });

    async function change(file: string) {
      const { disk, input } = createFixture({
        directories,
        fileHashes: { ...baseHashes, [fixture]: 'F1', [mocks]: 'J1' },
      });
      const before = await buildManifest(stats(), input);
      disk.fileHashes = { ...disk.fileHashes, [file]: 'changed' };
      const after = await buildManifest(stats(), input);
      return { before, after };
    }

    it('rolls up into the story that imports it, and not the config section', async () => {
      const { before, after } = await change(fixture);

      expect(after.outOfGraphFiles.storybookConfigFiles.has('./.storybook/fixture.ts')).toBe(false);
      expect(after.storyFileHashes.get('./src/Button.stories.tsx')).not.toBe(
        before.storyFileHashes.get('./src/Button.stories.tsx')
      );
      expect(after.storyFileHashes.get('./src/Header.stories.tsx')).toBe(
        before.storyFileHashes.get('./src/Header.stories.tsx')
      );
      expect(Object.fromEntries(after.storybookConfigHashes)).toEqual(
        Object.fromEntries(before.storybookConfigHashes)
      );
    });

    it('rolls up into the preview when the preview imports it', async () => {
      const { before, after } = await change(previewHelper);

      expect(after.storybookConfigHashes.get(previewKey)).not.toBe(
        before.storybookConfigHashes.get(previewKey)
      );
      expect(after.storybookConfigHashes.get('storybookConfigFiles')).toBe(
        before.storybookConfigHashes.get('storybookConfigFiles')
      );
    });

    it('moves no hash when nothing imports it', async () => {
      const { before, after } = await change(mocks);

      expect(after.storybookHash).toBe(before.storybookHash);
      expect(after.skippedFiles.has('./.storybook/mocks.json')).toBe(false);
    });
  });

  it('keeps a preview-subtree file out of globals although the config entry reaches it', async () => {
    // The globals walk reaches these files through the config entry, but the dedicated `preview`
    // roll-up already tracks them. They should not also be included in `storybookGlobals`.
    const { input } = createFixture({ fileHashes: { ...baseHashes } });

    const manifest = await buildManifest(makeStats(), input);

    expect(manifest.attribution.previewSubtree.has('./.storybook/theme.ts')).toBe(true);
    expect(manifest.attribution.storybookGlobals.has('./.storybook/theme.ts')).toBe(false);
  });

  it('moves the preview entry, not the globals entry, when a preview-subtree file changes', async () => {
    const { disk, input } = createFixture({ fileHashes: { ...baseHashes } });
    const before = await buildManifest(makeStats(), input);

    disk.fileHashes = { ...baseHashes, [previewHelper]: 'PT2' };
    const after = await buildManifest(makeStats(), input);

    expect(after.storybookConfigHashes.get(previewKey)).not.toBe(
      before.storybookConfigHashes.get(previewKey)
    );
    expect(after.storybookConfigHashes.get(globalsKey)).toBe(
      before.storybookConfigHashes.get(globalsKey)
    );
    // `storybookHash` includes the preview hash, so it still changes when the globals hash does not.
    expect(after.storybookHash).not.toBe(before.storybookHash);
  });

  it('omits the preview entry when the graph has no preview config', async () => {
    // Real case: a Storybook project with no `.storybook/preview.*` in its graph at all.
    const { input } = createFixture({ fileHashes: { [buttonStory]: 'S1' } });
    const manifest = await buildManifest(
      {
        modules: [
          { id: 1, name: buttonStory, reasons: [{ moduleName: './storybook-stories.js' }] },
        ],
      },
      input
    );

    expect([...manifest.storybookConfigHashes.keys()]).not.toContain(previewKey);
  });

  it('omits the globals entry when every global is synthetic', async () => {
    // The stories entry is the only non-story node here, and it has no file on disk, so there is
    // nothing real to put in globals and no empty entry should appear.
    const { input } = createFixture({
      isAbsent: (candidate) => candidate.includes('storybook-stories.js'),
      fileHashes: { [buttonStory]: 'S1' },
    });
    const manifest = await buildManifest(
      {
        modules: [
          { id: 1, name: buttonStory, reasons: [{ moduleName: './storybook-stories.js' }] },
        ],
      },
      input
    );

    // The version and config-file entries are unconditional, so they are the only keys left once
    // the globals entry is gone.
    expect([...manifest.storybookConfigHashes.keys()]).toEqual([
      'storybookVersion',
      'storybookConfigFiles',
    ]);
  });

  it('records the installed Storybook version as its own entry, verbatim rather than hashed', async () => {
    const { input } = createFixture({
      // The value is deliberately legible: the preview core runtime is served outside the module graph
      // on webpack and rspack, so a version is the only signal of a Storybook upgrade there, and
      // keeping it readable means the manifest itself says which Storybook produced the build.
      packageVersions: { storybook: '10.6.0-alpha.3' },
      fileHashes: { ...baseHashes },
    });

    const manifest = await buildManifest(makeStats(), input);

    expect(manifest.storybookConfigHashes.get('storybookVersion')).toBe('10.6.0-alpha.3');
  });

  it('changes the storybookHash when only the Storybook version changes', async () => {
    // A Storybook upgrade that touches no graph file must still force a recapture, which is the
    // whole point of the entry: on webpack and rspack no file hash can see it.
    const { disk, input } = createFixture({
      fileHashes: { ...baseHashes },
      packageVersions: { storybook: '9.1.19' },
    });
    const before = await buildManifest(makeStats(), input);

    disk.fileHashes = { ...baseHashes };
    disk.packageVersions = { storybook: '9.1.20' };
    const after = await buildManifest(makeStats(), input);

    expect(after.storybookHash).not.toBe(before.storybookHash);
    // Only the Storybook-wide gate moves; no individual story subtree changed.
    expect([...after.storyFileHashes]).toEqual([...before.storyFileHashes]);
  });

  it('produces identical storybookFiles and storybook hash when building the same stats twice', async () => {
    const { disk, input } = createFixture({ fileHashes: { ...baseHashes } });
    const first = await buildManifest(makeStats(), input);
    disk.fileHashes = { ...baseHashes };
    const second = await buildManifest(makeStats(), input);

    expect([...second.storybookConfigHashes]).toEqual([...first.storybookConfigHashes]);
    expect(second.storybookHash).toBe(first.storybookHash);
  });
});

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
    // eslint-disable-next-line unicorn/prefer-structured-clone
    expect(JSON.parse(JSON.stringify(serialized))).toEqual(serialized);
  });

  it('covers a preview.* the builder elided, which has no graph-rolled entry at all', async () => {
    const { disk, input } = fixtureWithAssets();
    // marketing-ui's preview.ts is 0 lines, so vite emits no module for it: v2 had no entry and
    // missed where v1 bails. Hashing the config dir off disk closes that unconditionally.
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

describe('buildManifest of a library the preview imports through its barrel', () => {
  // A global decorator imports Provider from a side-effect-free library barrel, and one story imports
  // Extra from the same barrel. rspack lists the barrel's edge to every member it keeps, so the
  // decorator reaches extra.js only while a story uses it. The decorator is either the preview or a
  // file the composition root loads, which lands in the globals.
  const storiesEntry = './storybook-stories.js';
  const configEntry = './storybook-config-entry.js';
  const buttonStory = '/repo/packages/ui/src/Button.stories.tsx';
  const extraStory = '/repo/packages/ui/src/Extra.stories.tsx';
  const preview = '/repo/packages/ui/.storybook/preview.ts';
  const globalDecorator = '/repo/packages/ui/src/decorators.ts';
  const library = '/repo/packages/ui/node_modules/@acme/ui';
  const barrel = `${library}/index.js`;
  const provider = `${library}/provider.js`;
  const extra = `${library}/extra.js`;
  const nestedDependency = `${library}/node_modules/nested/index.js`;

  function makeStats({
    withExtraStory,
    decorator = preview,
  }: {
    withExtraStory: boolean;
    decorator?: string;
  }): Stats {
    return {
      modules: [
        { id: 1, name: buttonStory, reasons: [{ moduleName: storiesEntry }] },
        { id: 2, name: decorator, reasons: [{ moduleName: configEntry }] },
        { id: 3, name: barrel, reasons: [{ moduleName: decorator }] },
        { id: 4, name: provider, reasons: [{ moduleName: barrel }, { moduleName: decorator }] },
        ...(withExtraStory
          ? [
              { id: 5, name: extraStory, reasons: [{ moduleName: storiesEntry }] },
              { id: 6, name: extra, reasons: [{ moduleName: barrel }, { moduleName: extraStory }] },
            ]
          : []),
      ],
    };
  }

  const baseHashes = {
    [buttonStory]: 'S1',
    [extraStory]: 'S2',
    [preview]: 'P',
    [globalDecorator]: 'D',
    [`${library}/package.json`]: 'PKG',
    [barrel]: 'I',
    [provider]: 'PR',
    [extra]: 'E',
    [nestedDependency]: 'N',
  };

  function fixture(untraced: string[] = []) {
    const fixture = createFixture({
      fileHashes: { ...baseHashes },
      isAbsent: syntheticAbsent,
      directories: {
        '/repo/packages/ui/.storybook': ['main.ts', 'preview.ts'],
        [library]: ['package.json', 'index.js', 'provider.js', 'extra.js', 'node_modules'],
        [`${library}/node_modules`]: ['nested'],
        [`${library}/node_modules/nested`]: ['index.js'],
      },
    });
    fixture.input.untraced = untraced;
    return fixture;
  }

  it.each([
    ['preview', 'previewSubtree', preview],
    ['storybookGlobals', 'storybookGlobals', globalDecorator],
  ] as const)(
    'leaves the %s hash alone when a story stops using another export of the library',
    async (key, attributionSet, decorator) => {
      const { input } = fixture();

      const before = await buildManifest(makeStats({ withExtraStory: true, decorator }), input);
      const after = await buildManifest(makeStats({ withExtraStory: false, decorator }), input);

      expect(before.attribution[attributionSet]).toContain('./node_modules/@acme/ui/extra.js');
      expect(after.attribution[attributionSet]).not.toContain('./node_modules/@acme/ui/extra.js');
      expect(after.storybookConfigHashes.get(key)).toBe(before.storybookConfigHashes.get(key));
    }
  );

  it('moves the preview hash when a library file the bundle left out changes', async () => {
    const { disk, input } = fixture();
    const before = await buildManifest(makeStats({ withExtraStory: false }), input);

    disk.fileHashes = { ...baseHashes, [extra]: 'E2' };
    const after = await buildManifest(makeStats({ withExtraStory: false }), input);

    expect(after.storybookConfigHashes.get('preview')).not.toBe(
      before.storybookConfigHashes.get('preview')
    );
  });

  it('leaves the preview hash alone when a nested package or an untraced file of the library changes', async () => {
    const { disk, input } = fixture(['packages/ui/node_modules/@acme/ui/extra.js']);
    const before = await buildManifest(makeStats({ withExtraStory: false }), input);

    disk.fileHashes = { ...baseHashes, [extra]: 'E2', [nestedDependency]: 'N2' };
    const after = await buildManifest(makeStats({ withExtraStory: false }), input);

    expect(after.storybookConfigHashes.get('preview')).toBe(
      before.storybookConfigHashes.get('preview')
    );
  });
});
