import { describe, expect, it } from 'vitest';

import { Stats } from '../../../types';
import { createFixture } from './__fixtures__/manifestFixtures';
import { buildManifest } from './manifest';

// These suites are about how a hash responds: what moves it, what leaves it alone, and what stays
// stable when the project moves. They run end-to-end through buildManifest on purpose — the claim is
// about the whole pipeline, not about any one step. Builder spellings live in the statsGraph tests.

describe('buildManifest', () => {
  it('keys story files by their canonical project-root-relative path', async () => {
    const { input } = createFixture();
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

    expect([...manifest.storyFileHashes.keys()]).toEqual(['./src/Button.stories.tsx']);
    expect(manifest.files.has('./src/Button.stories.tsx')).toBe(true);
  });
});

describe('buildManifest leaf inclusion', () => {
  const story = '/repo/packages/ui/src/Button.stories.tsx';
  const leaf = '/repo/packages/ui/src/theme.ts';

  // theme.ts is a leaf: the story imports it, but it imports nothing itself.
  const stats: Stats = {
    modules: [
      { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
      { id: 2, name: leaf, reasons: [{ moduleName: story }] },
    ],
  };

  it('changes the story hash when a leaf dependency content changes', async () => {
    const { disk, input } = createFixture();
    disk.fileHashes = { [story]: 'S', [leaf]: 'T1' };
    const before = await buildManifest(stats, input);

    disk.fileHashes = { [story]: 'S', [leaf]: 'T2' };
    const after = await buildManifest(stats, input);

    expect(after.storyFileHashes.get('./src/Button.stories.tsx')).not.toBe(
      before.storyFileHashes.get('./src/Button.stories.tsx')
    );
  });

  it('leaves the story hash alone when an untracked leaf dependency changes content', async () => {
    const { disk, input } = createFixture({ isUntracked: (candidate) => candidate === leaf });
    disk.fileHashes = { [story]: 'S', [leaf]: 'T1' };
    const before = await buildManifest(stats, input);

    disk.fileHashes = { [story]: 'S', [leaf]: 'T2' };
    const after = await buildManifest(stats, input);

    expect(after.storyFileHashes.get('./src/Button.stories.tsx')).toBe(
      before.storyFileHashes.get('./src/Button.stories.tsx')
    );
    expect(after.storybookHash).toBe(before.storybookHash);
  });

  it('leaves the story hash alone when an untraced leaf dependency changes content', async () => {
    const { disk, input } = createFixture();
    const untracedInput = { ...input, untraced: ['packages/ui/src/theme.ts'] };
    disk.fileHashes = { [story]: 'S', [leaf]: 'T1' };
    const before = await buildManifest(stats, untracedInput);

    disk.fileHashes = { [story]: 'S', [leaf]: 'T2' };
    const after = await buildManifest(stats, untracedInput);

    expect(after.storyFileHashes.get('./src/Button.stories.tsx')).toBe(
      before.storyFileHashes.get('./src/Button.stories.tsx')
    );
    expect(after.storybookHash).toBe(before.storybookHash);
    expect([...after.skippedFiles]).toEqual([['./src/theme.ts', 'untraced']]);
  });
});

describe('buildManifest of a file git does not track, ignored or not', () => {
  const story = '/repo/packages/ui/src/Button.stories.tsx';
  const preview = '/repo/packages/ui/.storybook/preview.ts';
  const buildInfo = '/repo/packages/ui/src/generated/build-info.json';

  // A CI step writes build-info.json before the Storybook build, with a fresh timestamp each time,
  // and no one commits it or lists it in .gitignore. The preview imports it. v1's `git diff` never
  // sees it, so neither should the config roll-up, until it is committed.
  const stats: Stats = {
    modules: [
      { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
      { id: 2, name: preview, reasons: [{ moduleName: './storybook-config-entry.js' }] },
      { id: 3, name: buildInfo, reasons: [{ moduleName: preview }] },
    ],
  };

  it('leaves the config hashes alone while it is untracked, and moves the preview once it is tracked', async () => {
    let untracked = true;
    const { disk, input } = createFixture({
      isUntracked: (candidate) => untracked && candidate === buildInfo,
    });

    disk.fileHashes = { [story]: 'S', [preview]: 'P', [buildInfo]: 'B1' };
    const before = await buildManifest(stats, input);
    disk.fileHashes = { [story]: 'S', [preview]: 'P', [buildInfo]: 'B2' };
    const after = await buildManifest(stats, input);

    expect([...after.storybookConfigHashes]).toEqual([...before.storybookConfigHashes]);
    expect([...after.skippedFiles]).toEqual([['./src/generated/build-info.json', 'untracked']]);

    untracked = false;
    disk.fileHashes = { [story]: 'S', [preview]: 'P', [buildInfo]: 'B1' };
    const trackedBefore = await buildManifest(stats, input);
    disk.fileHashes = { [story]: 'S', [preview]: 'P', [buildInfo]: 'B2' };
    const trackedAfter = await buildManifest(stats, input);

    expect(trackedAfter.storybookConfigHashes.get('preview')).not.toBe(
      trackedBefore.storybookConfigHashes.get('preview')
    );
  });
});

describe('buildManifest of a story file git does not track', () => {
  const story = '/repo/packages/ui/src/generated/Button.stories.tsx';
  const button = '/repo/packages/ui/src/Button.tsx';

  // Git does not track the story file: it is generated, or not yet added. It is still a story file,
  // so a new one is captured for having no baseline, and the tracked Button.tsx it imports is what
  // its hash must follow. Its own edits go unseen until it is tracked, as v1's `git diff` never
  // lists it either.
  const stats: Stats = {
    modules: [
      { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
      { id: 2, name: button, reasons: [{ moduleName: story }] },
    ],
  };

  it('changes the story hash when a tracked import changes content, and not when the story file does', async () => {
    const { disk, input } = createFixture({ isUntracked: (candidate) => candidate === story });
    disk.fileHashes = { [story]: 'S1', [button]: 'B1' };
    const before = await buildManifest(stats, input);

    disk.fileHashes = { [story]: 'S2', [button]: 'B1' };
    const storyEdited = await buildManifest(stats, input);
    disk.fileHashes = { [story]: 'S1', [button]: 'B2' };
    const importEdited = await buildManifest(stats, input);

    const key = './src/generated/Button.stories.tsx';
    expect(storyEdited.storyFileHashes.get(key)).toBe(before.storyFileHashes.get(key));
    expect(importEdited.storyFileHashes.get(key)).not.toBe(before.storyFileHashes.get(key));
  });
});

describe('buildManifest through a file git ignores', () => {
  const story = '/repo/packages/ui/src/Button.stories.tsx';
  const barrel = '/repo/packages/ui/src/generated/index.ts';
  const button = '/repo/packages/ui/src/Button.tsx';

  // The barrel is generated and git ignores it, but it re-exports the tracked Button.tsx. The story
  // only reaches Button.tsx through the barrel.
  const stats: Stats = {
    modules: [
      { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
      { id: 2, name: barrel, reasons: [{ moduleName: story }] },
      { id: 3, name: button, reasons: [{ moduleName: barrel }] },
    ],
  };

  it('changes the story hash when a tracked file behind the ignored file changes content', async () => {
    const { disk, input } = createFixture({ isUntracked: (candidate) => candidate === barrel });
    disk.fileHashes = { [story]: 'S', [barrel]: 'G', [button]: 'B1' };
    const before = await buildManifest(stats, input);

    disk.fileHashes = { [story]: 'S', [barrel]: 'G', [button]: 'B2' };
    const after = await buildManifest(stats, input);

    expect(after.storyFileHashes.get('./src/Button.stories.tsx')).not.toBe(
      before.storyFileHashes.get('./src/Button.stories.tsx')
    );
  });

  it('leaves the story hash alone when the ignored file is removed from the import graph', async () => {
    // Button.tsx is still imported, now directly. The barrel contributed nothing, not even its path.
    const { disk, input } = createFixture({ isUntracked: (candidate) => candidate === barrel });
    disk.fileHashes = { [story]: 'S', [barrel]: 'G', [button]: 'B' };
    const before = await buildManifest(stats, input);

    const withoutBarrel: Stats = {
      modules: [
        { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
        { id: 3, name: button, reasons: [{ moduleName: story }] },
      ],
    };
    const after = await buildManifest(withoutBarrel, input);

    expect(after.storyFileHashes.get('./src/Button.stories.tsx')).toBe(
      before.storyFileHashes.get('./src/Button.stories.tsx')
    );
  });
});

describe("buildManifest through a workspace package's build output", () => {
  const story = '/repo/packages/ui/src/Button.stories.tsx';
  const built = '/repo/packages/icons/dist/index.js';

  // The bundler resolves `@acme/icons` through its node_modules link to the package's gitignored
  // `dist`, so that is the only form of the package the graph holds. It is skipped, as v1 skips it:
  // git sees a build artifact. `--externals` cannot glob that `dist` — it matches only tracked
  // files — so the escape hatch for teams that rebuild it is a glob on the package's source.
  const stats: Stats = {
    modules: [
      { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
      { id: 2, name: built, reasons: [{ moduleName: story }] },
    ],
  };

  it("leaves the story hash alone when the build output changes content, since git ignores it, and keeps the story's edge to it", async () => {
    const { disk, input } = createFixture({ isUntracked: (candidate) => candidate === built });
    disk.fileHashes = { [story]: 'S', [built]: 'D1' };
    const before = await buildManifest(stats, input);

    disk.fileHashes = { [story]: 'S', [built]: 'D2' };
    const after = await buildManifest(stats, input);

    expect(after.storyFileHashes.get('./src/Button.stories.tsx')).toBe(
      before.storyFileHashes.get('./src/Button.stories.tsx')
    );
    expect([...after.skippedFiles]).toEqual([['../icons/dist/index.js', 'untracked']]);
    expect(
      after.files.get('./src/Button.stories.tsx')?.dependencies.has('../icons/dist/index.js')
    ).toBe(true);
  });
});

describe("buildManifest through a sibling package's tracked source", () => {
  const story = '/repo/packages/ui/src/Button.stories.tsx';
  const index = '/repo/packages/shared/src/index.ts';
  const generated = '/repo/packages/shared/src/generated.ts';

  // The story imports the sibling's tracked entry, which imports a generated file git ignores. A
  // non-deterministic generated file must not move the story hash; a change to the tracked file
  // behind it still must — the sibling mirror of the leaf-inclusion suites above.
  const stats: Stats = {
    modules: [
      { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
      { id: 2, name: index, reasons: [{ moduleName: story }] },
      { id: 3, name: generated, reasons: [{ moduleName: index }] },
    ],
  };

  it("leaves the story hash alone when the sibling's gitignored generated file changes content, and moves it when the tracked import does", async () => {
    const { disk, input } = createFixture({ isUntracked: (candidate) => candidate === generated });
    disk.fileHashes = { [story]: 'S', [index]: 'I1', [generated]: 'G1' };
    const before = await buildManifest(stats, input);

    disk.fileHashes = { [story]: 'S', [index]: 'I1', [generated]: 'G2' };
    const generatedEdited = await buildManifest(stats, input);
    disk.fileHashes = { [story]: 'S', [index]: 'I2', [generated]: 'G1' };
    const indexEdited = await buildManifest(stats, input);

    const key = './src/Button.stories.tsx';
    expect(generatedEdited.storyFileHashes.get(key)).toBe(before.storyFileHashes.get(key));
    expect(indexEdited.storyFileHashes.get(key)).not.toBe(before.storyFileHashes.get(key));
  });
});
