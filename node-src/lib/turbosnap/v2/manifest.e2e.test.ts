import { describe, expect, it } from 'vitest';

import { Stats } from '../../../types';
import { VersionNotFoundError } from '../../installedPackages';
import { createFixture, projectRoot, syntheticAbsent } from './__fixtures__/manifestFixtures';
import { buildManifest, UninstrumentedStoriesError } from './manifest';

const indexed = (...names: string[]) =>
  names.map((name) => `./.vitest/chromatic/chromatic-archives/${name}.stories.json`);

// A Vitest build, shaped like the stats `build-archive-storybook` writes: the stories entry imports
// one generated `.stories.json` per test file, which imports that test, which imports the component.
describe('buildManifest for an E2E build', () => {
  const archives = `${projectRoot}/.vitest/chromatic/chromatic-archives`;
  const story = `${archives}/src-button-1.stories.json`;
  const test = `${projectRoot}/src/Button.test.tsx`;
  const component = `${projectRoot}/src/Button.tsx`;

  const stats: Stats = {
    modules: [
      { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
      { id: 2, name: test, reasons: [{ moduleName: story }] },
      { id: 3, name: component, reasons: [{ moduleName: test }] },
    ],
  };

  function e2eFixture() {
    const fixture = createFixture({
      // No config directory, and a `storybook` the project could resolve that is not the one built.
      directories: {},
      packageVersions: { storybook: '10.2.13', '@chromatic-com/vitest': '1.0.2' },
      fileHashes: { [story]: 'S', [test]: 'T', [component]: 'C' },
      isAbsent: syntheticAbsent,
      // The archives are generated into a gitignored directory.
      isUntracked: (absolutePath) => absolutePath.startsWith(archives),
    });
    fixture.input.e2ePackage = '@chromatic-com/vitest';
    return fixture;
  }

  it('stands the E2E package in for the Storybook version and keeps the required config entry', async () => {
    const { input } = e2eFixture();

    const manifest = await buildManifest(stats, input);

    expect(manifest.storybookConfigHashes.get('storybookVersion')).toBe(
      '@chromatic-com/vitest@1.0.2'
    );
    expect(manifest.storybookConfigHashes.get('storybookConfigFiles')).toMatch(/^[\da-f]{16}$/);
    expect([...manifest.storyFileHashes.keys()]).toEqual([
      './.vitest/chromatic/chromatic-archives/src-button-1.stories.json',
    ]);
  });

  it('moves the Storybook hash but no story hash when the E2E package is upgraded', async () => {
    const { disk, input } = e2eFixture();
    const before = await buildManifest(stats, input);

    disk.packageVersions = { ...disk.packageVersions, '@chromatic-com/vitest': '1.0.3' };
    const after = await buildManifest(stats, input);

    expect(after.storybookConfigHashes.get('storybookVersion')).toBe('@chromatic-com/vitest@1.0.3');
    expect(after.storybookHash).not.toBe(before.storybookHash);
    expect(after.storyFileHashes).toEqual(before.storyFileHashes);
  });

  it('moves a story through its untracked archive when the tested component changes', async () => {
    const { disk, input } = e2eFixture();
    const before = await buildManifest(stats, input);

    disk.fileHashes = { ...disk.fileHashes, [component]: 'C2' };
    const after = await buildManifest(stats, input);

    expect(after.storyFileHashes).not.toEqual(before.storyFileHashes);
    expect(after.storybookConfigHashes).toEqual(before.storybookConfigHashes);
  });

  // chromatic-e2e#463 names story files relative to the project, imported by builder-vite's
  // virtual stories module rather than webpack's.
  it('finds the story files of stats the Vitest reporter writes for the prebuilt Storybook', async () => {
    const { disk, input } = e2eFixture();
    disk.isAbsent = (candidate) => candidate.includes('virtual:');
    const virtualStories = '/virtual:/@storybook/builder-vite/storybook-stories.js';
    const reporterStats: Stats = {
      modules: [
        {
          id: virtualStories,
          name: virtualStories,
          reasons: [{ moduleName: '/virtual:/@storybook/builder-vite/vite-app.js' }],
        },
        {
          id: './.vitest/chromatic/chromatic-archives/src-button-1.stories.json',
          name: '.vitest/chromatic/chromatic-archives/src-button-1.stories.json',
          reasons: [{ moduleName: virtualStories }],
        },
        {
          id: 'src/Button.test.tsx',
          name: 'src/Button.test.tsx',
          reasons: [
            { moduleName: '.vitest/chromatic/chromatic-archives/src-button-1.stories.json' },
          ],
        },
        {
          id: 'src/Button.tsx',
          name: 'src/Button.tsx',
          reasons: [{ moduleName: 'src/Button.test.tsx' }],
        },
      ],
    };
    const before = await buildManifest(reporterStats, input);

    disk.fileHashes = { ...disk.fileHashes, [component]: 'C2' };
    const after = await buildManifest(reporterStats, input);

    expect([...before.storyFileHashes.keys()]).toEqual([
      './.vitest/chromatic/chromatic-archives/src-button-1.stories.json',
    ]);
    expect(after.storyFileHashes).not.toEqual(before.storyFileHashes);
  });

  // Vitest without chromaticPlugin({ turboSnap: true }) writes no stats of its own, so the
  // generated story files import nothing.
  it('refuses to build when no story file reaches a tracked file', async () => {
    const { disk, input } = e2eFixture();
    // Even when the generated archives are committed, their own bytes say nothing about the code.
    disk.isUntracked = () => false;
    const storiesOnly: Stats = { modules: [stats.modules[0]] };

    await expect(buildManifest(storiesOnly, input)).rejects.toThrow(UninstrumentedStoriesError);
  });

  // Two Vitest projects where only one has chromaticPlugin({ turboSnap: true }): the other's story
  // would hash the same on every build however its test changes.
  it('refuses to build when one story file reaches no tracked file, naming it', async () => {
    const { disk, input } = e2eFixture();
    const uninstrumented = `${archives}/src-badge-2.stories.json`;
    disk.fileHashes = { ...disk.fileHashes, [uninstrumented]: 'B' };
    const partial: Stats = {
      modules: [
        ...stats.modules,
        { id: 4, name: uninstrumented, reasons: [{ moduleName: './storybook-stories.js' }] },
      ],
    };

    await expect(buildManifest(partial, input)).rejects.toThrow(
      'Found no tracked files behind the E2E story file ./.vitest/chromatic/chromatic-archives/src-badge-2.stories.json,'
    );
  });

  // @chromatic-com/vitest 1.1.0 ships the reporter's stats as they are, and the reporter leaves out
  // the Vitest projects without chromaticPlugin({ turboSnap: true }), so only index.json names
  // their stories.
  describe('with the stories index.json lists', () => {
    it('refuses to build when the stats lack a story index.json lists, naming only that one', async () => {
      const { input } = e2eFixture();
      input.indexedStoryFiles = indexed('src-button-1', 'src-badge-0');

      const error = await buildManifest(stats, input).catch((error_: unknown) => error_);

      expect(error).toBeInstanceOf(UninstrumentedStoriesError);
      expect((error as UninstrumentedStoriesError).storyFiles).toEqual(indexed('src-badge-0'));
    });

    // With no instrumented project, 1.1.0 writes stats with no modules at all.
    it('names every indexed story, not a missing stories entry, when the stats are empty', async () => {
      const { input } = e2eFixture();
      input.indexedStoryFiles = indexed('src-button-0', 'src-badge-0');

      const error = await buildManifest({ modules: [] }, input).catch((error_: unknown) => error_);

      expect(error).toBeInstanceOf(UninstrumentedStoriesError);
      expect((error as UninstrumentedStoriesError).storyFiles).toEqual(
        indexed('src-button-0', 'src-badge-0')
      );
    });

    // As with a wrong --storybook-base-dir: the story files exist, but not under this project root,
    // which the checks for a stats file without stories report.
    it('does not blame instrumentation when the indexed stories are not on disk', async () => {
      const { disk, input } = e2eFixture();
      disk.isAbsent = (candidate) => candidate.includes('.vitest') || syntheticAbsent(candidate);
      input.indexedStoryFiles = indexed('src-button-0', 'src-badge-0');

      await expect(buildManifest({ modules: [] }, input)).rejects.toThrow(
        'Found no stories entry TurboSnap recognizes'
      );
    });

    it('builds when every indexed story is in the stats', async () => {
      const { input } = e2eFixture();
      input.indexedStoryFiles = indexed('src-button-1', 'src-button-1');

      const manifest = await buildManifest(stats, input);

      expect([...manifest.storyFileHashes.keys()]).toEqual(indexed('src-button-1'));
    });

    it('builds when --untraced covers the story the stats lack', async () => {
      const { input } = e2eFixture();
      input.indexedStoryFiles = indexed('src-button-1', 'src-badge-0');
      input.untraced = ['packages/ui/.vitest/**/*badge*'];

      const manifest = await buildManifest(stats, input);

      expect([...manifest.storyFileHashes.keys()]).toEqual(indexed('src-button-1'));
    });
  });

  // The search stops at the first source, so it must still look past untracked files, and must
  // not count the story itself when an import cycle leads back to it.
  it('finds sources behind untracked files and ignores a cycle back to the story', async () => {
    const { disk, input } = e2eFixture();
    const generated = `${archives}/generated.js`;
    const viaGenerated = `${archives}/src-button-2.stories.json`;
    // Committed, so its own bytes are hashed; only its cycle leads anywhere.
    const cyclic = `${projectRoot}/src/Cyclic.stories.json`;
    const loop = `${archives}/loop.js`;
    disk.fileHashes = {
      ...disk.fileHashes,
      [generated]: 'G',
      [viaGenerated]: 'V',
      [cyclic]: 'Y',
      [loop]: 'L',
    };
    const graph: Stats = {
      modules: [
        ...stats.modules,
        { id: 4, name: viaGenerated, reasons: [{ moduleName: './storybook-stories.js' }] },
        { id: 5, name: generated, reasons: [{ moduleName: viaGenerated }] },
        { id: 6, name: component, reasons: [{ moduleName: generated }] },
        {
          id: 7,
          name: cyclic,
          reasons: [{ moduleName: './storybook-stories.js' }, { moduleName: loop }],
        },
        { id: 8, name: loop, reasons: [{ moduleName: cyclic }] },
      ],
    };

    const error = await buildManifest(graph, input).catch((error_: unknown) => error_);

    expect(error).toBeInstanceOf(UninstrumentedStoriesError);
    expect((error as UninstrumentedStoriesError).storyFiles).toEqual(['./src/Cyclic.stories.json']);
  });

  // --untraced severs the edges below a file, which must not read as missing instrumentation.
  it.each(['packages/ui/src/**/*.test.tsx', 'packages/ui/.vitest/**'])(
    'builds when --untraced %s cuts the story off from its sources',
    async (glob) => {
      const { input } = e2eFixture();
      input.untraced = [glob];

      const manifest = await buildManifest(stats, input);

      expect([...manifest.storyFileHashes.keys()]).toEqual([
        './.vitest/chromatic/chromatic-archives/src-button-1.stories.json',
      ]);
    }
  );

  it('refuses to build without the E2E package installed', async () => {
    const { disk, input } = e2eFixture();
    disk.packageVersions = { storybook: '10.2.13' };

    await expect(buildManifest(stats, input)).rejects.toThrow(
      `Could not resolve a version of @chromatic-com/vitest from ${projectRoot}`
    );
    // Typed, so TurboSnap 2.0 logs it instead of reporting it to Sentry.
    await expect(buildManifest(stats, input)).rejects.toThrow(VersionNotFoundError);
  });
});
