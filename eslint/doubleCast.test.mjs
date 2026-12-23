import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

import { doubleCasts } from './doubleCast.mjs';

const linter = new Linter({ configType: 'flat' });
// The first block matches every file, so a file the check skips still lints with no problems.
const config = [
  { files: ['**/*.{ts,tsx,mts,cts}'], languageOptions: { parser: tseslint.parser } },
  ...doubleCasts,
];
const rulesHit = (code, filename = 'bin-src/example.ts') =>
  linter.verify(code, config, { filename }).map((problem) => problem.ruleId);

describe('double casts', () => {
  it.each([
    `run({ options, log } as unknown as InitialContext);`,
    `const deps = { log } as any as StorybookInfoDeps;`,
  ])('flags %s', (code) => {
    expect(rulesHit(code)).toEqual(['cast/no-double-cast']);
  });

  it.each([`const ctx = { options } as Context;`, `const value = input as unknown;`])(
    'leaves %s alone',
    (code) => {
      expect(rulesHit(code)).toEqual([]);
    }
  );

  const cast = `const deps = { log } as unknown as StorybookInfoDeps;`;

  it.each(['bin-src/example.tsx', 'node-src/example.mts'])('checks %s', (filename) => {
    expect(rulesHit(cast, filename)).toEqual(['cast/no-double-cast']);
  });

  it.each([
    'node-src/tasks/gitInfo.test.ts',
    'node-src/git/repository.fake.ts',
    'node-src/lib/__fixtures__/deps.ts',
  ])('leaves %s alone', (filename) => {
    expect(rulesHit(cast, filename)).toEqual([]);
  });
});
