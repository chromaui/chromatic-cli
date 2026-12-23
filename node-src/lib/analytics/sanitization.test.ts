import { describe, expect, it, onTestFinished } from 'vitest';

import { createLogger } from '../log';
import { sanitizeCommandForTelemetry, sanitizeForTelemetry } from './sanitization';

describe('sanitizeForTelemetry', () => {
  const cases: { name: string; input: string | undefined; expected: string }[] = [
    { name: 'undefined input', input: undefined, expected: '' },
    { name: 'empty string input', input: '', expected: '' },
    {
      name: 'redacts double-quoted content',
      input: 'Error: "secret value" found',
      expected: 'Error: <redacted> found',
    },
    {
      name: 'redacts backtick content',
      input: 'Error: `token abc` found',
      expected: 'Error: <redacted> found',
    },
    {
      name: 'preserves single-quoted content (apostrophes)',
      input: "Error: can't find module 'foo'",
      expected: "Error: can't find module 'foo'",
    },
    {
      name: 'redacts email addresses',
      input: 'Error: contact user.name+tag@example.co.uk for help',
      expected: 'Error: contact <email> for help',
    },
    {
      name: 'redacts home path preserving filename and :line:col',
      input: 'at fn ~/project/src/file.js:10:5',
      expected: 'at fn <path>/file.js:10:5',
    },
    {
      name: 'redacts home path preserving filename without line:col',
      input: 'at fn ~/project/src/file.js',
      expected: 'at fn <path>/file.js',
    },
    {
      name: 'redacts ~user home path preserving filename',
      input: 'at fn ~user/project/file.js:3:1',
      expected: 'at fn <path>/file.js:3:1',
    },
    {
      name: 'redacts unix absolute path preserving filename and :line:col',
      input: 'at fn /Users/user/project/file.js:42:7',
      expected: 'at fn <path>/file.js:42:7',
    },
    {
      name: 'redacts unix absolute path preserving filename without line:col',
      input: 'at fn /Users/user/project/file.js',
      expected: 'at fn <path>/file.js',
    },
    {
      name: 'redacts windows path preserving filename and :line:col',
      input: String.raw`at fn C:\Users\user\project\file.js:12:4`,
      expected: 'at fn <path>/file.js:12:4',
    },
    {
      name: 'redacts windows path preserving filename without line:col',
      input: String.raw`at fn D:\work\file.js`,
      expected: 'at fn <path>/file.js',
    },
    {
      name: 'preserves filename for single-segment absolute path',
      input: 'at fn /foo',
      expected: 'at fn <path>/foo', // not worth the regex complexity to handle this very unlikely weird case
    },
    {
      name: 'does not eat closing paren around path',
      input: 'at fn (/Users/alice/file.js:1:1)',
      expected: 'at fn (<path>/file.js:1:1)',
    },
    {
      name: 'handles multi-line stack trace without eating across lines',
      input: 'at x (/a/first.js:1:1)\n    at y (/b/second.js:2:2)',
      expected: 'at x (<path>/first.js:1:1)\n    at y (<path>/second.js:2:2)',
    },
    {
      name: 'caps input at 8000 chars before sanitization',
      input: 'a'.repeat(10_000),
      expected: 'a'.repeat(8000),
    },
  ];

  it.each(cases)('$name', ({ input, expected }) => {
    expect(sanitizeForTelemetry(input)).toBe(expected);
  });

  it('redacts a run secret that the length cap would cut', () => {
    const logger = createLogger();
    logger.setSecrets(['cut-credential']);
    onTestFinished(() => logger.setSecrets([]));

    const input = `${'x'.repeat(7990)}cut-credential${'y'.repeat(100)}`;

    expect(sanitizeForTelemetry(input)).toBe(`${'x'.repeat(7990)}<redacted>`);
  });
});

describe('sanitizeCommandForTelemetry', () => {
  it.each([
    ['', ''],
    [
      String.raw`npm run build-storybook -- --output-dir=/home/Alice\ Smith/my\ app`,
      String.raw`npm run build-storybook -- --output-dir=<path>/my\ app`,
    ],
    ['yarn build-storybook -o storybook-static', 'yarn build-storybook -o storybook-static'],
    [
      `node build.cjs --title "My Project" --team 'Acme Corp' --dir 'my dir/sb'`,
      'node build.cjs --title <redacted> --team <redacted> --dir <redacted>',
    ],
    // An apostrophe in a folder name must not pair with a later quote.
    [
      `node bob's/fail.cjs --password 'hunter2' --title="it's mine" o'neil/b.cjs`,
      'node <path>/fail.cjs --password <redacted> --title=<redacted> <path>/b.cjs',
    ],
    // Folder names in other alphabets, with a decomposed accent, with punctuation the stack trace
    // matcher stops at, in the middle of a path, and with Windows separators.
    [
      "node 開発チーム/a.cjs e\u0301quipe/b.cjs build/team(v2)/c.cjs a=b,c:d's/d.cjs",
      'node <path>/a.cjs <path>/b.cjs <path>/c.cjs <path>/d.cjs',
    ],
    [
      String.raw`node my-team\build\run.cjs --config=C:\Users\Me\c.json`,
      'node <path>/run.cjs --config=<path>/c.json',
    ],
  ])('%j', (input, expected) => {
    expect(sanitizeCommandForTelemetry(input)).toBe(expected);
  });

  it('redacts a run secret before it splits the command into paths', () => {
    const logger = createLogger();
    logger.setSecrets(['secret/value']);
    onTestFinished(() => logger.setSecrets([]));

    expect(sanitizeCommandForTelemetry('build --token=secret/value')).toBe(
      'build --token=<redacted>'
    );
  });
});
