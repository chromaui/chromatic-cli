import { describe, expect, it } from 'vitest';

import { Module } from '../../../types';
import {
  buildRollUpPath,
  canonicalFileNames,
  canonicalImporters,
  gitRootGlobMatcher,
  isInstalledPackagePath,
  isSyntheticFile,
  moduleKeys,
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
        module({
          name: './src/Card.stories.tsx + 1 modules',
          nameForCondition: '',
          modules: [{ name: './src/Card.tsx', nameForCondition: '/repo/packages/ui/src/Card.tsx' }],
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
      'a node_modules nested inside the package',
      `${store}/a@1.0.0_b@2.0.0/node_modules/a/node_modules/c/index.js`,
      '../../node_modules/a/node_modules/c/index.js',
    ],
    [
      'Windows separators',
      String.raw`..\..\node_modules\.pnpm\a@1.0.0_b@2.0.0\node_modules\a\index.js`,
      String.raw`..\..\node_modules\a\index.js`,
    ],
    ['a project file', './src/Button.tsx', './src/Button.tsx'],
    ['an npm package', '../../node_modules/a/index.js', '../../node_modules/a/index.js'],
  ])('drops the store directory of %s with one copy', (_, filePath, expected) => {
    expect(buildRollUpPath([filePath])(filePath)).toBe(expected);
  });

  it('gives the same path to one copy of a package before and after a peer rename', () => {
    const before = `${store}/a@1.0.0_b@2.0.0/node_modules/a/index.js`;
    const after = `${store}/a@1.0.0_b@2.0.1/node_modules/a/index.js`;

    expect(buildRollUpPath([before])(before)).toBe(buildRollUpPath([after])(after));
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
