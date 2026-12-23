import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

import { exitCodeMeanings, exitCodes } from './exitCodes';

const regenerate = 'yarn vitest run node-src/failure/exitCodes.test.ts -u';
const readTable = () => readFileSync(new URL('../../docs/exit-codes.md', import.meta.url), 'utf8');

// The docs table, in the committed file's line endings: Git for Windows checks files out with CRLF
// by default, and `-u` writes exactly what this returns.
function printTable(committed: string) {
  const rows = Object.entries(exitCodes)
    .sort(([, a], [, b]) => a - b)
    .map(([key, code]) => `| \`${code}\` | \`${key}\` | ${exitCodeMeanings[key]} |`);
  const table = [
    `<!-- Generated from \`exitCodeMeanings\`; paste into chromatic-docs \`cli.mdx#exit-codes\`. Rewrite it with \`${regenerate}\`; a test fails while it is stale. -->`,
    '',
    '| Exit code | Key | Description |',
    '| --- | --- | --- |',
    ...rows,
    '',
  ].join('\n');
  return committed.includes('\r\n') ? table.replaceAll('\n', '\r\n') : table;
}

// chromatic-docs copies this table into cli.mdx#exit-codes. The file snapshot fails while the file
// is stale, comparing with line endings normalized.
it('builds the docs table of exit codes from exitCodeMeanings', async () => {
  await expect(printTable(readTable())).toMatchFileSnapshot(
    '../../docs/exit-codes.md',
    `docs/exit-codes.md is stale: run \`${regenerate}\` and commit the result`
  );
});

const crlf = (text: string) => text.replaceAll(/\r?\n/g, '\r\n');

it("keeps a CRLF checkout's line endings in docs/exit-codes.md", () => {
  expect(printTable(crlf(readTable()))).toBe(crlf(printTable(readTable())));
});

it('gives every exit code its own number', () => {
  const numbers = Object.values(exitCodes);
  expect(new Set(numbers).size).toBe(numbers.length);
});
