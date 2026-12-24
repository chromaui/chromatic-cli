import path from 'node:path';

import vitest from '@vitest/eslint-plugin';
import { builtinRules } from 'eslint/use-at-your-own-risk';

// A test that can't fail guards nothing: one with no assertion, one that asserts on a constant, a
// committed `.skip` or `.only`, or one whose file mocks the module it tests, so it checks the mock.
// `@vitest/eslint-plugin` catches the first and third; the other two are local rules. The constant
// check is core no-restricted-syntax under its own name, because each config block's
// no-restricted-syntax list replaces the ones before it.

const files = ['**/*.test.*'];

// `expect(true).toBe(true)` passes whatever the code does.
const constantExpect = {
  selector: [
    'Literal',
    'TemplateLiteral[expressions.length=0]',
    "Identifier[name='undefined']",
    "UnaryExpression[argument.type='Literal']",
  ]
    .map(
      (argument) =>
        `CallExpression:matches([callee.name='expect'], [callee.object.name='expect'][callee.property.name='soft']) > ${argument}.arguments:first-child`
    )
    .join(', '),
  message:
    'Pass `expect` the value the code under test returns. An assertion on a constant passes whatever the code does.',
};

const testSuffix = /\.test\.[cm]?[jt]sx?$/;
const moduleSuffix = /(\/index)?(\.[cm]?[jt]sx?)?$/;

// `./foo`, `./foo.ts` and `./foo/index` name the same module.
const modulePath = (file) => file.replace(moduleSuffix, '');

// `foo.test.ts` and `foo.topic.test.ts` both test `foo`.
const ownModules = (filename) => {
  const stem = filename.replace(testSuffix, '');
  const base = path.posix.join(path.posix.dirname(stem), path.posix.basename(stem).split('.')[0]);
  return new Set([modulePath(stem), modulePath(base)]);
};

const mockedPath = (node) => {
  const [first] = node.arguments;
  const source = first?.type === 'ImportExpression' ? first.source : first;
  return source?.type === 'Literal' && typeof source.value === 'string' ? source.value : undefined;
};

// A mocked module's own code still calls the real functions inside it, so a test that mocks the
// module it tests checks the mock, not the code.
const noSelfMock = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      selfMock:
        'This file tests {{module}}, so mocking it tests the mock. Mock what the module calls instead, such as its network, process or file system boundary, or give it a parameter for the dependency.',
    },
  },
  create(context) {
    // ESLint gives Windows paths with backslashes; compare with forward slashes everywhere.
    const filename = context.filename.replaceAll('\\', '/');
    if (!testSuffix.test(filename)) return {};
    const own = ownModules(filename);
    return {
      "CallExpression[callee.object.name='vi']:matches([callee.property.name='mock'], [callee.property.name='doMock'])"(
        node
      ) {
        const mocked = mockedPath(node);
        if (!mocked?.startsWith('.')) return;
        if (!own.has(modulePath(path.posix.join(path.posix.dirname(filename), mocked)))) return;
        context.report({ node, messageId: 'selfMock', data: { module: mocked } });
      },
    };
  },
};

export const testRules = [
  {
    files,
    plugins: {
      vitest,
      tests: {
        rules: {
          'no-constant-expect': builtinRules.get('no-restricted-syntax'),
          'no-self-mock': noSelfMock,
        },
      },
    },
    rules: {
      // `expect*` counts helpers such as `expectCommitsToEqualNames` and `expectTypeOf`.
      'vitest/expect-expect': ['error', { assertFunctionNames: ['expect', 'expect*', 'assert'] }],
      'vitest/no-focused-tests': 'error',
      // `it.skipIf` and `it.runIf` skip on a condition, such as the platform, so they stay allowed.
      'vitest/no-disabled-tests': 'error',
      'tests/no-constant-expect': ['error', constantExpect],
      'tests/no-self-mock': 'error',
    },
  },
];
