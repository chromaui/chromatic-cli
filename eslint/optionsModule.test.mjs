import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

import { optionsModule } from './optionsModule.mjs';

const linter = new Linter({ configType: 'flat' });
const config = [
  {
    files: ['**/*.{ts,mts,cts,js,mjs,cjs}'],
    languageOptions: { parser: tseslint.parser },
    plugins: { '@typescript-eslint': tseslint.plugin },
  },
  ...optionsModule,
];
const rulesHit = (code, filename = 'node-src/options/resolve.ts') =>
  linter.verify(code, config, { filename }).map((problem) => problem.ruleId);

describe('the option registry reads no files', () => {
  it.each([
    `import { readFileSync } from 'fs';`,
    `import { readFile } from 'node:fs/promises';`,
    `import { readJson } from 'fs-extra/esm';`,
    `import { readPackageUp } from 'read-package-up';`,
    `import { readNearestPackageJson } from '../lib/readNearestPackageJson';`,
    `import { getConfiguration } from '../lib/getConfiguration';`,
    `import { findBuildScriptName } from '../storybook';`,
    `import pkg from '../../package.json';`,
    `import pkg from './package.json';`,
    `import { getConfiguration } from '@cli/getConfiguration';`,
    `import { isFile } from '@cli/pathKind.ts';`,
    `import { readNearestPackageJson } from '../lib/readNearestPackageJson.js';`,
    `import { findBuildScriptName } from '../storybook/index';`,
  ])('flags %s', (code) => {
    expect(rulesHit(code)).toEqual(['@typescript-eslint/no-restricted-imports']);
  });

  it.each([
    `import type { PathLike } from 'fs';`,
    `import path from 'path';`,
    `import { SECTIONS } from './sections';`,
    `import { getEnvironment } from '@cli/getEnvironment';`,
    `import { storybookLogFile } from './storybookLogFile';`,
  ])('allows %s', (code) => {
    expect(rulesHit(code)).toEqual([]);
  });

  it('flags a read in a JavaScript file there too', () => {
    const code = `import { readFileSync } from 'fs';`;
    expect(rulesHit(code, 'node-src/options/probe.mjs')).toEqual([
      '@typescript-eslint/no-restricted-imports',
    ]);
  });

  it('leaves the pins and tests, which write projects to run, alone', () => {
    const code = `import { writeFileSync } from 'fs';`;
    expect(rulesHit(code, 'node-src/options/pins/runOptions.ts')).toEqual([]);
    expect(rulesHit(code, 'node-src/options/parity.test.ts')).toEqual([]);
    expect(rulesHit(code, 'node-src/lib/other.ts')).toEqual([]);
  });
});
