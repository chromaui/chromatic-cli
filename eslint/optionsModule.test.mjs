import { ESLint, Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

import {
  branchMatchingImports,
  branchMatchingOutsideOptions,
  optionsModule,
} from './optionsModule.mjs';

const linter = new Linter({ configType: 'flat' });
const config = [
  {
    files: ['**/*.{ts,mts,cts,js,mjs,cjs}'],
    languageOptions: { parser: tseslint.parser },
    plugins: { '@typescript-eslint': tseslint.plugin },
  },
  ...branchMatchingOutsideOptions,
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

describe('only the option registry matches branch globs', () => {
  it.each([
    // The reader 07459cc3 changed, importing the matcher as it did then and as it would today.
    [`import matchesBranch from '../lib/matchesBranch';`, 'node-src/tasks/snapshot.ts'],
    [`import matchesBranch from '../options/matchesBranch';`, 'node-src/tasks/snapshot.ts'],
    [`import matchesBranch from '@cli/matchesBranch.ts';`, 'node-src/tasks/verify/verifyBuild.ts'],
    [`import matchesBranch from '../options/matchesBranch';`, 'node-src/tasks/snapshot.test.ts'],
    [
      `export { default as matchesBranch } from '../../node-src/options/matchesBranch';`,
      'bin-src/setup/checks.ts',
    ],
    [`import matchesBranch from '../options/matchesBranch';`, 'node-src/tasks/gitInfo.ts'],
    [`import { branchGlobMatcher } from '../options';`, 'node-src/tasks/snapshot.ts'],
    [`import { branchGlobMatcher } from '../../node-src/options/index.ts';`, 'bin-src/doctor.ts'],
  ])('flags %s in %s', (code, filename) => {
    expect(rulesHit(code, filename)).toEqual(['@typescript-eslint/no-restricted-imports']);
  });

  it.each([
    [`import matchesBranch from './matchesBranch';`, 'node-src/options/matchesBranch.test.ts'],
    [
      `import { decideBranchOptions } from '../../node-src/options';`,
      'bin-src/setup/valueChecks.ts',
    ],
    [`import * as Sentry from '@sentry/node';`, 'node-src/tasks/snapshot.ts'],
    [`import { branchGlobMatcher } from '../options';`, 'node-src/tasks/gitInfo.ts'],
  ])('allows %s in %s', (code, filename) => {
    expect(rulesHit(code, filename)).toEqual([]);
  });

  // A later block that sets the same rule replaces these patterns for its files.
  it.each([
    'node-src/tasks/snapshot.ts',
    'node-src/lib/turbosnap/v2/example.ts',
    'bin-src/doctor.ts',
  ])('keeps the ban in eslint.config.mjs for %s', async (filename) => {
    const { rules } = await new ESLint().calculateConfigForFile(filename);
    const [, { patterns }] = rules['@typescript-eslint/no-restricted-imports'];
    expect(patterns).toEqual(expect.arrayContaining(branchMatchingImports));
  });
});
