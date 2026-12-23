import { ESLint, Linter } from 'eslint';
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
  it.each(['node-src/index.ts', 'node-src/failure/settle.ts'])(
    "flags run()'s exit when it found no package.json, which stopped the addon's Storybook, in %s",
    (filename) => {
      const code = 'process.exit(exitCodes.PACKAGE_JSON_NOT_FOUND);';
      expect(rulesHit(code, filename)).toEqual(['failure/process-exit']);
    }
  );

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

describe('only settle.ts and errorMonitoring.ts send events to Sentry', () => {
  it('flags a task that reports for itself, as buildStorybook.ts did before the reshape', () => {
    const [problem] = linter.verify('Sentry.captureException(error);', config, {
      filename: 'node-src/tasks/build/buildStorybook.ts',
    });
    expect(problem.ruleId).toBe('failure/sentry-captures');
    expect(problem.message).toContain('reportToSentry');
  });

  it.each([
    `Sentry.captureMessage('upload failed');`,
    'Sentry.captureEvent({ message });',
    `Sentry['captureException'](error);`,
    'const report = Sentry.captureException;',
    'Sentry.withScope((scope) => scope.captureException(error));',
    'Sentry.getCurrentScope().captureException(error);',
    `require('@sentry/node').captureException(error);`,
    `import { captureException } from '@sentry/node';`,
    `import { captureMessage as report } from '@sentry/core';`,
    `import { 'captureException' as report } from '@sentry/node';`,
    `export { captureException as report } from '@sentry/node';`,
    `export { captureEvent as report } from '@sentry/node';`,
    `export { 'captureMessage' as report } from '@sentry/node';`,
    'const { captureException } = Sentry;',
    `const { 'captureException': report } = Sentry;`,
    'Sentry[captureException](error);',
    `const { captureEvent: report } = await import('@sentry/node');`,
  ])('flags %s', (code) => {
    expect(rulesHit(code, 'node-src/lib/upload.ts')).toEqual(['failure/sentry-captures']);
  });

  it.each([
    'bin-src/main.ts',
    'bin-src/register.js',
    'action-src/main.ts',
    'node-src/failure/decide.ts',
  ])('flags a report in %s', (filename) => {
    expect(rulesHit('Sentry.captureException(error);', filename)).toEqual([
      'failure/sentry-captures',
    ]);
  });

  it.each([
    ['Sentry.captureException(...capture);', 'node-src/failure/settle.ts'],
    ['Sentry.captureException(error);', 'node-src/errorMonitoring.ts'],
    ['Sentry.captureException(error);', 'node-src/failure/settle.test.ts'],
    ['Sentry.captureException(error);', 'node-src/failure/pin/sentry.ts'],
    ['Sentry.captureException(error);', 'node-src/git/gitBinary.fake.ts'],
    ['Sentry.captureException(error);', 'node-src/lib/__fixtures__/sentry.ts'],
    ['const count = stats.captureEvents + stats.recaptureMessage;', 'node-src/lib/upload.ts'],
    [
      `Sentry.withScope((scope) => scope.setTag('turbosnap', 'v2'));`,
      'node-src/lib/turbosnap/index.ts',
    ],
    [`Sentry.setContext('build', { id });`, 'node-src/tasks/initialize/announceBuild.ts'],
    ['await Sentry.flush(2500);', 'bin-src/main.ts'],
    ['type Capture = Parameters<typeof Sentry.captureException>;', 'node-src/lib/upload.ts'],
  ])('allows %s in %s', (code, filename) => {
    expect(rulesHit(code, filename)).toEqual([]);
  });

  it.each(['node-src/tasks/snapshot.ts', 'bin-src/main.ts'])(
    'is on in eslint.config.mjs for %s',
    async (filename) => {
      const { rules } = await new ESLint().calculateConfigForFile(filename);
      expect(rules['failure/sentry-captures']?.[0]).toBe(2);
    }
  );
});
