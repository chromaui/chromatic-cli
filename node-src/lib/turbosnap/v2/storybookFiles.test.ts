import { describe, expect, it } from 'vitest';

import {
  DEFAULT_CONFIG_DIR,
  identity,
  makeFiles,
  makeHashes,
  NO_GLOBAL_ROOTS,
  NO_UNTRACED,
  storiesIn,
} from './__fixtures__/storybookFileGraph';
import { STORYBOOK_GLOBALS_KEY, STORYBOOK_PREVIEW_KEY } from './storybookFileKeys';
import { collectStorybookFiles } from './storybookFiles';

describe('collectStorybookFiles', () => {
  it('keys the preview subtree under the `preview` category', () => {
    const files = makeFiles({ './.storybook/preview.ts': [], './src/a.stories.tsx': [] });
    const hashes = makeHashes(['./.storybook/preview.ts', './src/a.stories.tsx']);

    const { storybookConfigHashes } = collectStorybookFiles(
      files,
      hashes,
      storiesIn(files),
      DEFAULT_CONFIG_DIR,
      NO_GLOBAL_ROOTS,
      NO_UNTRACED,
      identity,
      identity
    );

    expect([...storybookConfigHashes.keys()]).toContain(STORYBOOK_PREVIEW_KEY);
    expect([...storybookConfigHashes.keys()]).not.toContain('./.storybook/preview.ts');
  });

  it('matches every preview config extension Storybook accepts', () => {
    const previews = [
      './.storybook/preview.ts',
      './.storybook/preview.tsx',
      './.storybook/preview.js',
      './.storybook/preview.jsx',
      './.storybook/preview.mjs',
      './.storybook/preview.cjs',
    ];
    const { storybookConfigHashes, attribution } = collectStorybookFiles(
      makeFiles(Object.fromEntries(previews.map((p) => [p, []]))),
      makeHashes(previews),
      new Set(),
      DEFAULT_CONFIG_DIR,
      NO_GLOBAL_ROOTS,
      NO_UNTRACED,
      identity,
      identity
    );

    // Every extension lands in the one shared `preview` home, so all six show up in its subtree.
    expect([...storybookConfigHashes.keys()]).toEqual([STORYBOOK_PREVIEW_KEY]);
    expect([...attribution.previewSubtree].sort()).toEqual([...previews].sort());
  });

  it('does not treat a file merely named preview outside the config dir as a config', () => {
    const files = makeFiles({ './src/preview.ts': [] });

    const { storybookConfigHashes, attribution } = collectStorybookFiles(
      files,
      makeHashes(['./src/preview.ts']),
      storiesIn(files),
      DEFAULT_CONFIG_DIR,
      NO_GLOBAL_ROOTS,
      NO_UNTRACED,
      identity,
      identity
    );

    expect([...storybookConfigHashes.keys()]).toEqual([STORYBOOK_GLOBALS_KEY]);
    expect([...attribution.storybookGlobals]).toEqual(['./src/preview.ts']);
  });

  it('does not treat a preview config under node_modules as the project preview', () => {
    const vendoredPreview = './node_modules/some-addon/.storybook/preview.ts';
    const vendoredTheme = './node_modules/some-addon/.storybook/theme.ts';
    const files = makeFiles({ [vendoredPreview]: [vendoredTheme], [vendoredTheme]: [] });

    const { storybookConfigHashes, attribution } = collectStorybookFiles(
      files,
      makeHashes([...files.keys()]),
      storiesIn(files),
      DEFAULT_CONFIG_DIR,
      NO_GLOBAL_ROOTS,
      NO_UNTRACED,
      identity,
      identity
    );

    expect([...storybookConfigHashes.keys()]).toEqual([STORYBOOK_GLOBALS_KEY]);
    expect([...attribution.previewSubtree]).toEqual([]);
    expect([...attribution.storybookGlobals].sort()).toEqual(
      [vendoredPreview, vendoredTheme].sort()
    );
  });

  it('finds the preview under a non-default config dir', () => {
    // A project with `-c src` has no `.storybook` at all; the preview lives at `./src/preview.ts` and
    // must be found there, not missed for not being literally named `.storybook`.
    const files = makeFiles({ './src/preview.ts': [] });

    const { storybookConfigHashes, attribution } = collectStorybookFiles(
      files,
      makeHashes(['./src/preview.ts']),
      storiesIn(files),
      './src',
      NO_GLOBAL_ROOTS,
      NO_UNTRACED,
      identity,
      identity
    );

    expect([...storybookConfigHashes.keys()]).toEqual([STORYBOOK_PREVIEW_KEY]);
    expect([...attribution.previewSubtree]).toEqual(['./src/preview.ts']);
  });

  it('rolls a file the preview and one story both import into the preview subtree, not just the story', () => {
    // A theme shared between the preview and Button.stories, under a non-default config dir.
    // Missing the preview there would make the theme storyReachable only, so
    // editing it moves Button's hash but not the preview's, and Badge (which never imports it) is
    // never recaptured despite the preview affecting every story.
    const shared = './src/theme.ts';
    const files = makeFiles({
      './config/preview.ts': [shared],
      [shared]: [],
      './src/Button.stories.tsx': [shared],
      './src/Badge.stories.tsx': [],
    });
    const hashes = makeHashes([...files.keys()]);

    const { attribution } = collectStorybookFiles(
      files,
      hashes,
      storiesIn(files),
      './config',
      NO_GLOBAL_ROOTS,
      NO_UNTRACED,
      identity,
      identity
    );

    expect(attribution.previewSubtree.has(shared)).toBe(true);
    expect(attribution.storyReachable.has(shared)).toBe(true);
  });

  it('unions every preview subtree into the one `preview` roll-up', () => {
    // The `preview` entry covers all preview configs together, so both subtrees feed the single
    // rolled-up hash and a change to either moves it.
    const files = makeFiles({
      './.storybook/preview.ts': ['./.storybook/themeA.ts'],
      './.storybook/themeA.ts': [],
      './.storybook/preview.js': ['./.storybook/themeB.ts'],
      './.storybook/themeB.ts': [],
    });
    const hashes = makeHashes([...files.keys()]);

    const { storybookConfigHashes } = collectStorybookFiles(
      files,
      hashes,
      storiesIn(files),
      DEFAULT_CONFIG_DIR,
      NO_GLOBAL_ROOTS,
      NO_UNTRACED,
      identity,
      identity
    );

    expect([...storybookConfigHashes.keys()]).toEqual([STORYBOOK_PREVIEW_KEY]);
    // The identity hash makes the roll-up read as the paths that went into it: both themes are there.
    expect(storybookConfigHashes.get(STORYBOOK_PREVIEW_KEY)).toContain('themeA');
    expect(storybookConfigHashes.get(STORYBOOK_PREVIEW_KEY)).toContain('themeB');
  });

  it('rolls files reached by no story and no preview into globals', () => {
    const files = makeFiles({ './node_modules/react-dom/index.js': [] });

    const { storybookConfigHashes, attribution } = collectStorybookFiles(
      files,
      makeHashes(['./node_modules/react-dom/index.js']),
      storiesIn(files),
      DEFAULT_CONFIG_DIR,
      NO_GLOBAL_ROOTS,
      NO_UNTRACED,
      identity,
      identity
    );

    expect([...storybookConfigHashes.keys()]).toEqual([STORYBOOK_GLOBALS_KEY]);
    expect([...attribution.storybookGlobals]).toEqual(['./node_modules/react-dom/index.js']);
  });

  it('omits the globals entry entirely when every file has a home', () => {
    const files = makeFiles({
      './src/a.stories.tsx': ['./src/button.tsx'],
      './src/button.tsx': [],
    });

    const { storybookConfigHashes } = collectStorybookFiles(
      files,
      makeHashes(['./src/a.stories.tsx', './src/button.tsx']),
      storiesIn(files),
      DEFAULT_CONFIG_DIR,
      NO_GLOBAL_ROOTS,
      NO_UNTRACED,
      identity,
      identity
    );

    expect([...storybookConfigHashes.keys()]).toEqual([]);
  });

  it('rolls a file hashed but absent from the graph into globals', () => {
    // A file inside a concatenated module is hashed but recorded only under the concatenation root,
    // so seeding globals from `files` rather than `hashes` would leave it hashed nowhere.
    const { attribution } = collectStorybookFiles(
      makeFiles({}),
      makeHashes(['./src/inlined.ts']),
      new Set(),
      DEFAULT_CONFIG_DIR,
      NO_GLOBAL_ROOTS,
      NO_UNTRACED,
      identity,
      identity
    );

    expect([...attribution.storybookGlobals]).toEqual(['./src/inlined.ts']);
  });

  it('partitions every hashed file into at least one home', () => {
    const files = makeFiles({
      './src/a.stories.tsx': ['./src/button.tsx'],
      './src/button.tsx': [],
      './.storybook/preview.ts': ['./.storybook/theme.ts'],
      './.storybook/theme.ts': [],
      './node_modules/react-dom/index.js': [],
    });
    const hashes = makeHashes([...files.keys()]);

    const { attribution } = collectStorybookFiles(
      files,
      hashes,
      storiesIn(files),
      DEFAULT_CONFIG_DIR,
      NO_GLOBAL_ROOTS,
      NO_UNTRACED,
      identity,
      identity
    );

    const homed = new Set([
      ...attribution.storyReachable,
      ...attribution.previewSubtree,
      ...attribution.storybookGlobals,
    ]);
    expect([...homed].sort()).toEqual([...hashes.keys()].sort());
  });

  it('reports a file in both a story subtree and a preview subtree under both homes', () => {
    // The two named homes are not mutually exclusive; only the globals seed is defined by absence.
    const shared = './src/tokens.ts';
    const files = makeFiles({
      './src/a.stories.tsx': [shared],
      './.storybook/preview.ts': [shared],
      [shared]: [],
    });

    const { attribution } = collectStorybookFiles(
      files,
      makeHashes([...files.keys()]),
      storiesIn(files),
      DEFAULT_CONFIG_DIR,
      NO_GLOBAL_ROOTS,
      NO_UNTRACED,
      identity,
      identity
    );

    expect(attribution.storyReachable.has(shared)).toBe(true);
    expect(attribution.previewSubtree.has(shared)).toBe(true);
    expect(attribution.storybookGlobals.has(shared)).toBe(false);
  });

  it('leaves synthetic nodes out of the attribution, since they are never hashed', () => {
    // The walks pass through globs, externals and virtual modules; only real files are reported.
    const files = makeFiles({
      './src/a.stories.tsx': ['virtual:stories'],
      'virtual:stories': [],
      './.storybook/preview.ts': ['glob:./src/**'],
      'glob:./src/**': [],
    });

    const { attribution } = collectStorybookFiles(
      files,
      makeHashes(['./src/a.stories.tsx', './.storybook/preview.ts']),
      storiesIn(files),
      DEFAULT_CONFIG_DIR,
      NO_GLOBAL_ROOTS,
      NO_UNTRACED,
      identity,
      identity
    );

    expect([...attribution.storyReachable]).toEqual(['./src/a.stories.tsx']);
    expect([...attribution.previewSubtree]).toEqual(['./.storybook/preview.ts']);
  });

  it('skips a preview config that has no content hash', () => {
    const files = makeFiles({ './.storybook/preview.ts': [] });

    const { storybookConfigHashes } = collectStorybookFiles(
      files,
      new Map(),
      storiesIn(files),
      DEFAULT_CONFIG_DIR,
      NO_GLOBAL_ROOTS,
      NO_UNTRACED,
      identity,
      identity
    );

    expect([...storybookConfigHashes.keys()]).toEqual([]);
  });
});
