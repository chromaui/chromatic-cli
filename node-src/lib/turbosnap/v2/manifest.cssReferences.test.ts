import { describe, expect, it } from 'vitest';

import { Stats } from '../../../types';
import { createFixture, projectRoot } from './__fixtures__/manifestFixtures';
import { buildManifest, TurboSnapManifest } from './manifest';

// Vite resolves the files CSS references with `url()`, `@font-face` and `@import` itself, so its
// stats list the stylesheet but not the files behind it. These suites pin that a change to one of
// those files moves the stories that reach the stylesheet on Vite, and that webpack-style stats,
// which list such files as modules, build the same manifest as before.

const sourceDirectory = `${projectRoot}/src`;
const dependency = `${projectRoot}/node_modules/dep-assets`;
const buttonStory = `${sourceDirectory}/Button.stories.tsx`;
const button = `${sourceDirectory}/Button.tsx`;
const styles = `${sourceDirectory}/styles.css`;
const otherStory = `${sourceDirectory}/Other.stories.tsx`;
const dependencyStyle = `${dependency}/style.css`;

const fileContents = {
  [styles]: `
    @import "./partial.css";
    @import './theme' layer(theme);
    @import"./compact.css";
    @import './theme.dark';
    @import url('./literal%20name.css');
    @import url('https://fonts.example.com/css?family=Sans');
    /* .old { background: url(./commented-out.png) } */
    @font-face { font-family: Own; src: url('./own-font.woff2?v=2#iefix') format('woff2'); }
    .bg { background: url( "./bg.png" ), url(data:image/png;base64,AAAA); }
    .rooted { background: url(/public.png); }
    .filter { filter: url(#blur); }
    .missing { background: url(./missing.png); }
    .listed { background: url(./listed.png); }
    .encoded { background: url('./space%20image.svg'); }
    .escaped { background: url('./escaped\\ image.svg'); }
    .reserved { background: url('./a%2Bb.svg'); }
    .parenthesis { background: url(./icon\\).svg); }
  `,
  [`${sourceDirectory}/partial.css`]: `.icon { background: url(../assets/icon.svg); }`,
  [dependencyStyle]: `@font-face { src: url(./dep-font.woff2); } .x { background: url(bg.png); }`,
};

const referencedFiles = [
  './src/partial.css',
  './src/theme.css',
  './src/compact.css',
  './src/theme.dark.css',
  './src/literal%20name.css',
  './src/own-font.woff2',
  './src/bg.png',
  './src/space image.svg',
  './src/escaped image.svg',
  './src/a%2Bb.svg',
  './src/icon).svg',
  './assets/icon.svg',
  './node_modules/dep-assets/dep-font.woff2',
  './node_modules/dep-assets/bg.png',
];

function statsFrom(storiesEntry: string): Stats {
  return {
    modules: [
      { id: 1, name: buttonStory, reasons: [{ moduleName: storiesEntry }] },
      { id: 2, name: otherStory, reasons: [{ moduleName: storiesEntry }] },
      { id: 3, name: button, reasons: [{ moduleName: buttonStory }] },
      { id: 4, name: styles, reasons: [{ moduleName: button }] },
      { id: 5, name: dependencyStyle, reasons: [{ moduleName: button }] },
      // Listed by the stats already, as a JS import would be, but not as a dependency of the CSS.
      {
        id: 6,
        name: `${sourceDirectory}/listed.png`,
        reasons: [{ moduleName: `${sourceDirectory}/Other.stories.tsx` }],
      },
    ],
  };
}

const viteStats = statsFrom('/virtual:/@storybook/builder-vite/storybook-stories.js');
const webpackStats = statsFrom('./storybook-stories.js');

function fixture(fileHashes: Record<string, string> = {}) {
  return createFixture({
    fileContents,
    fileHashes,
    isAbsent: (candidate) =>
      candidate.includes('storybook-stories.js') ||
      ['missing.png', 'public.png', '/theme', '/theme.dark', 'literal name.css'].some((name) =>
        candidate.endsWith(name)
      ),
  });
}

function dependenciesOf(manifest: TurboSnapManifest, filePath: string) {
  return [...(manifest.files.get(filePath)?.dependencies ?? [])];
}

describe('buildManifest with files CSS references', () => {
  it('adds the relative files that Vite stats leave out as dependencies of the CSS reaching them', async () => {
    const manifest = await buildManifest(viteStats, fixture().input);

    expect(dependenciesOf(manifest, './src/styles.css').sort()).toEqual(
      [
        './src/bg.png',
        './src/own-font.woff2',
        './src/partial.css',
        './src/theme.css',
        './src/compact.css',
        './src/theme.dark.css',
        './src/literal%20name.css',
        './src/listed.png',
        './src/space image.svg',
        './src/escaped image.svg',
        './src/a%2Bb.svg',
        './src/icon).svg',
      ].sort()
    );
    expect(dependenciesOf(manifest, './src/partial.css')).toEqual(['./assets/icon.svg']);
    expect(dependenciesOf(manifest, './node_modules/dep-assets/style.css')).toEqual([
      './node_modules/dep-assets/dep-font.woff2',
      './node_modules/dep-assets/bg.png',
    ]);
    expect(manifest.files.has('./src/listed.png')).toBe(true);
    expect(dependenciesOf(manifest, './src/listed.png')).toEqual([]);
    expect(manifest.files.has('./src/missing.png')).toBe(false);
    expect(manifest.files.has('./src/commented-out.png')).toBe(false);
    expect(manifest.files.has('./src/a+b.svg')).toBe(false);
  });

  it('reads a long run of spaces after an unfinished url( in linear time', async () => {
    const { disk, input } = fixture();
    disk.fileContents = { [styles]: `[data-x="url(${' '.repeat(200_000)}"] { color: red }` };

    const started = performance.now();
    await buildManifest(viteStats, input);

    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('moves both the story importing a file and the story reaching it through CSS', async () => {
    const before = await buildManifest(viteStats, fixture().input);
    const after = await buildManifest(
      viteStats,
      fixture({ [`${sourceDirectory}/listed.png`]: 'changed' }).input
    );

    expect(after.storyFileHashes.get('./src/Button.stories.tsx')).not.toBe(
      before.storyFileHashes.get('./src/Button.stories.tsx')
    );
    expect(after.storyFileHashes.get('./src/Other.stories.tsx')).not.toBe(
      before.storyFileHashes.get('./src/Other.stories.tsx')
    );
  });

  it.each(referencedFiles)(
    'moves only the story reaching the CSS when %s changes on Vite',
    async (filePath) => {
      const absolutePath = `${projectRoot}/${filePath.slice(2)}`;
      const before = await buildManifest(viteStats, fixture().input);
      const after = await buildManifest(viteStats, fixture({ [absolutePath]: 'changed' }).input);

      expect(after.storybookHash).not.toBe(before.storybookHash);
      expect(after.storyFileHashes.get('./src/Button.stories.tsx')).not.toBe(
        before.storyFileHashes.get('./src/Button.stories.tsx')
      );
      expect(after.storyFileHashes.get('./src/Other.stories.tsx')).toBe(
        before.storyFileHashes.get('./src/Other.stories.tsx')
      );
    }
  );

  it('also adds them for a --vitest build, whatever its stories entry is named', async () => {
    const { disk, input } = fixture();
    disk.packageVersions = { '@chromatic-com/vitest': '1.0.2' };
    input.e2ePackage = '@chromatic-com/vitest';

    const manifest = await buildManifest(webpackStats, input);

    expect(manifest.files.has('./src/bg.png')).toBe(true);
  });

  it('builds the same manifest from webpack stats whatever the CSS references', async () => {
    const { disk, input } = fixture();
    const before = await buildManifest(webpackStats, input);

    disk.fileContents = {};
    const after = await buildManifest(webpackStats, input);

    expect(after).toEqual(before);
    expect(referencedFiles.some((filePath) => after.files.has(filePath))).toBe(false);
  });

  it('skips a referenced file git does not track, as it skips any graph file', async () => {
    const { disk, input } = fixture();
    disk.isUntracked = (candidate) => candidate === `${sourceDirectory}/bg.png`;

    const manifest = await buildManifest(viteStats, input);

    expect(manifest.skippedFiles.get('./src/bg.png')).toBe('untracked');
  });
});
