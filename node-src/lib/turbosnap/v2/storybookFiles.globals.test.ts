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
import { SKIPPED_HASH } from './graph';
import { STORYBOOK_GLOBALS_KEY } from './storybookFileKeys';
import { collectStorybookFiles } from './storybookFiles';

describe('collectStorybookFiles', () => {
  it('keeps a file both a story-reachable and a storybookGlobals file import in globals', () => {
    const entryPreview = './node_modules/@storybook/react/dist/entry-preview.js';
    const react = './node_modules/react/index.js';
    const files = makeFiles({
      './src/a.stories.tsx': [react],
      [entryPreview]: [react],
      [react]: [],
    });

    const before = collectStorybookFiles(
      files,
      makeHashes([...files.keys()]),
      storiesIn(files),
      DEFAULT_CONFIG_DIR,
      NO_GLOBAL_ROOTS,
      NO_UNTRACED,
      identity,
      identity
    );

    const changedHashes = makeHashes([...files.keys()]);
    changedHashes.set(react, 'hash-react-v2');
    const after = collectStorybookFiles(
      files,
      changedHashes,
      storiesIn(files),
      DEFAULT_CONFIG_DIR,
      NO_GLOBAL_ROOTS,
      NO_UNTRACED,
      identity,
      identity
    );

    expect(before.attribution.storyReachable.has(react)).toBe(true);
    expect(before.attribution.storybookGlobals.has(react)).toBe(true);
    expect(after.storybookConfigHashes.get(STORYBOOK_GLOBALS_KEY)).not.toBe(
      before.storybookConfigHashes.get(STORYBOOK_GLOBALS_KEY)
    );
  });

  it('stops the globals walk at story files', () => {
    // The config entry reaches the stories glob, which reaches every story. Following that edge would
    // put every component into globals and make every change a whole-Storybook change.
    const files = makeFiles({
      './node_modules/@storybook/core/entry.js': ['glob:./src/**/*.stories.tsx'],
      'glob:./src/**/*.stories.tsx': ['./src/a.stories.tsx'],
      './src/a.stories.tsx': ['./src/button.tsx'],
      './src/button.tsx': [],
    });
    const hashes = makeHashes([
      './node_modules/@storybook/core/entry.js',
      './src/a.stories.tsx',
      './src/button.tsx',
    ]);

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

    expect([...attribution.storybookGlobals]).toEqual(['./node_modules/@storybook/core/entry.js']);
  });

  it('pulls a project component into globals when a global reaches it off the story path', () => {
    // A decorator in the config dir imports Button directly. Button is story-reachable as well, but
    // the globals walk stops only at story files, so the non-story edge still makes Button a global:
    // the decorator wraps every story, so a Button change has to retest all of them.
    const button = './src/button.tsx';
    const decorators = './.storybook/decorators.ts';
    const files = makeFiles({
      './node_modules/@storybook/core/entry.js': [decorators],
      [decorators]: [button],
      './src/a.stories.tsx': [button],
      [button]: [],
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

    expect(attribution.storyReachable.has(button)).toBe(true);
    expect(attribution.storybookGlobals.has(button)).toBe(true);
    // The story file itself is never a seed and is never walked into, so it stays out.
    expect(attribution.storybookGlobals.has('./src/a.stories.tsx')).toBe(false);
  });

  it('leaves the preview subtree to its own roll-up when the globals closure reaches it', () => {
    // The globals walk reaches the preview through Storybook's core entry. Preview files are removed
    // from globals because the separate `preview` roll-up already tracks them.
    const files = makeFiles({
      './node_modules/@storybook/core/entry.js': ['./.storybook/preview.ts'],
      './.storybook/preview.ts': ['./.storybook/theme.ts'],
      './.storybook/theme.ts': [],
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

    expect([...attribution.storybookGlobals]).toEqual(['./node_modules/@storybook/core/entry.js']);
    expect([...attribution.previewSubtree].sort()).toEqual([
      './.storybook/preview.ts',
      './.storybook/theme.ts',
    ]);
  });

  it('terminates on an import cycle among globals', () => {
    // Bundler graphs have cycles. The shared walk's visited set is what stops this one.
    const files = makeFiles({
      './node_modules/a/index.js': ['./node_modules/b/index.js'],
      './node_modules/b/index.js': ['./node_modules/a/index.js'],
    });

    const { attribution } = collectStorybookFiles(
      files,
      makeHashes([...files.keys()]),
      new Set(),
      DEFAULT_CONFIG_DIR,
      NO_GLOBAL_ROOTS,
      NO_UNTRACED,
      identity,
      identity
    );

    expect([...attribution.storybookGlobals].sort()).toEqual([
      './node_modules/a/index.js',
      './node_modules/b/index.js',
    ]);
  });

  it('leaves a file only stories reach out of globals', () => {
    const files = makeFiles({
      './src/a.stories.tsx': ['./src/button.tsx'],
      './src/button.tsx': ['./node_modules/lodash/index.js'],
      './node_modules/lodash/index.js': [],
      './node_modules/react-dom/index.js': [],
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

    expect([...attribution.storybookGlobals]).toEqual(['./node_modules/react-dom/index.js']);
  });
});

describe('collectStorybookFiles behind an untraced wall', () => {
  // The story imports button.tsx only through an untraced barrel. The stats reader already cut the
  // barrel's edges, so from this function's point of view button.tsx is hashed but no story reaches
  // it. That is normally the sign of a global whose edge the builder left out of the stats, so the
  // fallback would adopt it, and then a change to button.tsx would recapture every story. The user
  // untraced it to recapture none, which is why the reader also passes the files behind the wall.
  const story = './src/a.stories.tsx';
  const barrel = './src/components/index.ts';
  const button = './src/components/button.tsx';

  it('does not adopt a file as a global when only an untraced file reaches it', () => {
    const files = makeFiles({ [story]: [barrel], [barrel]: [], [button]: [] });
    const hashes = new Map([...makeHashes([story, button]), [barrel, SKIPPED_HASH]]);

    const { storybookConfigHashes, attribution } = collectStorybookFiles(
      files,
      hashes,
      new Set([story]),
      DEFAULT_CONFIG_DIR,
      NO_GLOBAL_ROOTS,
      new Set([barrel, button]),
      identity,
      identity
    );

    expect([...storybookConfigHashes.keys()]).not.toContain(STORYBOOK_GLOBALS_KEY);
    expect([...attribution.storybookGlobals]).toEqual([]);
    expect([...attribution.storyReachable]).toEqual([story]);
  });

  // Untracing walls off only the paths through the untraced file. A global that the composition
  // root imports on its own is still a global, just as a story that imports a file directly still
  // reaches it; untrace the global itself to take it out.
  it('still adopts the file as a global when a composition root imports it directly', () => {
    const configEntry = './storybook-config-entry.js';
    const files = makeFiles({
      [configEntry]: [button],
      [story]: [barrel],
      [barrel]: [],
      [button]: [],
    });
    const hashes = new Map([...makeHashes([story, button]), [barrel, SKIPPED_HASH]]);

    const { attribution } = collectStorybookFiles(
      files,
      hashes,
      new Set([story]),
      DEFAULT_CONFIG_DIR,
      new Set([configEntry]),
      new Set([barrel, button]),
      identity,
      identity
    );

    expect([...attribution.storybookGlobals]).toEqual([button]);
  });
});

describe('collectStorybookFiles with a detected global composition root', () => {
  // `configEntry` represents a builder-generated module that loads global preview annotations. It is
  // synthetic, so it has no content hash and must be passed as an explicit traversal root. The story
  // also imports one annotation, which verifies that a file can be both global and story-reachable.
  const configEntry = './storybook-config-entry.js';
  const annotation = './local-addon/preview.js';
  const runtime = './local-addon/runtime.js';
  const story = './src/a.stories.tsx';
  const storyOnlyHelper = './src/format.ts';

  const graph = {
    [configEntry]: [annotation, './.storybook/preview.ts'],
    [annotation]: [runtime],
    [runtime]: [],
    [story]: [annotation, storyOnlyHelper],
    [storyOnlyHelper]: [],
    './.storybook/preview.ts': [],
  };

  // Only real files have hashes; the synthetic composition root does not.
  const realFiles = [annotation, runtime, story, storyOnlyHelper, './.storybook/preview.ts'];

  function collect() {
    const files = makeFiles(graph);
    return collectStorybookFiles(
      files,
      makeHashes(realFiles),
      new Set([story]),
      DEFAULT_CONFIG_DIR,
      new Set([configEntry]),
      NO_UNTRACED,
      identity,
      identity
    );
  }

  it('keeps an annotation and its runtime global although a story reaches them too', () => {
    const { attribution } = collect();

    expect(attribution.storybookGlobals.has(annotation)).toBe(true);
    expect(attribution.storybookGlobals.has(runtime)).toBe(true);
    expect(attribution.storyReachable.has(annotation)).toBe(true);
    expect(attribution.storyReachable.has(runtime)).toBe(true);
  });

  it('leaves a helper only the story imports out of globals', () => {
    const { attribution } = collect();

    expect(attribution.storybookGlobals.has(storyOnlyHelper)).toBe(false);
    expect(attribution.storyReachable.has(storyOnlyHelper)).toBe(true);
  });

  it('leaves the preview the root reaches in the preview set alone', () => {
    const { attribution } = collect();

    expect(attribution.previewSubtree.has('./.storybook/preview.ts')).toBe(true);
    expect(attribution.storybookGlobals.has('./.storybook/preview.ts')).toBe(false);
  });

  it.each(['storyReachable', 'previewSubtree', 'storybookGlobals'] as const)(
    'reports no synthetic node in %s',
    (setName) => {
      const { attribution } = collect();

      expect([...attribution[setName]]).not.toContain(configEntry);
    }
  );
});
