import path from 'node:path';

import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

import { deepModuleRules } from './deepModules.mjs';

const root = path.resolve(import.meta.dirname, '..');
const linter = new Linter({ configType: 'flat' });
// `example` stands in for the next module: adding a name must be enough to apply both rules.
const config = [
  // As eslint.config.mjs parses every file, .cjs included.
  {
    files: ['**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'],
    languageOptions: { parser: tseslint.parser, sourceType: 'module' },
  },
  ...deepModuleRules(['git', 'example'], { example: { 'seam.test.ts': 'a reason' } }),
];
// The imported files must exist: an import the resolver can't find isn't checked.
const rulesHit = (code, filename) =>
  linter
    .verify(code, config, { filename: path.join(root, filename) })
    .map((problem) => problem.ruleId);

describe('deep modules', () => {
  it.each([
    [`import { runGit } from '../git/runner';`, 'node-src/lib/example.ts'],
    [`import { a } from '../example/internal';`, 'node-src/lib/example.ts'],
    [`import { a } from '../node-src/example/internal';`, 'bin-src/example.ts'],
  ])('flags %s outside the module', (code, filename) => {
    expect(rulesHit(code, filename)).toEqual(['no-restricted-imports']);
    expect(rulesHit(code, filename.replace('.ts', '.test.ts'))).toEqual([
      'deep-modules/test-entry',
    ]);
  });

  // `example` holds its own tests to its index, pin harness and fakes, except its seam test.
  it.each([
    [`import { a } from './internal';`, 'node-src/example/a.test.ts', ['deep-modules/test-entry']],
    [`vi.mock('./internal');`, 'node-src/example/a.test.ts', ['deep-modules/test-entry']],
    [`import { a } from './internal';`, 'node-src/example/seam.test.ts', []],
    [`import { a } from '.';`, 'node-src/example/a.test.ts', []],
    [`import { h } from '../pin/harness';`, 'node-src/example/pin/a.test.ts', []],
    [`import { f } from './binary.fake';`, 'node-src/example/a.test.ts', []],
  ])('lints %s in %s, a module tested through its index', (code, filename, rules) => {
    expect(rulesHit(code, filename)).toEqual(rules);
  });

  // A test outside a module mocks only its index; a test inside it may mock any of its files.
  it.each([
    [`vi.mock('../git/runner');`, 'node-src/lib/a.test.ts', ['deep-modules/test-entry']],
    [
      `vi.mock(import('../example/internal'));`,
      'node-src/lib/a.test.ts',
      ['deep-modules/test-entry'],
    ],
    [`vi['doMock']('../git/runner');`, 'node-src/lib/a.test.ts', ['deep-modules/test-entry']],
    [
      `type R = typeof import('../git/runner');`,
      'node-src/lib/a.test.ts',
      ['deep-modules/test-entry'],
    ],
    // A fixture that tests import can't mock a module's files either.
    [`vi.mock('../../git/runner');`, 'node-src/lib/__fixtures__/a.ts', ['deep-modules/test-entry']],
    [`vi.mock('../git');`, 'node-src/lib/a.test.ts', []],
    [`vi.mock('../git/');`, 'node-src/lib/a.test.ts', []],
    [`vi.mock('../git/internal/');`, 'node-src/lib/a.test.ts', ['deep-modules/test-entry']],
    [`vi.mock('./runner');`, 'node-src/git/a.test.ts', []],
  ])('lints %s in %s', (code, filename, rules) => {
    expect(rulesHit(code, filename)).toEqual(rules);
  });

  it.each([
    [`import { gitInfoStep } from '../tasks/gitInfo';`, 'node-src/example/a.ts'],
    [`import { getDependentStoryFiles } from '@cli/turbosnap/v1';`, 'node-src/git/a.ts'],
    [`import { InitialContext } from '..';`, 'node-src/io/a.ts'],
    [`import { readConfigFile } from '../../tasks/auth';`, 'node-src/lib/turbosnap/a.ts'],
    [`import { main } from '../../bin-src/trace';`, 'node-src/lib/a.ts'],
  ])('flags %s in %s, which sits below it', (code, filename) => {
    expect(rulesHit(code, filename)).toEqual(['import-x/no-restricted-paths']);
    expect(rulesHit(code, filename.replace('.ts', '.test.ts'))).toEqual([]);
  });

  // Every extension the repo lints, listed here rather than read from the rules.
  it.each(['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts'])(
    'applies both rules to .%s files',
    (extension) => {
      const entry = `import { runGit } from '../git/runner';`;
      const direction = `import { gitInfoStep } from '../tasks/gitInfo';`;
      expect(rulesHit(entry, `node-src/lib/a.${extension}`)).toEqual(['no-restricted-imports']);
      expect(rulesHit(direction, `node-src/git/a.${extension}`)).toEqual([
        'import-x/no-restricted-paths',
      ]);
    }
  );

  it.each([
    [`import { GitError } from '../git';`, 'node-src/example/a.ts'],
    [`import { isFile } from '../lib/pathKind';`, 'node-src/example/a.ts'],
    [`import { runGit } from './runner';`, 'node-src/git/a.ts'],
    // node-src/lib/tasks.ts, not node-src/tasks/.
    [`import { setTaskTitle } from '../tasks';`, 'node-src/lib/turbosnap/a.ts'],
    [`import { gitInfoStep } from '../node-src/tasks/gitInfo';`, 'bin-src/a.ts'],
  ])('allows %s in %s', (code, filename) => {
    expect(rulesHit(code, filename)).toEqual([]);
  });
});
