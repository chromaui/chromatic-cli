import { describe, expect, it } from 'vitest';

import { Stats } from '../../../types';
import { createFixture, syntheticAbsent } from './__fixtures__/manifestFixtures';
import { readGraph, skipNothing } from './__fixtures__/statsGraphReader';
import { SKIPPED_HASH } from './graph';

// These suites are about builder spellings: what webpack, rspack and Vite each call the same file,
// and what the graph reader makes of it. They assert on the graph, not on a hash — that the right
// edge exists and the right bytes were hashed. Whether an edge reaches a roll-up is graph.test.ts's
// job, and end-to-end in the manifest.hashing and manifest.relocation tests.

describe('readStatsGraph unhashable paths', () => {
  it('skips an inline data URL rather than treating it as a file path', async () => {
    const dataUrl = `data:font/ttf;base64,AAAAAAAAAAAAAAAAAA`;
    const { input } = createFixture();

    const graph = await readGraph(
      { modules: [{ id: 1, name: dataUrl, reasons: [] }] },
      {
        ...input,
        projectFiles: {
          ...input.projectFiles,
          isFile: (absolutePath) => {
            if (absolutePath.includes(dataUrl)) {
              throw new Error('ENAMETOOLONG: name too long');
            }
            return input.projectFiles.isFile(absolutePath);
          },
        },
      },
      skipNothing
    );

    expect(graph.hashes.size).toBe(0);
    expect(
      graph.files.has(dataUrl),
      'expected dataUrl to be in the list of files found in the graph'
    ).toBe(true);
  });

  it('asks the disk about a NUL-escaped filename by its real name', async () => {
    // Webpack escapes a literal `#` in a filename as `\0#`, so we need to unescape it to get the
    // real path on disk.
    const escaped = '/repo/packages/ui/node_modules/es5-ext/array/\0#/e-index-of.js';
    const onDisk = '/repo/packages/ui/node_modules/es5-ext/array/#/e-index-of.js';

    const { input } = createFixture({ fileHashes: { [onDisk]: 'E' } });
    const graph = await readGraph(
      { modules: [{ id: 1, name: escaped, reasons: [] }] },
      {
        ...input,
        projectFiles: {
          ...input.projectFiles,
          isFile: (absolutePath) => {
            if (absolutePath.includes('\0')) {
              throw new TypeError("The argument 'path' must be a string without null bytes (\0)");
            }
            return input.projectFiles.isFile(absolutePath);
          },
        },
      },
      skipNothing
    );

    expect(graph.hashes.get('./node_modules/es5-ext/array/#/e-index-of.js')).toBe('E');
    expect(graph.files.has('./node_modules/es5-ext/array/#/e-index-of.js')).toBe(true);
  });

  it('skips a module named after a directory rather than failing the read', async () => {
    const story = '/repo/packages/ui/src/Button.stories.tsx';
    // rspack names one record after a directory on `storybook-builder-rsbuild` 3.3.0/3.3.1. Reading
    // it throws EISDIR, which would fail the whole manifest.
    const directory = '/repo/packages/ui/node_modules/@storybook/react/dist/';

    const { input } = createFixture({
      fileHashes: { [story]: 'S' },
      // The record's `modules` entry is a directory on disk; reading it throws EISDIR, so the adapter
      // reports it as not a file and the reader leaves it unhashed.
      directories: { [directory]: [] },
    });
    const graph = await readGraph(
      {
        modules: [
          { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
          { id: 2, name: story, modules: [{ name: directory }], reasons: [] },
        ],
      },
      input,
      skipNothing
    );

    expect([...graph.storyFiles]).toEqual(['./src/Button.stories.tsx']);
    expect(graph.hashes.has('./node_modules/@storybook/react/dist')).toBe(false);
  });
});

describe('readStatsGraph missing names', () => {
  it('skips reasons with a null moduleName without dropping the story', async () => {
    const { input } = createFixture({
      fileHashes: { '/repo/packages/ui/src/Button.stories.tsx': 'S' },
    });
    const stats: Stats = {
      modules: [
        {
          id: 1,
          name: '/repo/packages/ui/src/Button.stories.tsx',
          // An entry reason carries `moduleName: null`; the stories-entry reason must still apply.
          reasons: [{ moduleName: null }, { moduleName: './storybook-stories.js' }],
        },
      ],
    };

    const graph = await readGraph(stats, input, skipNothing);

    expect([...graph.storyFiles]).toEqual(['./src/Button.stories.tsx']);
  });

  it('uses module.modules when module.name is absent', async () => {
    const { input } = createFixture({
      fileHashes: {
        '/repo/packages/ui/src/Button.stories.tsx': 'S',
        '/repo/packages/ui/src/Button.tsx': 'B',
      },
    });
    const stats: Stats = {
      modules: [
        {
          id: 1,
          name: null as unknown as string,
          modules: [
            { name: '/repo/packages/ui/src/Button.stories.tsx' },
            { name: '/repo/packages/ui/src/Button.tsx' },
          ],
          reasons: [{ moduleName: './storybook-stories.js' }],
        },
      ],
    };

    const graph = await readGraph(stats, input, skipNothing);

    expect([...graph.storyFiles]).toEqual(['./src/Button.stories.tsx']);
    expect([...(graph.files.get('./src/Button.stories.tsx')?.dependencies ?? [])]).toContain(
      './src/Button.tsx'
    );
  });
});

describe('readStatsGraph unhashable files', () => {
  it('leaves a file missing on disk out of the hashes and gives its node an empty hash', async () => {
    const story = '/repo/packages/ui/src/Button.stories.tsx';
    const missing = '/repo/packages/ui/src/missing.ts';

    const { input } = createFixture({
      isAbsent: (candidate) => candidate === missing,
      // The missing file has a content hash on the fixture disk, so this pins that absence wins
      // over the bytes: a name with no file contributes nothing, whatever it would have hashed to.
      fileHashes: { [story]: 'S', [missing]: 'WOULD-BE-A' },
    });
    const graph = await readGraph(
      {
        modules: [
          { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
          { id: 2, name: missing, reasons: [{ moduleName: story }] },
        ],
      },
      input,
      skipNothing
    );

    expect(graph.hashes.has('./src/missing.ts')).toBe(false);
    expect(graph.files.get('./src/missing.ts')?.hash).toBe('');
  });
});

describe('readStatsGraph hashing failures', () => {
  it('fails the read rather than returning a graph missing a file it could not read', async () => {
    // Unreadability is a bug, not an answer: a manifest built without those bytes would silently
    // under-capture, so this propagates to the entry point and bails TurboSnap to v1.
    const { input } = createFixture();
    const story = '/repo/packages/ui/src/Button.stories.tsx';
    const unreadable = new Error(`Could not hash ${story}: EACCES: permission denied`);

    await expect(
      readGraph(
        { modules: [{ id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] }] },
        {
          ...input,
          projectFiles: { ...input.projectFiles, hashAll: () => Promise.reject(unreadable) },
        },
        skipNothing
      )
    ).rejects.toThrow(story);
  });
});

describe('readStatsGraph global composition roots', () => {
  // Builders use different names for the generated modules that load preview annotations. These
  // cases verify that each supported name resolves to the canonical path stored in the graph.
  const annotation = '/repo/packages/ui/node_modules/@storybook/react/dist/entry-preview.js';

  function statsImportedFrom(rootSpelling: string): Stats {
    return { modules: [{ id: 1, name: annotation, reasons: [{ moduleName: rootSpelling }] }] };
  }

  it.each([
    // Webpack, plus Rsbuild's version without the leading `./`.
    ['./storybook-config-entry.js', './storybook-config-entry.js'],
    ['storybook-config-entry.js', './storybook-config-entry.js'],
    // Rspack and Rsbuild cache the generated entry under `node_modules`.
    [
      './node_modules/.cache/storybook-rsbuild-builder/storybook-config-entry.js',
      './node_modules/.cache/storybook-rsbuild-builder/storybook-config-entry.js',
    ],
    [
      './node_modules/.cache/storybook/storybook-rsbuild-builder/storybook-config-entry.js',
      './node_modules/.cache/storybook/storybook-rsbuild-builder/storybook-config-entry.js',
    ],
    // Vite's app module, plus the annotations module used by Storybook 10. Stats may report either
    // the raw virtual ID or its resolved form.
    [
      '/virtual:/@storybook/builder-vite/vite-app.js',
      '/virtual:/@storybook/builder-vite/vite-app.js',
    ],
    ['virtual:@storybook/builder-vite/vite-app.js', 'virtual:@storybook/builder-vite/vite-app.js'],
    [
      '/virtual:/@storybook/builder-vite/project-annotations.js',
      '/virtual:/@storybook/builder-vite/project-annotations.js',
    ],
    [
      'virtual:@storybook/builder-vite/project-annotations.js',
      'virtual:@storybook/builder-vite/project-annotations.js',
    ],
  ])('recognizes %s as a global composition root', async (spelling, canonical) => {
    const { input } = createFixture({ fileHashes: { [annotation]: 'EP' } });

    const graph = await readGraph(statsImportedFrom(spelling), input, skipNothing);

    expect([...graph.globalRoots]).toEqual([canonical]);
  });

  it('finds the same root when stats paths are anchored outside the project root', async () => {
    // In this monorepo fixture, relative stats paths start at `/repo` while the Storybook project is
    // under `/repo/packages/ui`. The root must therefore be stored with a `../../` prefix.
    const { input } = createFixture({ fileHashes: { [annotation]: 'EP' } });

    const graph = await readGraph(
      statsImportedFrom('./storybook-config-entry.js'),
      {
        ...input,
        statsRoot: '/repo',
      },
      skipNothing
    );

    expect([...graph.globalRoots]).toEqual(['../../storybook-config-entry.js']);
  });

  it('reports no root when the graph contains none', async () => {
    const story = '/repo/packages/ui/src/Button.stories.tsx';
    const { input } = createFixture({ fileHashes: { [story]: 'S' } });

    const graph = await readGraph(
      { modules: [{ id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] }] },
      input,
      skipNothing
    );

    // The stories entry loads story modules, not global annotations, so it is not a global root.
    expect([...graph.globalRoots]).toEqual([]);
  });
});

describe('readStatsGraph skipped files', () => {
  const story = '/repo/packages/ui/src/Button.stories.tsx';
  const generated = '/repo/packages/ui/src/generated/schema.ts';
  const stats: Stats = {
    modules: [
      { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
      { id: 2, name: generated, reasons: [{ moduleName: story }] },
    ],
  };

  // The story reaches the given file only through the generated file, as through a barrel.
  function throughBarrel(behind: string): Stats {
    return {
      modules: [...stats.modules, { id: 3, name: behind, reasons: [{ moduleName: generated }] }],
    };
  }

  it('keeps a skipped file in the graph as a node with the skipped hash, and records it', async () => {
    const { input } = createFixture({ fileHashes: { [story]: 'S', [generated]: 'G' } });

    const graph = await readGraph(stats, input, (candidate) =>
      candidate === generated ? 'untracked' : undefined
    );

    expect(graph.hashes.get('./src/generated/schema.ts')).toBe(SKIPPED_HASH);
    expect(graph.files.get('./src/generated/schema.ts')?.hash).toBe(SKIPPED_HASH);
    expect([...(graph.files.get('./src/Button.stories.tsx')?.dependencies ?? [])]).toEqual([
      './src/generated/schema.ts',
    ]);
    expect([...graph.skippedFiles]).toEqual([['./src/generated/schema.ts', 'untracked']]);
  });

  it('severs the edges of an untraced file and reports what they led to, since v1 stops its trace there', async () => {
    const button = '/repo/packages/ui/src/Button.tsx';
    const { input } = createFixture({
      fileHashes: { [story]: 'S', [generated]: 'G', [button]: 'B' },
    });

    const graph = await readGraph(throughBarrel(button), input, (candidate) =>
      candidate === generated ? 'untraced' : undefined
    );

    expect([...(graph.files.get('./src/Button.stories.tsx')?.dependencies ?? [])]).toEqual([
      './src/generated/schema.ts',
    ]);
    expect([...(graph.files.get('./src/generated/schema.ts')?.dependencies ?? [])]).toEqual([]);
    expect(graph.hashes.get('./src/Button.tsx')).toBe('B');
    expect([...graph.untracedSubtrees].sort()).toEqual([
      './src/Button.tsx',
      './src/generated/schema.ts',
    ]);
  });

  it('keeps the edges of a gitignored file, so a tracked file behind a generated barrel still reaches the story', async () => {
    const button = '/repo/packages/ui/src/Button.tsx';
    const { input } = createFixture({
      fileHashes: { [story]: 'S', [generated]: 'G', [button]: 'B' },
    });

    const graph = await readGraph(throughBarrel(button), input, (candidate) =>
      candidate === generated ? 'untracked' : undefined
    );

    expect([...(graph.files.get('./src/generated/schema.ts')?.dependencies ?? [])]).toEqual([
      './src/Button.tsx',
    ]);
    expect([...graph.untracedSubtrees]).toEqual([]);
  });

  it('still detects a skipped story file as a story file', async () => {
    const { input } = createFixture({ fileHashes: { [story]: 'S', [generated]: 'G' } });

    const graph = await readGraph(stats, input, (candidate) =>
      candidate === story ? 'untraced' : undefined
    );

    expect([...graph.storyFiles]).toEqual(['./src/Button.stories.tsx']);
    expect(graph.hashes.get('./src/Button.stories.tsx')).toBe(SKIPPED_HASH);
  });

  it('never asks the rule about a path with no file on disk', async () => {
    const asked: string[] = [];
    const { input } = createFixture({
      isAbsent: (candidate) => candidate === generated || syntheticAbsent(candidate),
    });

    await readGraph(stats, input, (candidate) => {
      asked.push(candidate);
      return undefined;
    });

    expect(asked).toEqual([story]);
  });
});
