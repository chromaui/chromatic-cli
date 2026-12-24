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
