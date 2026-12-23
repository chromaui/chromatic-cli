import path from 'node:path';

import { ESLint } from 'eslint';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');
const eslint = new ESLint({ cwd: root });
// The level (0 off, 1 warn, 2 error) of each rule that demands docs or checks the docs that exist.
const jsdocLevels = async (file) => {
  const { rules } = await eslint.calculateConfigForFile(path.join(root, file));
  return Object.fromEntries(
    Object.entries(rules)
      .filter(([name]) =>
        /^jsdoc\/(require-(jsdoc|param|returns|yields)|check-(param|tag)-names|tag-lines|sort-tags|match-description)$/.test(
          name
        )
      )
      .map(([name, setting]) => [name.slice('jsdoc/'.length), [setting].flat()[0]])
  );
};

// chromatic/node is built from node-src/index.ts. Ask TypeScript which files define the values
// (not only types) it exports, following re-exports, barrels and namespace exports.
const { config } = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile);
const { options } = ts.parseJsonConfigFileContent(config, ts.sys, root);
const program = ts.createProgram([path.join(root, 'node-src/index.ts')], options);
const checker = program.getTypeChecker();
const index = checker.getSymbolAtLocation(
  program.getSourceFile(path.join(root, 'node-src/index.ts'))
);
// An export is type-only when any import or export on its way there is, such as
// `import type { X }` followed by `export { X }`. TypeScript keeps no trace of `export type *` on
// the symbols it exports, so this misses that form and the test then asks for docs on their file.
const isTypeOnly = (symbol) =>
  !!symbol &&
  (!!symbol.declarations?.some(ts.isTypeOnlyImportOrExportDeclaration) ||
    (!!(symbol.flags & ts.SymbolFlags.Alias) &&
      isTypeOnly(checker.getImmediateAliasedSymbol(symbol))));
// A namespace export (`export * as ns`) stands for the values its module exports.
const definingFiles = (module) =>
  checker
    .getExportsOfModule(module)
    .filter((symbol) => !isTypeOnly(symbol))
    .map((symbol) =>
      symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
    )
    .flatMap((symbol) => {
      if (symbol.flags & ts.SymbolFlags.ValueModule) return definingFiles(symbol);
      if (!(symbol.flags & ts.SymbolFlags.Value) || !symbol.declarations) return [];
      const file = path.relative(root, symbol.declarations[0].getSourceFile().fileName);
      return [file.split(path.sep).join('/')];
    });
const publicSources = new Set(definingFiles(index));

// These check the docs that exist, so they run on every file.
const checksOnExistingDocs = {
  'check-param-names': 1,
  'check-tag-names': 1,
  'tag-lines': 2,
  'sort-tags': 2,
  'match-description': 2,
};

describe('JSDoc requirements', () => {
  it('finds the files that define what chromatic/node exports', () => {
    expect([...publicSources]).toEqual(
      expect.arrayContaining(['node-src/index.ts', 'node-src/share.ts', 'node-src/lib/log.ts'])
    );
  });

  it.each([...publicSources, 'isChromatic.js', 'isChromatic.d.ts'])(
    'requires docs in %s, part of the public API',
    async (file) => {
      expect(await jsdocLevels(file)).toEqual({
        'require-jsdoc': 2,
        'require-param': 1,
        'require-returns': 1,
        'require-yields': 1,
        ...checksOnExistingDocs,
      });
    }
  );

  it.each(['node-src/git/runner.ts', 'bin-src/register.js', 'action-src/main.ts'])(
    'leaves docs optional in %s but still checks the ones that exist',
    async (file) => {
      expect(await jsdocLevels(file)).toEqual({
        'require-jsdoc': 0,
        'require-param': 0,
        'require-returns': 0,
        'require-yields': 0,
        ...checksOnExistingDocs,
      });
    }
  );
});
