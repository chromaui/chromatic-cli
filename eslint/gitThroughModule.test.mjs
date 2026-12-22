import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

import { gitThroughModule } from './gitThroughModule.mjs';

const linter = new Linter({ configType: 'flat' });
// The first block matches every file, so a file both checks skip still lints with no problems.
const config = [
  { files: ['**/*.ts'], languageOptions: { parser: tseslint.parser } },
  ...gitThroughModule,
];
const rulesHit = (code, filename = 'bin-src/example.ts') =>
  linter.verify(code, config, { filename }).map((problem) => problem.ruleId);

describe('git through the module', () => {
  it.each([
    [`execFileSync('git', ['status']);`],
    [`cp.spawn('git', args);`],
    ['exec(`git ${args.join(" ")}`);'],
    [`runCommand(['git', 'status']);`],
    [`runCommand(['git', 'status'] as const);`],
    [`runCommand('git status');`],
    [`execa({ cwd: '.' })('git', ['status']);`],
    ['$({ cwd: "." })`git status`;'],
  ])('flags git started with %s', (code) => {
    expect(rulesHit(code)).toEqual(['chromatic/git-through-module']);
  });

  it.each([
    [`execa('npm', ['install']);`],
    [`runCommand(['yarn', 'git']);`],
    [`exec('gitleaks detect');`],
    [`console.log('git status');`],
  ])('leaves %s alone', (code) => {
    expect(rulesHit(code)).toEqual([]);
  });

  it.each([
    `import { execFile as run } from 'node:child_process';`,
    `import { execFile } from 'child_process';`,
    `import { execa } from 'execa';`,
  ])('flags %s outside the files that start other processes', (code) => {
    expect(rulesHit(code)).toEqual(['chromatic/process-imports']);
    expect(rulesHit(code, 'bin-src/setup/install.ts')).toEqual([]);
    expect(rulesHit(code, 'node-src/git/runner.ts')).toEqual([]);
  });

  it.each([
    `import type { SpawnOptions } from 'child_process';`,
    `import { type ResultPromise } from 'execa';`,
    `import { ExecaError, parseCommandString } from 'execa';`,
  ])('allows %s, which starts nothing, anywhere', (code) => {
    expect(rulesHit(code)).toEqual([]);
  });
});
