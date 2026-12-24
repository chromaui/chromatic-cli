import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';

import { Stats } from '../../../types';
import { VersionNotFoundError } from '../../installedPackages';
import {
  createFixture,
  manifestWithPreview,
  syntheticAbsent,
} from './__fixtures__/manifestFixtures';
import { buildManifest, getManifestPath, serializeManifest, writeManifest } from './manifest';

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
  it('converts the manifest maps and sets into JSON-safe objects and arrays', async () => {
    const { input } = createFixture({
      fileHashes: {
        '/repo/packages/ui/src/Button.stories.tsx': 'S',
        '/repo/packages/ui/src/helper.ts': 'H',
      },
    });
    const stats: Stats = {
      modules: [
        {
          id: 1,
          name: '/repo/packages/ui/src/Button.stories.tsx',
          reasons: [{ moduleName: './storybook-stories.js' }],
        },
        {
          id: 2,
          name: '/repo/packages/ui/src/helper.ts',
          reasons: [{ moduleName: '/repo/packages/ui/src/Button.stories.tsx' }],
        },
      ],
    };

    const manifest = await buildManifest(stats, input);
    const serialized = serializeManifest(manifest);

    // JSON-safe: storyFiles is a plain object, dependencies is an array.
    expect(serialized.storybookHash).toBe(manifest.storybookHash);
    expect(serialized.storyFiles).toEqual(Object.fromEntries(manifest.storyFileHashes));
    expect(serialized.files['./src/Button.stories.tsx'].dependencies).toEqual(['./src/helper.ts']);
    // eslint-disable-next-line unicorn/prefer-structured-clone -- the point is a JSON round trip, as in the written file, which drops Maps and Sets that structuredClone keeps
    expect(JSON.parse(JSON.stringify(serialized))).toEqual(serialized);
  });

  it('records why each file was skipped, from the graph and the sweeps, as one sorted object', async () => {
    const story = '/repo/packages/ui/src/Button.stories.tsx';
    const generated = '/repo/packages/ui/src/generated/schema.ts';
    const { input } = createFixture({
      directories: {
        '/repo/packages/ui/.storybook': ['main.ts'],
        '/repo/packages/ui/public': ['bundle.css'],
      },
      fileHashes: { [story]: 'S', [generated]: 'G' },
      isUntracked: (candidate) =>
        candidate.includes('generated') || candidate.endsWith('bundle.css'),
    });
    const stats: Stats = {
      modules: [
        { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
        { id: 2, name: generated, reasons: [{ moduleName: story }] },
      ],
    };

    const serialized = serializeManifest(
      await buildManifest(stats, { ...input, staticDirs: ['/repo/packages/ui/public'] })
    );

    expect(Object.entries(serialized.skippedFiles)).toEqual([
      ['./public/bundle.css', 'untracked'],
      ['./src/generated/schema.ts', 'untracked'],
    ]);
    expect(serialized.staticFiles).toEqual({});
  });

  // The Index would read a manifest without story files as "no story changed" for every story.
  it('refuses to build from stats whose paths resolve to no story files', async () => {
    const { input } = createFixture({ isAbsent: (candidate) => candidate.includes('elsewhere') });
    const stats: Stats = {
      modules: [
        {
          id: 1,
          name: './elsewhere/src/Button.stories.tsx',
          reasons: [{ moduleName: './storybook-stories.js' }],
        },
      ],
    };

    await expect(buildManifest(stats, input)).rejects.toThrow('Found no story files');
  });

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

  it("asks for the Yarn Plug'n'Play runtime when the stats list files in its archives", async () => {
    // A project with a `.pnp.cjs`, built by a process that isn't allowed to load it, as through
    // `chromatic/node`. The refusal shows the manifest asked for the runtime.
    const root = mkdtempSync(path.join(tmpdir(), 'pnp-'));
    try {
      writeFileSync(path.join(root, '.pnp.cjs'), '');
      const configDirectory = path.join(root, '.storybook');
      const { input } = createFixture({ directories: { [configDirectory]: ['main.ts'] } });
      const zipped = './.yarn/cache/react-npm-19.0.0-1.zip/node_modules/react/index.js';
      const stats: Stats = { modules: [{ id: zipped, name: zipped }] };

      const manifest = buildManifest(stats, { ...input, configDir: configDirectory });
      await expect(manifest).rejects.toThrow(VersionNotFoundError);
      await expect(manifest).rejects.toThrow("runtime isn't loaded");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('skips a gitignored file in a static dir inside the config dir from both sections, recorded once', async () => {
    const { input } = createFixture({
      directories: {
        '/repo/packages/ui/.storybook': ['main.ts', 'static'],
        '/repo/packages/ui/.storybook/static': ['bundle.css'],
      },
      isUntracked: (candidate) => candidate.endsWith('bundle.css'),
    });
    const stats: Stats = {
      modules: [
        {
          id: 1,
          name: '/repo/packages/ui/src/Button.stories.tsx',
          reasons: [{ moduleName: './storybook-stories.js' }],
        },
      ],
    };

    const serialized = serializeManifest(await buildManifest(stats, input));

    expect(Object.keys(serialized.storybookConfigFiles)).toEqual(['./.storybook/main.ts']);
    expect(serialized.staticFiles).toEqual({});
    expect(serialized.skippedFiles).toEqual({ './.storybook/static/bundle.css': 'untracked' });
  });

  it('keeps a file git ignores in the graph, marked skipped, so the edges through it survive', async () => {
    const story = '/repo/packages/ui/src/Button.stories.tsx';
    const barrel = '/repo/packages/ui/src/generated/index.ts';
    const button = '/repo/packages/ui/src/Button.tsx';
    const { input } = createFixture({
      fileHashes: { [story]: 'S', [barrel]: 'G', [button]: 'B' },
      isUntracked: (candidate) => candidate === barrel,
    });
    const stats: Stats = {
      modules: [
        { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
        { id: 2, name: barrel, reasons: [{ moduleName: story }] },
        { id: 3, name: button, reasons: [{ moduleName: barrel }] },
      ],
    };

    const serialized = serializeManifest(await buildManifest(stats, input));

    expect(serialized.files['./src/Button.stories.tsx'].dependencies).toEqual([
      './src/generated/index.ts',
    ]);
    expect(serialized.files['./src/generated/index.ts']).toEqual({
      hash: '<skipped>',
      dependencies: ['./src/Button.tsx'],
    });
    expect(serialized.files['./src/Button.tsx'].hash).toBe('B');
  });

  it('emits storybookConfigHashes as a JSON-safe object', async () => {
    const story = '/repo/packages/ui/src/Button.stories.tsx';
    const preview = '/repo/packages/ui/.storybook/preview.ts';
    const { input } = createFixture({ fileHashes: { [story]: 'S', [preview]: 'P' } });
    const stats: Stats = {
      modules: [
        { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
        { id: 2, name: preview, reasons: [{ moduleName: './storybook-config-entry.js' }] },
      ],
    };

    const manifest = await buildManifest(stats, input);
    const serialized = serializeManifest(manifest);

    expect(serialized.storybookConfigHashes.preview).toBe(
      manifest.storybookConfigHashes.get('preview')
    );
    // eslint-disable-next-line unicorn/prefer-structured-clone -- the point is a JSON round trip, as in the written file, which drops Maps and Sets that structuredClone keeps
    expect(JSON.parse(JSON.stringify(serialized))).toEqual(serialized);
  });

  it('sorts file dependencies regardless of their insertion order', async () => {
    const story = '/repo/packages/ui/src/Button.stories.tsx';
    const alpha = '/repo/packages/ui/src/alpha.ts';
    const zulu = '/repo/packages/ui/src/zulu.ts';
    const { input } = createFixture({
      fileHashes: { [story]: 'S', [alpha]: 'A', [zulu]: 'Z' },
    });
    const stats: Stats = {
      modules: [
        { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
        { id: 2, name: zulu, reasons: [{ moduleName: story }] },
        { id: 3, name: alpha, reasons: [{ moduleName: story }] },
      ],
    };

    const serialized = serializeManifest(await buildManifest(stats, input));

    expect(serialized.files['./src/Button.stories.tsx'].dependencies).toEqual([
      './src/alpha.ts',
      './src/zulu.ts',
    ]);
  });

  it('sorts the file keys so two builds of the same Storybook serialize identically', async () => {
    const story = '/repo/packages/ui/src/Button.stories.tsx';
    const zulu = '/repo/packages/ui/src/zulu.ts';
    const alpha = '/repo/packages/ui/src/alpha.ts';
    const { input } = createFixture({
      isAbsent: syntheticAbsent,
      fileHashes: { [story]: 'S', [zulu]: 'Z', [alpha]: 'A' },
    });
    const stats: Stats = {
      modules: [
        { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
        { id: 2, name: zulu, reasons: [{ moduleName: story }] },
        { id: 3, name: alpha, reasons: [{ moduleName: story }] },
      ],
    };

    const serialized = serializeManifest(await buildManifest(stats, input));

    expect(Object.keys(serialized.files)).toEqual([
      './src/alpha.ts',
      './src/Button.stories.tsx',
      './src/zulu.ts',
    ]);
  });

  it('keeps synthetic transit nodes in memory while omitting them from serialization', async () => {
    const story = '/repo/packages/ui/src/Button.stories.tsx';
    const synthetic = 'virtual:bridge';
    const helper = '/repo/packages/ui/src/helper.ts';
    const { input } = createFixture({
      isAbsent: syntheticAbsent,
      fileHashes: { [story]: 'S', [helper]: 'H' },
    });
    const stats: Stats = {
      modules: [
        { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
        { id: 2, name: synthetic, reasons: [{ moduleName: story }] },
        { id: 3, name: helper, reasons: [{ moduleName: synthetic }] },
      ],
    };

    const manifest = await buildManifest(stats, input);

    expect(manifest.files.get('./src/Button.stories.tsx')?.dependencies).toContain(synthetic);
    expect(manifest.files.get(synthetic)?.dependencies).toContain('./src/helper.ts');

    const serialized = serializeManifest(manifest);

    expect(serialized.files).not.toHaveProperty(synthetic);
    expect(serialized.files['./src/Button.stories.tsx'].dependencies).not.toContain(synthetic);
    expect(manifest.files.get('./src/Button.stories.tsx')?.dependencies).toContain(synthetic);
    expect(manifest.files.get(synthetic)?.dependencies).toContain('./src/helper.ts');
  });

  it('prunes dependency references to synthetic nodes after deriving hashes and attribution', async () => {
    const story = '/repo/packages/ui/src/Button.stories.tsx';
    const synthetic = 'virtual:bridge';
    const helper = '/repo/packages/ui/src/helper.ts';
    const { disk, input } = createFixture({
      isAbsent: syntheticAbsent,
      fileHashes: { [story]: 'S', [helper]: 'H1' },
    });
    const stats: Stats = {
      modules: [
        { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
        { id: 2, name: synthetic, reasons: [{ moduleName: story }] },
        { id: 3, name: helper, reasons: [{ moduleName: synthetic }] },
      ],
    };

    const before = serializeManifest(await buildManifest(stats, input));

    disk.fileHashes = { [story]: 'S', [helper]: 'H2' };
    const after = serializeManifest(await buildManifest(stats, input));

    for (const file of Object.values(before.files)) {
      expect(file.dependencies.every((dependency) => dependency in before.files)).toBe(true);
    }

    // The helper remains part of the complete pre-prune graph used for derived values even though
    // its synthetic bridge is absent from the serialized graph.
    expect(after.storyFiles['./src/Button.stories.tsx']).not.toBe(
      before.storyFiles['./src/Button.stories.tsx']
    );
    expect(after.storybookConfigHashes).toEqual(before.storybookConfigHashes);
    expect(after.storybookHash).not.toBe(before.storybookHash);
    expect(before.attribution).toEqual({
      storyReachable: ['./src/Button.stories.tsx', './src/helper.ts'],
      previewSubtree: [],
      storybookGlobals: [],
    });
    expect(after.attribution).toEqual(before.attribution);
  });

  it('keeps a real file reachable only through a synthetic bridge as its own serialized entry', async () => {
    const story = '/repo/packages/ui/src/Button.stories.tsx';
    const synthetic = 'virtual:bridge';
    const helper = '/repo/packages/ui/src/helper.ts';
    const { input } = createFixture({
      isAbsent: syntheticAbsent,
      fileHashes: { [story]: 'S', [helper]: 'H' },
    });
    // The only path from the story to the helper runs through the synthetic bridge, which pruning
    // erases. The helper must still surface as its own entry so its hash is published for diffing;
    // its reachability is carried by the precomputed roll-ups, not by the serialized edges.
    const stats: Stats = {
      modules: [
        { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
        { id: 2, name: synthetic, reasons: [{ moduleName: story }] },
        { id: 3, name: helper, reasons: [{ moduleName: synthetic }] },
      ],
    };

    const serialized = serializeManifest(await buildManifest(stats, input));

    // The helper is published with its own hash, so a debug reader can diff it...
    expect(serialized.files['./src/helper.ts'].hash).toBe('H');
    // ...even though no serialized dependency edge reaches it (the bridge that did was pruned).
    const reachedByAnEdge = Object.values(serialized.files).some((file) =>
      file.dependencies.includes('./src/helper.ts')
    );
    expect(reachedByAnEdge).toBe(false);
  });

  it('counts a synthetic node itself towards the roll-up of the story that reaches it', async () => {
    const story = '/repo/packages/ui/src/Button.stories.tsx';
    const synthetic = 'virtual:bridge';
    const helper = '/repo/packages/ui/src/helper.ts';
    const { input } = createFixture({
      isAbsent: syntheticAbsent,
      fileHashes: { [story]: 'S', [helper]: 'H' },
    });

    // The same two real files with the same bytes, once with a synthetic leaf hanging off the story
    // and once without. The leaf has no file, so pruning erases it and both serialized graphs come
    // out identical — but it was a member of the story's subtree when the roll-up ran, so it moved
    // the hash. Pruning any earlier would collapse these two manifests onto the same story hash.
    const withLeaf: Stats = {
      modules: [
        { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
        { id: 2, name: helper, reasons: [{ moduleName: story }] },
        { id: 3, name: synthetic, reasons: [{ moduleName: story }] },
      ],
    };
    const withoutLeaf: Stats = {
      modules: [
        { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
        { id: 2, name: helper, reasons: [{ moduleName: story }] },
      ],
    };

    const bridged = serializeManifest(await buildManifest(withLeaf, input));
    const plain = serializeManifest(await buildManifest(withoutLeaf, input));

    // Identical after pruning, so the story hash is the only place the leaf can show up.
    expect(bridged.files).toEqual(plain.files);
    const key = './src/Button.stories.tsx';
    expect(bridged.storyFiles[key]).not.toBe(plain.storyFiles[key]);
  });
});

describe('getManifestPath', () => {
  it('places the manifest in the internal directory of the Storybook build', () => {
    expect(getManifestPath('/repo/packages/ui/storybook-static')).toBe(
      '/repo/packages/ui/storybook-static/.chromatic/turbosnap-manifest.json'
    );
  });
});

describe('writeManifest', () => {
  const manifestPath = '/repo/packages/ui/storybook-static/.chromatic/turbosnap-manifest.json';

  it('writes the serialized manifest as JSON to turbosnap-manifest.json in the output directory', async () => {
    const { disk, input } = createFixture();
    const manifest = await manifestWithPreview('preview.ts');

    writeManifest(manifest, manifestPath, input.projectFiles);

    expect(disk.writtenFiles?.[manifestPath]).toBe(JSON.stringify(serializeManifest(manifest)));
  });

  it('writes a payload that round-trips through JSON.parse', async () => {
    const { disk, input } = createFixture();
    // The file is uploaded to S3 and read back for debugging, so it has to be valid JSON with the
    // Maps and Sets already flattened.
    writeManifest(await manifestWithPreview('preview.ts'), manifestPath, input.projectFiles);

    const payload = disk.writtenFiles?.[manifestPath] ?? '';

    expect(JSON.parse(payload).storybookConfigHashes.preview).toEqual(expect.any(String));
  });
});
