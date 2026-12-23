import { expect, it } from 'vitest';

import { exitCodeMeanings, exitCodes } from './exitCodes';

// chromatic-docs copies this table into cli.mdx#exit-codes. Run `yarn vitest -u` to rewrite it after
// changing an exit code. The docs had drifted: they left out 51, 106 and 253.
it('builds the docs table of exit codes from exitCodeMeanings', async () => {
  const rows = Object.entries(exitCodes)
    .sort(([, a], [, b]) => a - b)
    .map(([key, code]) => `| \`${code}\` | \`${key}\` | ${exitCodeMeanings[key]} |`);
  const table = [
    '<!-- Generated from exitCodeMeanings in node-src/failure/exitCodes.ts by exitCodes.test.ts. Paste into chromatic-docs cli.mdx#exit-codes. -->',
    '',
    '| Exit code | Key | Description |',
    '| --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
  await expect(table).toMatchFileSnapshot('../../docs/exit-codes.md');
});

it('gives every exit code its own number', () => {
  const numbers = Object.values(exitCodes);
  expect(new Set(numbers).size).toBe(numbers.length);
});
