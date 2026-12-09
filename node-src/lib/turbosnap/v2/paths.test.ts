import { describe, expect, it } from 'vitest';

import { Module } from '../../../types';
import {
  buildRollUpPath,
  canonicalFileNames,
  canonicalImporters,
  foldStatsId,
  gitRootGlobMatcher,
  isInstalledPackagePath,
  isSyntheticFile,
  moduleKeys,
  normalizeStatsPath,
  resolveStatsPath,
  rootFilePath,
} from './paths';

const projectRoot = '/repo/packages/ui';
const roots = { projectRoot, statsRoot: projectRoot };

function module(module: Partial<Module>): Module {
  return { id: 0, name: '', ...module };
}

describe('rootFilePath', () => {
  it('normalizes the root name against the project root', () => {
    expect(rootFilePath(module({ name: '/repo/packages/ui/src/Button.tsx' }), roots)).toBe(
      './src/Button.tsx'
    );
  });

  it("takes the root from the module's own name, not a require-context glob in modules", () => {
    // Same rsbuild quirk as moduleFileNames: the glob in `modules` has no file on disk, so rooting
    // there would resolve to a phantom path instead of the real story file.
    expect(
      rootFilePath(
        module({
          name: './src/Button.stories.tsx',
          modules: [{ name: String.raw`./src sync recursive \.stories\.tsx$` }],
        }),
        roots
      )
    ).toBe('./src/Button.stories.tsx');
  });

  it('returns undefined when the module names no files', () => {
    expect(rootFilePath(module({ name: '' }), roots)).toBeUndefined();
  });
});

describe('canonicalFileNames', () => {
  it.each([
    {
      name: 'a module that names no files',
      module: module({ name: '' }),
      expected: [],
    },
    {
      name: 'a plain module',
      module: module({ name: '/repo/packages/ui/src/Button.tsx' }),
      expected: ['./src/Button.tsx'],
    },
    {
      name: 'a concatenated module, root first',
      module: module({
        name: '/repo/packages/ui/src/Button.stories.tsx + 1 modules',
        modules: [
          { name: '/repo/packages/ui/src/Button.stories.tsx' },
          { name: '/repo/packages/ui/src/Button.tsx' },
        ],
      }),
      expected: ['./src/Button.stories.tsx', './src/Button.tsx'],
    },
    {
      name: 'a NUL proxy module name, folded onto the real file',
      module: module({ name: '\0./../../node_modules/react/index.js?commonjs-module' }),
      expected: ['../../node_modules/react/index.js'],
    },
  ])('normalizes the file names of $name', ({ module: input, expected }) => {
    expect(canonicalFileNames(input, roots)).toEqual(expected);
  });
});

describe('moduleKeys', () => {
  it('gives an importer the same key as its node, for every name the stats give a module', () => {
    // A key split here cuts edges: a reason naming its importer by one key while the importer's node
    // has another links the import to a file the importer isn't, or to no node at all.
    const stats = {
      modules: [
        module({
          name: './src/alias.js!=!./src/card.js',
          nameForCondition: '/repo/packages/ui/src/alias.js',
        }),
        module({
          id: null,
          name: './src/card.js?dup',
          nameForCondition: '/repo/packages/ui/src/card.js',
        }),
        module({
          name: '../../node_modules/css-loader/dist/cjs.js!./src/a.css',
          nameForCondition: '/repo/packages/ui/src/a.css',
        }),
        module({ name: '\0./src/Foo.vue?vue&type=script&lang.ts' }),
        module({
          name: './src/Button.stories.tsx + 1 modules',
          nameForCondition: '/repo/packages/ui/src/Button.stories.tsx',
          modules: [
            {
              name: './src/Button.stories.tsx',
              nameForCondition: '/repo/packages/ui/src/Button.stories.tsx',
            },
            { name: './src/Button.tsx', nameForCondition: '/repo/packages/ui/src/Button.tsx' },
          ],
        }),
      ],
    };
    const keyOf = moduleKeys(stats, roots);
    const named = stats.modules.flatMap((stat) => [stat, ...(stat.modules ?? [])]);

    expect(named.map((stat) => [stat.name, keyOf(stat.name)])).toEqual(
      named.map((stat) => [stat.name, rootFilePath(module(stat), roots)])
    );
  });
});

describe('canonicalImporters', () => {
  it.each([
    {
      name: 'drops reasons with a null moduleName',
      module: module({
        reasons: [{ moduleName: null }, { moduleName: '/repo/packages/ui/src/Button.tsx' }],
      }),
      expected: ['./src/Button.tsx'],
    },
    {
      name: 'normalizes string moduleNames',
      module: module({
        reasons: [
          { moduleName: '/repo/packages/ui/src/a.ts' },
          { moduleName: '/repo/packages/shared/theme.ts' },
        ],
      }),
      expected: ['./src/a.ts', '../shared/theme.ts'],
    },
    {
      name: 'folds a proxy reason moduleName onto the real file',
      module: module({
        name: './src/Button.stories.tsx',
        reasons: [{ moduleName: '\0./src/Foo.vue?vue&type=script&lang.ts' }],
      }),
      expected: ['./src/Foo.vue'],
    },
    {
      name: 'returns nothing when the module has no reasons',
      module: module({ name: './src/Button.tsx' }),
      expected: [],
    },
  ])('$name', ({ module: input, expected }) => {
    expect(canonicalImporters(input, moduleKeys({ modules: [] }, roots))).toEqual(expected);
  });

  it('resolves the resource of a loader chain reason from the stats root', () => {
    const input = module({
      reasons: [
        { moduleName: '../../node_modules/css-loader/dist/cjs.js!./packages/ui/src/a.css' },
      ],
    });

    const keyOf = moduleKeys({ modules: [] }, { projectRoot, statsRoot: '/repo' });
    expect(canonicalImporters(input, keyOf)).toEqual(['./src/a.css']);
  });
});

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

describe('isInstalledPackagePath', () => {
  it.each([
    ['a hoisted package', './node_modules/react/index.js'],
    ['an absolute package path', '/repo/node_modules/react/index.js'],
    [
      'a package in the pnpm virtual store',
      './node_modules/.pnpm/react@19.0.0/node_modules/react/index.js',
    ],
    [
      'a package in the Bun isolated store',
      './node_modules/.bun/react@19.0.0/node_modules/react/index.js',
    ],
    [
      'a package in the Deno store',
      './node_modules/.deno/react@19.0.0/node_modules/react/index.js',
    ],
    ['a nested workspace package', './packages/ui/node_modules/lodash/lodash.js'],
    ['a package nested in another', './node_modules/a/node_modules/b/index.js'],
    [
      'a package whose own directory is named .federation',
      './node_modules/react/.federation/index.js',
    ],
    ['a package whose name only starts with .federation', './node_modules/.federation-x/index.js'],
    ['a package path with Windows separators', String.raw`C:\repo\node_modules\react\index.js`],
    ['a Vite pre-bundled copy of a package', '/repo/node_modules/.vite/deps/react.js'],
    [
      'a Storybook builder cache entry',
      './node_modules/.cache/storybook-rsbuild-builder/storybook-stories.js',
    ],
  ])('is true for %s', (_description, filePath) => {
    expect(isInstalledPackagePath(filePath)).toBe(true);
  });

  it.each([
    ['a module federation entry', './node_modules/.federation/entry.3f2a1b.js'],
    [
      'a federation entry in a nested workspace package',
      './packages/ui/node_modules/.federation/entry.3f2a1b.js',
    ],
    [
      'a federation entry inside a pnpm store package',
      './node_modules/.pnpm/a@1.0.0/node_modules/.federation/entry.js',
    ],
    [
      'a federation entry with Windows separators',
      String.raw`C:\repo\node_modules\.federation\entry.js`,
    ],
    ['a project source file', './src/Button.tsx'],
    ['a project directory named .federation', './src/.federation/x.js'],
  ])('is false for %s', (_description, filePath) => {
    expect(isInstalledPackagePath(filePath)).toBe(false);
  });
});

describe('isSyntheticFile', () => {
  it('recognizes an inline data URL by its leading scheme', () => {
    expect(isSyntheticFile('data:font/ttf;base64,AAAAAAAAAAAAAAAAAA')).toBe(true);
  });

  it('does not mistake a real path containing data: for a synthetic module', () => {
    expect(isSyntheticFile('/repo/packages/data:exports/src/font.ts')).toBe(false);
  });
});

describe('isSyntheticFile NUL proxy classification', () => {
  it.each([
    ['a bare NUL runtime helper', '\0commonjsHelpers.js'],
    ['a bare NUL Vite preload helper', '\0vite/preload-helper.js'],
    ['a bare NUL Vite modulepreload polyfill', '\0vite/modulepreload-polyfill.js'],
    ['a bare NUL framework helper', '\0plugin-vue:export-helper'],
    ['a NUL-prefixed opaque rooted id', '\0/@data-uri/data:text/javascript,export default 1'],
  ])('classifies %s as synthetic', (_name, id) => {
    expect(isSyntheticFile(id)).toBe(true);
  });

  it('does not classify a NUL proxy for a relative path as synthetic, since it folds onto a real file', () => {
    expect(isSyntheticFile('\0./../../node_modules/react/index.js?commonjs-module')).toBe(false);
  });
});

describe('gitRootGlobMatcher', () => {
  it('matches a glob against the posix path relative to the repository root', () => {
    const isMatch = gitRootGlobMatcher('/repo', ['packages/ui/src/generated/**']);

    expect(isMatch('/repo/packages/ui/src/generated/schema.ts')).toBe(true);
    expect(isMatch('/repo/packages/ui/src/Button.tsx')).toBe(false);
  });

  it('ignores an empty glob, which picomatch rejects, so an empty flag or configuration entry names nothing', () => {
    const isMatch = gitRootGlobMatcher('/repo', ['', '**/*.css']);

    expect(isMatch('/repo/packages/ui/src/theme.css')).toBe(true);
    expect(isMatch('/repo/packages/ui/src/Button.tsx')).toBe(false);
  });
});

describe('buildRollUpPath', () => {
  const store = '../../node_modules/.pnpm';

  it.each([
    [
      'a plain package',
      `${store}/storybook@10.6.3_@types+react@19.2.2/node_modules/storybook/dist/index.js`,
      '../../node_modules/storybook/dist/index.js',
    ],
    [
      'a scoped package',
      `${store}/@emotion+react@11.14.0_react@19.2.0/node_modules/@emotion/react/dist/index.js`,
      '../../node_modules/@emotion/react/dist/index.js',
    ],
    [
      'a store directory pnpm shortened to a hash',
      `${store}/@storybook+react@10.6.3_@types+react@19.2.2_react-dom@19.2.0__ebefc3a230a019e610e5c2df45b9ad69/node_modules/@storybook/react/dist/index.js`,
      '../../node_modules/@storybook/react/dist/index.js',
    ],
    [
      'a package nested inside a store package',
      `${store}/a@1.0.0_b@2.0.0/node_modules/a/node_modules/c/index.js`,
      '../../node_modules/c/index.js',
    ],
    [
      "a package in Bun's isolated store",
      '../../node_modules/.bun/@storybook+react@10.6.9+8c946c653d6e959d/node_modules/@storybook/react/dist/index.js',
      '../../node_modules/@storybook/react/dist/index.js',
    ],
    [
      'an npm package nested under another',
      '../../node_modules/@scope/parent-a/node_modules/@scope/shared/dist/index.mjs',
      '../../node_modules/@scope/shared/dist/index.mjs',
    ],
    [
      "a Yarn Plug'n'Play archive in the global cache",
      '../../../../home/user/.yarn/berry/cache/react-npm-19.2.8-e1ddc6ce73-10c0.zip/node_modules/react/index.js',
      './node_modules/react/index.js',
    ],
    [
      "a Yarn Plug'n'Play virtual package",
      '../../.yarn/__virtual__/@storybook-react-virtual-252e2ead6a/0/cache/@storybook-react-npm-10.6.9-547216d3b1-10c0.zip/node_modules/@storybook/react/dist/index.js',
      './node_modules/@storybook/react/dist/index.js',
    ],
    [
      "an unplugged Yarn Plug'n'Play package",
      '../../.yarn/unplugged/react-dom-virtual-5154c816e6/node_modules/react-dom/index.js',
      './node_modules/react-dom/index.js',
    ],
    [
      "a Yarn Plug'n'Play virtual portal package",
      '../../.yarn/__virtual__/portal-lib-virtual-70f36f9524/1/vendor/node_modules/portal-lib/index.js',
      './node_modules/portal-lib/index.js',
    ],
    [
      'a package under an unplugged folder outside Yarn',
      '../unplugged/app/node_modules/react/index.js',
      '../unplugged/app/node_modules/react/index.js',
    ],
    [
      'a file in a dot directory of a package',
      '../../node_modules/a/node_modules/.cache/index.js',
      '../../node_modules/a/node_modules/.cache/index.js',
    ],
    [
      'Windows separators',
      String.raw`..\..\node_modules\.pnpm\a@1.0.0_b@2.0.0\node_modules\a\index.js`,
      String.raw`..\..\node_modules\a\index.js`,
    ],
    ['a project file', './src/Button.tsx', './src/Button.tsx'],
    ['an npm package', '../../node_modules/a/index.js', '../../node_modules/a/index.js'],
  ])('drops the install location of %s with one copy', (_, filePath, expected) => {
    expect(buildRollUpPath([filePath])(filePath)).toBe(expected);
  });

  it('gives the same path to one copy of a package before and after a peer rename', () => {
    const before = `${store}/a@1.0.0_b@2.0.0/node_modules/a/index.js`;
    const after = `${store}/a@1.0.0_b@2.0.1/node_modules/a/index.js`;

    expect(buildRollUpPath([before])(before)).toBe(buildRollUpPath([after])(after));
  });

  it.each([
    [
      'a Yarn cache key change',
      '../../.yarn/cache/react-npm-19.2.8-e1ddc6ce73-10c0.zip/node_modules/react/index.js',
      '../../.yarn/cache/react-npm-19.2.8-e1ddc6ce73-10c1.zip/node_modules/react/index.js',
    ],
    [
      'a Yarn virtual hash change',
      '../../.yarn/__virtual__/a-virtual-1111111111/0/cache/a-npm-1.0.0-abc-10c0.zip/node_modules/a/index.js',
      '../../.yarn/__virtual__/a-virtual-2222222222/0/cache/a-npm-1.0.0-abc-10c0.zip/node_modules/a/index.js',
    ],
    [
      'an unplugged Yarn virtual hash change',
      '../../.yarn/unplugged/react-dom-virtual-1111111111/node_modules/react-dom/index.js',
      '../../.yarn/unplugged/react-dom-virtual-2222222222/node_modules/react-dom/index.js',
    ],
    [
      'the bundler resolving another nested npm copy',
      '../../node_modules/@scope/parent-a/node_modules/@scope/shared/index.js',
      '../../node_modules/@scope/parent-b/node_modules/@scope/shared/index.js',
    ],
    [
      'an npm copy moving from hoisted to nested',
      './node_modules/is-number/index.js',
      './node_modules/is-odd/node_modules/is-number/index.js',
    ],
  ])('gives the same path to one copy of a package before and after %s', (_, before, after) => {
    expect(buildRollUpPath([before])(before)).toBe(buildRollUpPath([after])(after));
  });

  it.each([
    [
      'two nested npm copies',
      '../../node_modules/a/node_modules/c/index.js',
      '../../node_modules/b/node_modules/c/index.js',
    ],
    [
      'a hoisted and a nested npm copy',
      '../../node_modules/c/index.js',
      '../../node_modules/b/node_modules/c/other.js',
    ],
    [
      'two Yarn virtual instances of one archive',
      '../../.yarn/__virtual__/a-virtual-1111111111/0/cache/a-npm-1.0.0-abc-10c0.zip/node_modules/a/index.js',
      '../../.yarn/__virtual__/a-virtual-2222222222/0/cache/a-npm-1.0.0-abc-10c0.zip/node_modules/a/index.js',
    ],
  ])('keeps the real paths of %s in one build', (_, first, second) => {
    const rollUpPath = buildRollUpPath([first, second]);

    expect(rollUpPath(first)).toBe(first);
    expect(rollUpPath(second)).toBe(second);
  });

  it('keeps the real path of every file of a package with two copies in the build', () => {
    // Counted per package: `b` has a second copy only through a different file, so its index.js
    // keeps its real path too, and a package split across copies still moves the roll-ups.
    const first = `${store}/b@1.0.0_c@1.0.0/node_modules/b/index.js`;
    const second = `${store}/b@1.0.0_c@2.0.0/node_modules/b/other.js`;
    const rollUpPath = buildRollUpPath([first, second]);

    expect(rollUpPath(first)).toBe(first);
    expect(rollUpPath(second)).toBe(second);
  });

  it('keeps the real path of a store copy when another copy is installed at the path it would take', () => {
    const storeCopy = `${store}/b@1.0.0_c@1.0.0/node_modules/b/index.js`;
    const installedCopy = '../../node_modules/b/index.js';

    expect(buildRollUpPath([storeCopy, installedCopy])(storeCopy)).toBe(storeCopy);
  });

  it('counts the copies of a package in different stores apart', () => {
    const root = `${store}/b@1.0.0_c@1.0.0/node_modules/b/index.js`;
    const nested = './node_modules/.pnpm/b@1.0.0_c@2.0.0/node_modules/b/index.js';
    const rollUpPath = buildRollUpPath([root, nested]);

    expect(rollUpPath(root)).toBe('../../node_modules/b/index.js');
    expect(rollUpPath(nested)).toBe('./node_modules/b/index.js');
  });
});
