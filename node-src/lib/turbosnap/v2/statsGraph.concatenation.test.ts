import { describe, expect, it } from 'vitest';

import { Stats } from '../../../types';
import { createFixture } from './__fixtures__/manifestFixtures';
import { readGraph, skipNothing } from './__fixtures__/statsGraphReader';

// These suites are about builder spellings: what webpack, rspack and Vite each call the same file,
// and what the graph reader makes of it. They assert on the graph, not on a hash — that the right
// edge exists and the right bytes were hashed. Whether an edge reaches a roll-up is graph.test.ts's
// job, and end-to-end in the manifest.hashing and manifest.relocation tests.

describe('readStatsGraph concatenated modules', () => {
  // Webpack/rspack concatenate the story and its local imports into one module: the module name
  // carries a ` + N modules` suffix and the real files live in `module.modules`.
  const concatenatedStory: Stats = {
    modules: [
      {
        id: 1,
        name: '/repo/packages/ui/src/Button.stories.tsx + 1 modules',
        modules: [
          { name: '/repo/packages/ui/src/Button.stories.tsx' },
          { name: '/repo/packages/ui/src/Button.tsx' },
        ],
        reasons: [{ moduleName: './storybook-stories.js' }],
      },
    ],
  };

  it('keys the story by its root file, stripping the concatenation suffix', async () => {
    const { input } = createFixture({
      fileHashes: {
        '/repo/packages/ui/src/Button.stories.tsx': 'S',
        '/repo/packages/ui/src/Button.tsx': 'B',
      },
    });
    const graph = await readGraph(concatenatedStory, input, skipNothing);

    expect([...graph.storyFiles]).toEqual(['./src/Button.stories.tsx']);
  });

  it('records each concatenated sub-file as a dependency of the root file, hashed by its own bytes', async () => {
    const { input } = createFixture({
      fileHashes: {
        '/repo/packages/ui/src/Button.stories.tsx': 'S',
        '/repo/packages/ui/src/Button.tsx': 'B',
      },
    });
    const graph = await readGraph(concatenatedStory, input, skipNothing);

    expect([...(graph.files.get('./src/Button.stories.tsx')?.dependencies ?? [])]).toContain(
      './src/Button.tsx'
    );
    expect(graph.hashes.get('./src/Button.tsx')).toBe('B');
  });

  // `storybook-builder-rsbuild` 3.3.0/3.3.1 fill `modules` with the record's require-contexts rather
  // than its concatenated files, and omit the root file. Reading the root from `modules` yielded a
  // glob, which has no file on disk, so while story detection treated any off-disk importer as a
  // story importer, the whole record was promoted to one and every module it imports became a story
  // file.
  const contextsInModules: Stats = {
    modules: [
      {
        id: 1,
        name: './node_modules/storybook/dist/csf/index.js + 11 modules',
        modules: [{ name: './node_modules/storybook/dist/csf/*.js' }],
        reasons: [{ moduleName: './storybook-config-entry.js' }],
      },
      {
        id: 2,
        name: './node_modules/storybook/dist/instrumenter/index.js',
        reasons: [{ moduleName: './node_modules/storybook/dist/csf/index.js + 11 modules' }],
      },
    ],
  };

  it('roots a module at its own name when `modules` holds contexts rather than concatenated files', async () => {
    // The glob has no file on disk, which is what promoted the record to a story importer when the
    // root was read from `modules`.
    const { input } = createFixture({
      isAbsent: (candidate) => candidate.includes('*.js'),
      fileHashes: {
        '/repo/packages/ui/node_modules/storybook/dist/csf/index.js': 'C',
        '/repo/packages/ui/node_modules/storybook/dist/instrumenter/index.js': 'I',
      },
    });

    const graph = await readGraph(contextsInModules, input, skipNothing);

    // The record keys by its own name, so it stays a real file rather than becoming a story
    // importer, and the module it imports is not a story file.
    expect(graph.files.has('./node_modules/storybook/dist/csf/index.js')).toBe(true);
    expect([...graph.storyFiles]).toEqual([]);
  });
});

describe('readStatsGraph suffix-equivalent story importer identity', () => {
  it('reads the same graph when only the story-entry reason gains a concatenation suffix', async () => {
    const story = '/repo/packages/ui/src/Button.stories.tsx';
    const stats = (storyImporter: string): Stats => ({
      modules: [{ id: 1, name: story, reasons: [{ moduleName: storyImporter }] }],
    });
    const { input } = createFixture({ fileHashes: { [story]: 'S' } });

    const plain = await readGraph(stats('./storybook-stories.js'), input, skipNothing);
    const concatenated = await readGraph(
      stats('./storybook-stories.js + 1 modules'),
      input,
      skipNothing
    );

    expect(concatenated).toEqual(plain);
  });
});

describe('readStatsGraph concatenated modules with rspack-style child names', () => {
  // rspack labels a concatenated child's `name` with the parent group name (e.g.
  // `./Button.stories.tsx + 1 modules`) rather than the child's own file. The real path is only in
  // `nameForCondition`. Without reading `nameForCondition` the child collapses onto the root file
  // and its content is never hashed.
  const rspackConcatenatedStory: Stats = {
    modules: [
      {
        id: 1,
        name: '/repo/packages/ui/src/Button.stories.tsx + 1 modules',
        nameForCondition: '/repo/packages/ui/src/Button.stories.tsx',
        modules: [
          {
            name: '/repo/packages/ui/src/Button.stories.tsx',
            nameForCondition: '/repo/packages/ui/src/Button.stories.tsx',
          },
          {
            // The buggy child: `name` is the group label, real file is in nameForCondition.
            name: '/repo/packages/ui/src/Button.stories.tsx + 1 modules',
            nameForCondition: '/repo/packages/ui/src/Button.tsx',
          },
        ],
        reasons: [{ moduleName: './storybook-stories.js' }],
      },
    ],
  };

  it('recovers the concatenated child file from nameForCondition and hashes its own bytes', async () => {
    const { input } = createFixture({
      fileHashes: {
        '/repo/packages/ui/src/Button.stories.tsx': 'S',
        '/repo/packages/ui/src/Button.tsx': 'B',
      },
    });
    const graph = await readGraph(rspackConcatenatedStory, input, skipNothing);

    expect([...graph.storyFiles]).toEqual(['./src/Button.stories.tsx']);
    expect([...(graph.files.get('./src/Button.stories.tsx')?.dependencies ?? [])]).toContain(
      './src/Button.tsx'
    );
    expect(graph.hashes.get('./src/Button.tsx')).toBe('B');
  });

  it('reads the same graph as minimal stats that re-emit the concatenated files by usable name', async () => {
    const story = '/repo/packages/ui/src/Button.stories.tsx';
    const implementation = '/repo/packages/ui/src/Button.tsx';
    const shimmedStats: Stats = {
      modules: [
        { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
        { id: 2, name: implementation, reasons: [{ moduleName: story }] },
      ],
    };
    const { input } = createFixture({ fileHashes: { [story]: 'S', [implementation]: 'B' } });

    const full = await readGraph(rspackConcatenatedStory, input, skipNothing);
    const shimmed = await readGraph(shimmedStats, input, skipNothing);

    expect(shimmed).toEqual(full);
  });
});
