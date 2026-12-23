import path from 'node:path';

import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript';
import importX from 'eslint-plugin-import-x';

// A deep module is a folder directly under node-src/, named for the noun agents search for, such as
// node-src/git/. Its index.ts only re-exports, and every other file in it is private to the module.
// Code below the build steps imports only downward, so a module never needs the code that runs it.

const root = path.resolve(import.meta.dirname, '..');
// Every extension the repo lints, so no source file opts out of these rules by its extension.
const sourceExtensions = ['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts'];
const sourceFiles = `*.{${sourceExtensions.join(',')}}`;

// What lower code may not import, and where code both need belongs instead.
const buildSteps = { from: 'node-src/tasks', what: 'the build steps (node-src/tasks/)' };
const renderer = { from: 'node-src/renderer', what: 'the task renderer (node-src/renderer/)' };
const commands = { from: 'bin-src', what: 'the CLI commands (bin-src/)' };
const aboveModules = [
  buildSteps,
  renderer,
  { from: 'node-src/ui/tasks', what: "the build steps' text (node-src/ui/tasks/)" },
  commands,
  { from: 'action-src', what: 'the GitHub Action (action-src/)' },
  { from: 'node-src/lib/turbosnap', what: 'TurboSnap (node-src/lib/turbosnap/)' },
  { from: 'node-src/index.ts', what: 'run() (node-src/index.ts)' },
  { from: 'node-src/share.ts', what: 'share() (node-src/share.ts)' },
];

const moduleHome = (name) =>
  `node-src/${name}/, exported from its index.ts, or node-src/lib/ when other code needs it too`;

const zones = (target, above, home) =>
  above.map(({ from, what }) => ({
    target: `./${target}`,
    from: `./${from}`,
    message: `${target}/ sits below ${what}, so it can't import it. Move what both need into ${home}.`,
  }));

/**
 * Lint where code may import from: a static relative import into a module names only its index.ts,
 * and modules, io/ and lib/ don't import the code above them. Test files are exempt; some spy on
 * internals. The entry rule reads how an import is spelled, so a dynamic import() or a path that
 * leaves and re-enters a folder (`../lib/../git/runner`) isn't caught.
 *
 * @param deepModules Folder names under node-src/, such as `['git']`.
 *
 * @returns Flat config blocks for eslint.config.mjs.
 */
export function deepModuleRules(deepModules) {
  return [
    // One block for every module: a second block that sets no-restricted-imports for the same
    // files would replace this one's patterns instead of adding to them.
    {
      files: [`**/${sourceFiles}`],
      ignores: ['**/*.test.*'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: deepModules.map((name) => ({
              // A relative path into the module's folder, such as `../git/runner`, except its index.
              regex: String.raw`^(\.\.?/)+(node-src/)?${name}/(?!index(\.[cm]?[jt]s)?$)`,
              message: `Import from node-src/${name} (its index.ts), which re-exports everything the ${name} module offers. Export what you need there.`,
            })),
          },
        ],
      },
    },
    // Zones match resolved paths, so `../tasks` from node-src/lib/turbosnap/ (node-src/lib/tasks.ts)
    // isn't mistaken for node-src/tasks/. An import the resolver can't find isn't checked.
    {
      files: [`{action-src,bin-src,node-src}/**/${sourceFiles}`],
      // The option and failure pins' harnesses drive run() end to end for the tests beside them, so
      // they sit above every module, as those tests do.
      ignores: ['**/*.test.*', 'node-src/options/pins/**', 'node-src/failure/pin/**'],
      plugins: { 'import-x': importX },
      settings: {
        'import-x/resolver-next': [
          createTypeScriptImportResolver({ project: path.join(root, 'tsconfig.json') }),
        ],
      },
      rules: {
        'import-x/no-restricted-paths': [
          'error',
          {
            basePath: root,
            zones: [
              ...deepModules.flatMap((name) =>
                zones(`node-src/${name}`, aboveModules, moduleHome(name))
              ),
              ...zones('node-src/io', aboveModules, 'node-src/io/ or node-src/lib/'),
              ...zones('node-src/lib', [buildSteps, renderer, commands], 'node-src/lib/'),
            ],
          },
        ],
      },
    },
  ];
}
