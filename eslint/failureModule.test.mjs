import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

import { failureModule } from './failureModule.mjs';

const linter = new Linter({ configType: 'flat' });
const config = [
  { files: ['**/*.{ts,js}'], languageOptions: { parser: tseslint.parser } },
  ...failureModule,
];
const rulesHit = (code, filename) =>
  linter.verify(code, config, { filename }).map((problem) => problem.ruleId);

describe("only settle.ts writes a run's exit code", () => {
  it('flags the write 05bcf302 replaced in gitInfo', () => {
    // It set the code and left exitCodeKey saying how an earlier step had ended.
    expect(rulesHit('ctx.exitCode = 0;', 'node-src/tasks/gitInfo.ts')).toEqual([
      'failure/outcome-writes',
    ]);
  });

  it.each([
    `ctx.exitCodeKey = 'OK';`,
    'ctx.userError = true;',
    `ctx['userError'] = false;`,
    'ctx.exitCode += 1;',
    'ctx.exitCode++;',
    'Object.assign(ctx, { exitCode: 0 });',
    `Object.assign(ctx, { ['userError']: true });`,
  ])('flags %s', (code) => {
    expect(rulesHit(code, 'node-src/index.ts')).toEqual(['failure/outcome-writes']);
  });

  it.each([
    ['process.exitCode = code;', 'bin-src/main.ts'],
    ['this.exitCode = exitCode;', 'node-src/git/gitError.ts'],
    ['ctx.exitCode = 0;', 'node-src/failure/settle.ts'],
    ['ctx.exitCode = 0;', 'node-src/index.test.ts'],
    ['const code = ctx.exitCode;', 'node-src/index.ts'],
    ['result[userError] = message;', 'node-src/index.ts'],
    ['Object.assign({}, { exitCode: 0 });', 'node-src/index.ts'],
    ['Object.assign(new Error(message), { exitCode: 1 });', 'node-src/lib/upload.ts'],
  ])('allows %s in %s', (code, filename) => {
    expect(rulesHit(code, filename)).toEqual([]);
  });
});

describe('node-src never exits the process', () => {
  it("flags run()'s exit when it found no package.json, which stopped the addon's Storybook", () => {
    expect(rulesHit('process.exit(253);', 'node-src/index.ts')).toEqual(['failure/process-exit']);
  });

  it.each([`import { exit } from 'node:process';`, `import { exitCode } from 'process';`])(
    'flags %s',
    (code) => {
      expect(rulesHit(code, 'node-src/index.ts')).toEqual(['failure/process-exit-imports']);
    }
  );

  it('flags setting the exit code', () => {
    expect(rulesHit('process.exitCode = 1;', 'node-src/lib/upload.ts')).toEqual([
      'failure/process-exit',
    ]);
  });

  it.each([
    ['process.exit(253);', 'node-src/failure/settle.ts'],
    ['process.exitCode = code;', 'bin-src/main.ts'],
    ['process.exitCode = 1;', 'action-src/main.ts'],
    ['process.exitCode = 0;', 'node-src/git/gitBinary.fake.ts'],
  ])('allows %s in %s', (code, filename) => {
    expect(rulesHit(code, filename)).toEqual([]);
  });
});

describe("the failure module's files stay small", () => {
  it('caps them at 400 lines', () => {
    const code = 'export const x = 1;\n'.repeat(401);
    expect(rulesHit(code, 'node-src/failure/settle.ts')).toEqual(['max-lines']);
    expect(rulesHit(code, 'node-src/lib/upload.ts')).toEqual([]);
  });
});
