import { describe, expect, it } from 'vitest';

import { Stats } from '../../../types';
import { createFixture, syntheticAbsent } from './__fixtures__/manifestFixtures';
import { readGraph, skipNothing } from './__fixtures__/statsGraphReader';
import { buildManifest, serializeManifest } from './manifest';

// These suites are about builder spellings: what webpack, rspack and Vite each call the same file,
// and what the graph reader makes of it. They assert on the graph, not on a hash — that the right
// edge exists and the right bytes were hashed. Whether an edge reaches a roll-up is graph.test.ts's
// job, and end-to-end in the manifest.hashing and manifest.relocation tests.

describe('readStatsGraph loader chain ids', () => {
  // Reduced from real Storybook builds of a story importing a CSS module. The story is imported
  // straight from the stories entry rather than through a lazy context, since the context is not
  // what is under test. The css-loader runtime names the loader chain as its importer; folded, that
  // reason is the CSS module, so the runtime joins the story's subtree.
  const story = '/repo/packages/ui/src/lib/PathDerived/PathDerived.stories.tsx';
  const css = '/repo/packages/ui/src/lib/PathDerived/styles.module.css';
  const cssKey = './src/lib/PathDerived/styles.module.css';

  const webpackChain =
    '../../node_modules/css-loader/dist/cjs.js??ruleSet[1].rules[4].use[1]!./src/lib/PathDerived/styles.module.css';
  const webpackRuntimeKey = '../../node_modules/css-loader/dist/runtime/api.js';
  // rsbuild emits no module record under the chain name; the chain only appears as a reason.
  const rsbuildChain =
    './src/lib/PathDerived/styles.module.css!=!../../node_modules/@rsbuild/core/compiled/css-loader/index.js??ruleSet[1].rules[3].use[1]!builtin:lightningcss-loader??ruleSet[1].rules[3].use[2]!./src/lib/PathDerived/styles.module.css';
  const rsbuildRuntimeKey = '../../node_modules/@rsbuild/core/compiled/css-loader/api.js';

  it.each([
    {
      name: 'a webpack loader chain reason',
      runtimeKey: webpackRuntimeKey,
      runtime: '/repo/node_modules/css-loader/dist/runtime/api.js',
      modules: [
        { id: 2, name: cssKey, nameForCondition: css, reasons: [{ moduleName: story }] },
        { id: 3, name: webpackChain, nameForCondition: css, reasons: [{ moduleName: cssKey }] },
        {
          id: 4,
          name: webpackRuntimeKey,
          nameForCondition: '/repo/node_modules/css-loader/dist/runtime/api.js',
          // The second reason is the runtime's own "cjs self exports reference".
          reasons: [{ moduleName: webpackChain }, { moduleName: webpackRuntimeKey }],
        },
      ],
    },
    {
      name: 'an rsbuild inline match resource reason',
      runtimeKey: rsbuildRuntimeKey,
      runtime: '/repo/node_modules/@rsbuild/core/compiled/css-loader/api.js',
      modules: [
        { id: 2, name: cssKey, reasons: [{ moduleName: story }] },
        {
          id: 4,
          name: rsbuildRuntimeKey,
          reasons: [{ moduleName: rsbuildChain }, { moduleName: rsbuildRuntimeKey }],
        },
      ],
    },
  ])('links $name to the resource it loads', async ({ runtimeKey, runtime, modules }) => {
    const stats: Stats = {
      modules: [
        { id: 1, name: story, reasons: [{ moduleName: './storybook-stories.js' }] },
        ...modules,
      ],
    };
    const { input } = createFixture({
      isAbsent: syntheticAbsent,
      fileHashes: { [story]: 'S', [css]: 'C', [runtime]: 'R' },
    });

    const manifest = await buildManifest(stats, input);
    const serialized = serializeManifest(manifest);

    expect(serialized.files[cssKey].dependencies).toContain(runtimeKey);
    expect(Object.keys(serialized.files).filter((key) => key.includes('!'))).toEqual([]);
    expect(manifest.attribution.storyReachable.has(runtimeKey)).toBe(true);
    expect(manifest.attribution.storybookGlobals.has(runtimeKey)).toBe(false);
  });
});

describe('readStatsGraph proxy and query ids', () => {
  it('does not link a folded block id to its own file as a dependency', async () => {
    // A Vue SFC's script block is a proxy for the SFC file itself: folded, the importer and the
    // imported are the same file, and the self-edge would otherwise survive serialization.
    const { input } = createFixture({ fileHashes: { '/repo/packages/ui/src/Foo.vue': 'F' } });
    const stats: Stats = {
      modules: [
        {
          id: 1,
          name: './src/Foo.vue?vue&type=script&lang.ts',
          reasons: [{ moduleName: './src/Foo.vue' }],
        },
      ],
    };

    const graph = await readGraph(stats, input, skipNothing);

    expect(graph.files.get('./src/Foo.vue')?.hash).toBe('F');
    expect([...(graph.files.get('./src/Foo.vue')?.dependencies ?? [])]).toEqual([]);
  });

  it('does not link a concatenated member that folds onto the root', async () => {
    const { input } = createFixture({ fileHashes: { '/repo/packages/ui/src/Foo.vue': 'F' } });
    const stats: Stats = {
      modules: [
        {
          id: 1,
          name: './src/Foo.vue?vue&type=script&lang.ts',
          modules: [{ name: '\0./src/Foo.vue?vue&type=script&lang.ts' }],
        },
      ],
    };

    const graph = await readGraph(stats, input, skipNothing);

    expect(graph.files.has('./src/Foo.vue')).toBe(true);
    expect([...(graph.files.get('./src/Foo.vue')?.dependencies ?? [])]).toEqual([]);
  });

  it('never asks the disk about bare-NUL or opaque proxy ids', async () => {
    const asked: string[] = [];
    const { input } = createFixture();
    const ids = [
      '\0commonjsHelpers.js',
      '\0vite/preload-helper.js',
      '\0/@data-uri/data:text/javascript,export default 1',
    ];

    const graph = await readGraph(
      { modules: ids.map((name, index) => ({ id: index + 1, name, reasons: [] })) },
      {
        ...input,
        projectFiles: {
          ...input.projectFiles,
          isFile: (absolutePath) => {
            asked.push(absolutePath);
            return input.projectFiles.isFile(absolutePath);
          },
        },
      },
      skipNothing
    );

    expect(asked).toEqual([]);
    for (const id of ids) {
      expect(graph.files.get(id)?.hash).toBe('');
    }
    expect(graph.hashes.size).toBe(0);
    // Unfolded, a bare-NUL id would key as a phantom on-disk path; folded, it keeps its raw id.
    expect(graph.files.has('./commonjsHelpers.js')).toBe(false);
  });

  it('keeps a CommonJS proxy dependency through serialization', async () => {
    // The measured regression this fold exists for: Button.tsx imports jsx-runtime through a Rollup
    // CommonJS proxy id. Unfolded, the proxy keys as a phantom node with no hash, so serialization
    // drops the edge and editing jsx-runtime.js recaptures nothing.
    const { input } = createFixture({
      fileHashes: {
        '/repo/packages/ui/src/Button.stories.tsx': 'S',
        '/repo/packages/ui/src/Button.tsx': 'B',
        '/repo/node_modules/react/jsx-runtime.js': 'J',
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
          name: '/repo/packages/ui/src/Button.tsx',
          reasons: [{ moduleName: '/repo/packages/ui/src/Button.stories.tsx' }],
        },
        {
          id: 3,
          name: '\0./../../node_modules/react/jsx-runtime.js?commonjs-module',
          reasons: [{ moduleName: '/repo/packages/ui/src/Button.tsx' }],
        },
        {
          id: 4,
          name: '\0commonjsHelpers.js',
          reasons: [{ moduleName: '/repo/packages/ui/src/Button.tsx' }],
        },
      ],
    };

    const serialized = serializeManifest(await buildManifest(stats, input));

    expect(serialized.files['./src/Button.tsx'].dependencies).toContain(
      '../../node_modules/react/jsx-runtime.js'
    );
    expect(serialized.files['./src/Button.tsx'].dependencies).not.toContain('\0commonjsHelpers.js');
    // No phantom key carries the builder's spelling, and synthetic ids keep their raw spelling.
    expect(
      Object.keys(serialized.files).filter((key) => key.includes('?') || key.includes('\0'))
    ).toEqual([]);
  });
});
