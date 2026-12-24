import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

import { testRules } from './testRules.mjs';

const linter = new Linter({ configType: 'flat' });
// The first block matches every file, so a file the rules skip still lints with no problems.
const config = [
  { files: ['**/*.{ts,mts}'], languageOptions: { parser: tseslint.parser } },
  ...testRules,
];
const rulesHit = (code, filename = 'node-src/lib/foo.test.ts') =>
  linter.verify(code, config, { filename }).map((problem) => problem.ruleId);

const inTest = (body) =>
  `import { expect, it, vi } from 'vitest';\n\nit('works', () => {\n  ${body}\n});`;

describe('assertions on a constant', () => {
  it.each([
    'expect(true).toBe(true);',
    `expect('text').toEqual('text');`,
    'expect(`text`).toBe(`text`);',
    'expect(undefined).toBeUndefined();',
    'expect(-1).toBeLessThan(0);',
    'expect.soft(null).toBeNull();',
  ])('flags %s', (assertion) => {
    expect(rulesHit(inTest(assertion))).toEqual(['tests/no-constant-expect']);
  });

  it.each([
    'expect(count).toBe(1);',
    `expect('fault' in failure).toBe(false);`,
    'expect(`${name}.ts`).toBe(file);',
    'expect(typeof value).toBe(`string`);',
  ])('leaves %s alone', (assertion) => {
    expect(rulesHit(inTest(assertion))).toEqual([]);
  });
});

describe('mocks of the module under test', () => {
  const assertion = 'expect(count).toBe(1);';
  const withMock = (mock) => `${mock}\n\n${inTest(assertion)}`;

  it.each([
    [`vi.mock('./foo');`, 'node-src/lib/foo.test.ts'],
    [`vi.doMock('./foo.ts');`, 'node-src/lib/foo.test.ts'],
    [`vi.mock(import('./foo'), async () => ({}));`, 'node-src/lib/foo.test.ts'],
    [`vi.mock('./foo');`, 'node-src/lib/foo.topic.test.ts'],
    [`vi.mock('../lib/foo');`, 'node-src/lib/foo.test.ts'],
    [`vi.mock('.');`, 'node-src/lib/foo/index.test.ts'],
    [`vi.mock('./index');`, 'node-src/lib/index.topic.test.ts'],
    [`vi.mock('./foo/index');`, String.raw`C:\repo\node-src\lib\foo.test.ts`],
    [`vi.mock('.');`, String.raw`C:\repo\node-src\lib\foo\index.test.ts`],
  ])('flags %s in %s', (mock, filename) => {
    expect(rulesHit(withMock(mock), filename)).toEqual(['tests/no-self-mock']);
  });

  it.each([
    [`vi.mock('./foobar');`, 'node-src/lib/foo.test.ts'],
    [`vi.mock('./bar');`, 'node-src/lib/foo.test.ts'],
    [`vi.mock('../foo');`, 'node-src/lib/foo.test.ts'],
    [`vi.mock('foo');`, 'node-src/lib/foo.test.ts'],
    [`vi.mock('./foo');`, 'node-src/lib/foo.ts'],
  ])('leaves %s in %s alone', (mock, filename) => {
    expect(rulesHit(withMock(mock), filename)).toEqual([]);
  });
});

describe('tests that never run or run alone', () => {
  const body = `() => {\n  ${'expect(count).toBe(1);'}\n}`;
  const test = (call) => `import { expect, it } from 'vitest';\n\n${call}('works', ${body});`;

  it.each([
    ['it.skip', 'vitest/no-disabled-tests'],
    ['it.only', 'vitest/no-focused-tests'],
  ])('flags %s', (call, rule) => {
    expect(rulesHit(test(call))).toEqual([rule]);
  });

  it("leaves a platform's it.skipIf alone", () => {
    expect(rulesHit(test(`it.skipIf(process.platform === 'win32')`))).toEqual([]);
  });
});

describe('tests without an assertion', () => {
  it('flags a test that asserts nothing', () => {
    expect(rulesHit(inTest('run();'))).toEqual(['vitest/expect-expect']);
  });

  it.each(['expectCommitsToEqualNames(commits, []);', 'expectTypeOf(count).toBeNumber();'])(
    'counts %s as an assertion',
    (assertion) => {
      expect(rulesHit(inTest(assertion))).toEqual([]);
    }
  );
});
