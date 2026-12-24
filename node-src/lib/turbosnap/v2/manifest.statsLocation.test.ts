import path from 'path';
import { describe, expect, it } from 'vitest';

import { Stats } from '../../../types';
import { createFixture, syntheticAbsent } from './__fixtures__/manifestFixtures';
import { buildManifest, serializeManifest } from './manifest';

// webpack stats of a Storybook at packages/ui, built under `buildRoot` (CAP-6194).
const relocatableWebpackStats = (buildRoot: string): Stats => ({
  modules: [
    // Storybook's generated config entry, which has no file on disk.
    {
      id: 0,
      name: './storybook-config-entry.js',
      nameForCondition: `${buildRoot}/packages/ui/storybook-config-entry.js`,
      reasons: [],
    },
    {
      id: 1,
      name: './src/Button.stories.tsx + 1 modules',
      nameForCondition: `${buildRoot}/packages/ui/src/Button.stories.tsx`,
      modules: [
        {
          name: './src/Button.stories.tsx',
          nameForCondition: `${buildRoot}/packages/ui/src/Button.stories.tsx`,
        },
        // rspack names a concatenated child's file only in `nameForCondition`.
        {
          name: './src/Button.stories.tsx + 1 modules',
          nameForCondition: `${buildRoot}/packages/ui/src/Button.tsx`,
        },
      ],
      reasons: [{ moduleName: './storybook-stories.js' }],
    },
    {
      id: 2,
      // Hoisted above the project, so only a move of the whole build directory finds it.
      name: '../../node_modules/react/index.js',
      nameForCondition: `${buildRoot}/node_modules/react/index.js`,
      reasons: [{ moduleName: './src/Button.stories.tsx + 1 modules' }],
    },
  ],
});

// webpack stats of a Storybook at packages/ui built from `cwd`, which names the project `project`
// (CAP-5924).
const webpackStatsBuiltFrom = (cwd: string, project: string): Stats => {
  const context = `${project}src lazy ^\\.\\/.*$ include: (?!.*node_modules)(?:\\/src(?:\\/.*)?\\/[^/]*?\\.stories\\.tsx)$ namespace object`;
  const addonPreview = `${path.posix.relative(cwd, '/repo')}/node_modules/addon/preview.js`;
  return {
    modules: [
      {
        id: 0,
        name: './storybook-config-entry.js',
        nameForCondition: `${cwd}/storybook-config-entry.js`,
        reasons: [],
      },
      {
        id: 1,
        name: './storybook-stories.js',
        nameForCondition: `${cwd}/storybook-stories.js`,
        reasons: [{ moduleName: './storybook-config-entry.js' }],
      },
      { id: 2, name: context, reasons: [{ moduleName: './storybook-stories.js' }] },
      {
        id: 3,
        name: `${project}src/Button.stories.tsx`,
        nameForCondition: '/repo/packages/ui/src/Button.stories.tsx',
        reasons: [{ moduleName: context }],
      },
      // Loaded for every story by the config entry, and imported by a story too.
      {
        id: 4,
        name: addonPreview.startsWith('.') ? addonPreview : `./${addonPreview}`,
        nameForCondition: '/repo/node_modules/addon/preview.js',
        reasons: [
          { moduleName: './storybook-config-entry.js' },
          { moduleName: `${project}src/Button.stories.tsx` },
        ],
      },
    ],
  };
};

// `buildDirectoryOnDisk` keeps the build directory's copy of the project on this machine.
const relocationFixture = (buildDirectoryOnDisk = false) =>
  createFixture({
    fileHashes: {
      '/repo/packages/ui/src/Button.stories.tsx': 'S',
      '/repo/packages/ui/src/Button.tsx': 'B',
      '/repo/node_modules/react/index.js': 'R',
    },
    isAbsent: (candidate) =>
      (!buildDirectoryOnDisk && candidate.startsWith('/build/')) || syntheticAbsent(candidate),
  });

describe('serializeManifest', () => {
  // CI can build Storybook in one directory and run Chromatic with --storybook-build-dir from
  // another. webpack names modules relative to the build directory, but also writes absolute
  // `nameForCondition` paths that only exist there.
  it('reads stats built in another directory like stats built in this one (CAP-6194)', async () => {
    const inPlace = serializeManifest(
      await buildManifest(relocatableWebpackStats('/repo'), relocationFixture().input)
    );
    const elsewhere = serializeManifest(
      await buildManifest(relocatableWebpackStats('/build'), relocationFixture().input)
    );

    expect(Object.keys(inPlace.storyFiles)).toEqual(['./src/Button.stories.tsx']);
    expect(inPlace.files['./src/Button.tsx'].hash).not.toBe('<skipped>');
    expect(inPlace.files['../../node_modules/react/index.js'].hash).not.toBe('<skipped>');
    expect(elsewhere).toEqual(inPlace);
    // A build directory still on this machine is another copy, not the checkout under test.
    const stillOnDisk = serializeManifest(
      await buildManifest(relocatableWebpackStats('/build'), relocationFixture(true).input)
    );
    expect(stillOnDisk).toEqual(inPlace);
  });

  // A Storybook built from the repository root names its modules from there, so the build
  // directory differs from the project root even though nothing moved.
  it('keeps the absolute paths of stats built in place from the repository root', async () => {
    const stats: Stats = {
      modules: [
        {
          id: 0,
          name: './storybook-config-entry.js',
          nameForCondition: '/repo/storybook-config-entry.js',
          reasons: [],
        },
        {
          id: 1,
          name: './packages/ui/src/Button.stories.tsx',
          nameForCondition: '/repo/packages/ui/src/Button.stories.tsx',
          reasons: [{ moduleName: './storybook-stories.js' }],
        },
      ],
    };
    const { input } = createFixture({
      fileHashes: { '/repo/packages/ui/src/Button.stories.tsx': 'S' },
      // The fake disk has a file wherever a move from `/repo` would land, too, so this also checks
      // that a file at the original path keeps the stats as built.
      isAbsent: syntheticAbsent,
    });
    const manifest = serializeManifest(await buildManifest(stats, input));

    expect(Object.keys(manifest.storyFiles)).toEqual(['./src/Button.stories.tsx']);
  });

  // webpack keys its generated entries by absolute paths in the directory Storybook was built from,
  // which is outside the project when that is a monorepo's root (CAP-5924).
  it('reads webpack stats built from the repository root like stats built in the project', async () => {
    const fileHashes = {
      '/repo/packages/ui/src/Button.stories.tsx': 'S',
      '/repo/node_modules/addon/preview.js': 'A',
      '/repo/packages/ui/.storybook/main.ts': 'M',
    };
    const fixture = () =>
      createFixture({ fileHashes, isAbsent: (candidate) => !(candidate in fileHashes) }).input;

    const inProject = serializeManifest(
      await buildManifest(webpackStatsBuiltFrom('/repo/packages/ui', './'), fixture())
    );
    const fromRoot = serializeManifest(
      await buildManifest(webpackStatsBuiltFrom('/repo', './packages/ui/'), fixture())
    );

    expect(Object.keys(inProject.storyFiles)).toEqual(['./src/Button.stories.tsx']);
    expect(inProject.attribution.storybookGlobals).toContain('../../node_modules/addon/preview.js');
    expect(fromRoot.storyFiles).toEqual(inProject.storyFiles);
    expect(fromRoot.storybookConfigHashes).toEqual(inProject.storybookConfigHashes);
    expect(fromRoot.attribution).toEqual(inProject.attribution);
  });
});
