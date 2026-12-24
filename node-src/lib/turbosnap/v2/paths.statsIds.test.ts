import { describe, expect, it } from 'vitest';

import { projectRoot } from './__fixtures__/manifestFixtures';
import { foldStatsId, normalizeStatsPath, resolveStatsPath } from './paths';

describe('normalizeStatsPath', () => {
  it('leaves inline data URLs unchanged', () => {
    const dataUrl = 'data:font/ttf;base64,AAAAAAAAAAAAAAAAAA';

    expect(normalizeStatsPath(dataUrl, projectRoot)).toBe(dataUrl);
  });

  it('keeps a literal ? in a real on-disk filename, since no fold runs here', () => {
    expect(normalizeStatsPath('/repo/packages/ui/public/what?.svg', projectRoot)).toBe(
      './public/what?.svg'
    );
  });

  it('keys a file with a literal ? apart from the same name without it', () => {
    expect(normalizeStatsPath('/repo/packages/ui/public/what', projectRoot)).not.toBe(
      normalizeStatsPath('/repo/packages/ui/public/what?.svg', projectRoot)
    );
  });

  it('keeps a project-relative path as-is, with its ./ prefix', () => {
    expect(normalizeStatsPath('./src/Button.stories.tsx', projectRoot)).toBe(
      './src/Button.stories.tsx'
    );
  });

  it('relativizes an absolute path against the project root', () => {
    expect(normalizeStatsPath('/repo/packages/ui/src/Button.stories.tsx', projectRoot)).toBe(
      './src/Button.stories.tsx'
    );
  });

  it('gives a sibling-package dependency a ../ prefix instead of ./', () => {
    expect(normalizeStatsPath('/repo/packages/shared/theme.ts', projectRoot)).toBe(
      '../shared/theme.ts'
    );
  });

  it('normalizes a hoisted node_modules path the same way from either spelling', () => {
    // Vite writes `./../../node_modules/...`; rspack writes the absolute path. Both should
    // normalize to the same key.
    expect(
      normalizeStatsPath('./../../node_modules/@storybook/react/dist/entry-preview.js', projectRoot)
    ).toBe('../../node_modules/@storybook/react/dist/entry-preview.js');
    expect(
      normalizeStatsPath('/repo/node_modules/@storybook/react/dist/entry-preview.js', projectRoot)
    ).toBe('../../node_modules/@storybook/react/dist/entry-preview.js');
  });

  it('returns virtual modules unchanged', () => {
    expect(
      normalizeStatsPath('virtual:@storybook/builder-vite/storybook-stories.js', projectRoot)
    ).toBe('virtual:@storybook/builder-vite/storybook-stories.js');
  });

  it('strips a trailing " + N modules" suffix from a concatenated module name', () => {
    expect(normalizeStatsPath('./src/lib/Button/Button.stories.tsx + 1 modules', projectRoot)).toBe(
      './src/lib/Button/Button.stories.tsx'
    );
  });

  it('strips a singular " + 1 module" suffix', () => {
    expect(normalizeStatsPath('./src/a.ts + 1 module', projectRoot)).toBe('./src/a.ts');
  });

  it('keys a NUL-escaped filename by the name it really has on disk', () => {
    expect(normalizeStatsPath('./node_modules/es5-ext/array/\0#/e-index-of.js', projectRoot)).toBe(
      './node_modules/es5-ext/array/#/e-index-of.js'
    );
  });

  it('resolves a relative stats path against statsRoot, not the project root', () => {
    // A builder may name relative paths from the repository root even though manifest keys anchor at
    // the project, so the same file has to normalize back to a project-relative key.
    expect(normalizeStatsPath('./packages/ui/src/Button.stories.tsx', projectRoot, '/repo')).toBe(
      './src/Button.stories.tsx'
    );
  });
});

describe('foldStatsId', () => {
  it.each([
    {
      name: 'a NUL proxy for a relative CommonJS module',
      id: '\0./../../node_modules/react/index.js?commonjs-module',
      expected: './../../node_modules/react/index.js',
    },
    {
      name: 'a query-suffixed framework block',
      id: './src/Foo.vue?vue&type=script&lang.ts',
      expected: './src/Foo.vue',
    },
    {
      name: 'a query-suffixed html proxy entry',
      id: './iframe.html?html-proxy&inline-css&index=0.css',
      expected: './iframe.html',
    },
    {
      name: 'an ordinary path whose segment ends in a mode token',
      id: './src/tweak panel.tsx?raw',
      expected: './src/tweak panel.tsx',
    },
    {
      name: 'an ordinary path whose directory ends in lazy',
      id: './src/Clazy icons.svg?url',
      expected: './src/Clazy icons.svg',
    },
    {
      name: 'a webpack loader chain',
      id: '../../node_modules/css-loader/dist/cjs.js??ruleSet[1].rules[4].use[1]!./src/lib/PathDerived/styles.module.css',
      expected: './src/lib/PathDerived/styles.module.css',
    },
    {
      name: 'an rsbuild inline match resource chain',
      id: './src/lib/PathDerived/styles.module.css!=!../../node_modules/@rsbuild/core/compiled/css-loader/index.js??ruleSet[1].rules[3].use[1]!builtin:lightningcss-loader??ruleSet[1].rules[3].use[2]!./src/lib/PathDerived/styles.module.css',
      expected: './src/lib/PathDerived/styles.module.css',
    },
    {
      name: 'a match resource whose alias holds a mode word',
      id: './src/missing sync alias.js!=!./src/annotation.js',
      expected: './src/annotation.js',
    },
    {
      name: 'a match resource whose request holds a mode word',
      id: './src/missing-alias.js!=!./src/preview sync annotation.js',
      expected: './src/preview sync annotation.js',
    },
    {
      name: 'a !!-prefixed loader chain',
      id: '!!../../node_modules/raw-loader/dist/cjs.js!./src/a.txt',
      expected: './src/a.txt',
    },
    {
      name: 'a loader chain whose resource carries a query',
      id: '../../node_modules/some-loader/index.js!./src/icon.svg?raw',
      expected: './src/icon.svg',
    },
    {
      // The escape NUL is the file's, not a proxy marker: resolveStatsPath strips it later.
      name: 'a loader chain whose resource is NUL-escaped',
      id: '../../node_modules/x-loader/index.js!./node_modules/es5-ext/array/\0#/e-index-of.js',
      expected: './node_modules/es5-ext/array/\0#/e-index-of.js',
    },
    {
      name: 'a loader chain whose resource is a NUL proxy',
      id: '../../node_modules/x-loader/index.js!\0./src/a.js?commonjs-module',
      expected: './src/a.js',
    },
    {
      name: 'a loader chain whose resource is an inline data URL',
      id: '../../node_modules/url-loader/index.js!data:text/css,a?b',
      expected: 'data:text/css,a?b',
    },
  ])('folds $name onto the file it stands for', ({ id, expected }) => {
    expect(foldStatsId(id)).toBe(expected);
  });

  it.each([
    ['a bare NUL module', '\0commonjsHelpers.js'],
    ['a bare NUL module with a query', '\0vite/preload-helper.js?commonjs-module'],
    ['an absolute opaque id', '\0/@data-uri/data:text/javascript,export default 1'],
    ['a virtual module', 'virtual:@storybook/builder-vite/vite-app.js'],
    ['an inline data URL', 'data:font/ttf;base64,AAAAAAAAAAAAAAAAAA'],
    ['an inline data URL with a ! in its payload', 'data:text/javascript,alert("a!b?c")'],
  ])('leaves %s unchanged, since no file stands behind it', (_name, id) => {
    expect(foldStatsId(id)).toBe(id);
  });

  it.each([
    [
      'an rsbuild context name with a negative lookahead',
      String.raw`./src sync ^\.\/(?!.*node_modules).*\.stories\.tsx$?query`,
    ],
    [
      'a webpack lazy context name with a query',
      String.raw`./src lazy ^\.\/.*\.stories\.(?:ts|tsx)$?query`,
    ],
    [
      'an rspack lazy context name with a query',
      String.raw`./src|lazy|/^\.\/.*$/|include: /(?:\.stories\.tsx)$?query`,
    ],
    [
      'a webpack sync context name with a query',
      String.raw`./src sync ^\.\/.*\.stories\.(?:ts|tsx)$?query`,
    ],
    [
      'an rspack sync context name with a query',
      String.raw`./src|sync|/^\.\/.*$/|include: /(?:\.stories\.tsx)$?query`,
    ],
    [
      'a webpack eager context name with a query',
      String.raw`./icons eager ^\.\/.*\.(?:svg)$?query`,
    ],
    ['a webpack weak context name with a query', String.raw`./icons weak ^\.\/.*\.(?:svg)$?query`],
    [
      'a webpack async-weak context name with a query',
      String.raw`./icons async-weak ^\.\/.*\.(?:svg)$?query`,
    ],
    [
      'a webpack lazy-once context name with a query',
      String.raw`./icons lazy-once nonrecursive ^\.\/.*\.(?:svg)$?query`,
    ],
    [
      'a webpack lazy context whose request ends in a slash',
      String.raw`./src/lib/ lazy /^\.\/.*$/?query`,
    ],
    [
      'a webpack weak context named after a deep directory',
      String.raw`./packages/website/containers/ weak ^\.\/.*\.(?:ts|tsx)$?query`,
    ],
    [
      'an rspack eager context name with a query',
      String.raw`./icons|eager|/^\.\/.*$/|include: /(?:svg)$?query`,
    ],
    [
      'an rspack weak context name with a query',
      String.raw`./icons|weak|/^\.\/.*$/|include: /(?:svg)$?query`,
    ],
    [
      'an rspack async-weak context name with a query',
      String.raw`./icons|async-weak|/^\.\/.*$/|include: /(?:svg)$?query`,
    ],
    [
      'an rspack lazy context whose include regex holds a literal !=!',
      String.raw`./src|lazy|/^\.\/.*$/|include: /(?:\.stories|!=!unused)\.tsx$/|chunkName: [request]`,
    ],
    [
      'a webpack lazy context whose custom chunk name holds a literal !=!',
      String.raw`./src/ lazy ^\.\/.*$ include: (%3F%21.*node_modules)\.stories\.tsx$ chunkName: story!=![request] namespace object`,
    ],
    [
      'an rspack lazy-once context name with a query',
      String.raw`./icons|lazy-once|/^\.\/.*$/|include: /(?:svg)$?query`,
    ],
  ])('keeps the ? of %s', (_name, id) => {
    expect(foldStatsId(id)).toBe(id);
  });
});

describe('resolveStatsPath', () => {
  it('resolves a relative path against the project root', () => {
    expect(resolveStatsPath('./src/x.ts', projectRoot)).toBe('/repo/packages/ui/src/x.ts');
  });

  it('returns an absolute path unchanged', () => {
    expect(resolveStatsPath('/repo/packages/shared/theme.ts', projectRoot)).toBe(
      '/repo/packages/shared/theme.ts'
    );
  });

  it.each([
    [
      "webpack's escape for a literal hash",
      './node_modules/es5-ext/array/\0#/e-index-of.js',
      '/repo/packages/ui/node_modules/es5-ext/array/#/e-index-of.js',
    ],
    ['several escapes in one path', './a/\0#/b/\0#/c.js', '/repo/packages/ui/a/#/b/#/c.js'],
    ['a marker with nothing after it', './src/Button.tsx\0', '/repo/packages/ui/src/Button.tsx'],
    [
      'an escape alongside a concatenation suffix',
      './node_modules/es5-ext/array/\0#/e-index-of.js + 2 modules',
      '/repo/packages/ui/node_modules/es5-ext/array/#/e-index-of.js',
    ],
  ])('strips %s', (_name, statsPath, expected) => {
    expect(resolveStatsPath(statsPath, projectRoot)).toBe(expected);
  });

  it('leaves an unescaped hash alone, since webpack reads it as a fragment', () => {
    expect(resolveStatsPath('./src/Button.tsx#fragment', projectRoot)).toBe(
      '/repo/packages/ui/src/Button.tsx#fragment'
    );
  });
});
