import { describe, expect, it } from 'vitest';

import { Stats } from '../../../types';
import { createFixture } from './__fixtures__/manifestFixtures';
import { buildManifest } from './manifest';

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
    // A config change must not move any story's hash. The Index sees it through
    // storybookConfigHashes instead.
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

  it('keeps what a preview annotation loaded through a match resource imports in the globals', async () => {
    // The annotation is off disk only because its match resource's alias file doesn't exist; it is
    // no require-context, so the palette it imports is a global, not a story.
    const alias = '/repo/packages/ui/src/annotation-alias.js';
    const annotation = `${alias}!=!/repo/packages/ui/src/annotation.js`;
    const palette = '/repo/packages/ui/src/palette.js';
    const stats = makeStats();
    stats.modules.push(
      { id: 8, name: annotation, nameForCondition: alias, reasons: [{ moduleName: configEntry }] },
      { id: 9, name: palette, reasons: [{ moduleName: annotation }] }
    );
    const { disk, input } = createFixture({
      fileHashes: { ...baseHashes, [palette]: 'PA' },
      isAbsent: (absolutePath) => absolutePath === alias,
    });
    const before = await buildManifest(stats, input);

    disk.fileHashes = { ...baseHashes, [palette]: 'PA2' };
    const after = await buildManifest(stats, input);

    expect([...after.storyFileHashes.keys()]).toEqual([
      './src/Button.stories.tsx',
      './src/Header.stories.tsx',
    ]);
    expect(after.storybookConfigHashes.get(globalsKey)).not.toBe(
      before.storybookConfigHashes.get(globalsKey)
    );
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
