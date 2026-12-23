import { readdirSync, readFileSync } from 'node:fs';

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

const skill = new URL('../../.agents/skills/verify-chromatic-cli/', import.meta.url);
const recipes = [
  'SKILL.md',
  ...readdirSync(new URL('features/', skill)).map((file) => `features/${file}`),
];
// Exit codes a recipe names that no build sets: other programs' (curl 7, `timeout` 124, git 128,
// node 134, a process stopped by SIGTERM 143) and a subcommand or command stopped by Ctrl-C (130).
const otherPrograms = new Set(['7', '124', '128', '130', '134', '143']);
// A recipe names an exit code after a word for it, "exit", "exits", "exited", "exit_code",
// "exitCode", "code", "__VERIFY_EXIT" or "resolves with", then any of "codes", "status", "is", "of"
// or "with", and a `:` or `=`. Each number in a list such as "`0` or `2`" counts, with or without
// backticks or quotes, as in `"code":"1"` or `code` `"0"`, and a key may follow the last one, as in
// "exits `1` (`BUILD_HAS_CHANGES`)". Write a new phrasing so that it starts with one of these words.
const namedCodes =
  /(?:(?:\b[Ee]xit(?:s|ed|_code|Code)?|__VERIFY_EXIT)\b|\bcode\b|\bresolves\s+with)[`"]*(?:\s+(?:codes?|status|is|of|with)\b)*[\s:=]*([`"]*\d+[`"]*(?:,\s*[`"]+\d+[`"]*|,?\s+(?:or|and)\s+[`"]*\d+[`"]*)*)(?:,?\s*\(?`([A-Z][\dA-Z_]*)`)?/g;
// A key read from the diagnostics file, as in "`jq -r .exitCodeKey …` is `UNKNOWN_ERROR`".
const namedKey = /exitCodeKey\b(?:(?!\. ).)*?[`"]([A-Z][\dA-Z_]*)[`"]/g;

it('names only exit codes that exitCodes has in the verify recipes', () => {
  const keyOf = new Map(Object.entries(exitCodes).map(([key, code]) => [String(code), key]));
  const wrong = recipes.flatMap((recipe) => {
    const text = readFileSync(new URL(recipe, skill), 'utf8');
    const codes = [...text.matchAll(namedCodes)].flatMap(([match, list, key]) => {
      const numbers = list.match(/\d+/g) ?? [];
      const unknown = numbers.some((code) => !keyOf.has(code) && !otherPrograms.has(code));
      return unknown || (key && keyOf.get(numbers.at(-1) ?? '') !== key)
        ? [`${recipe}: ${match}`]
        : [];
    });
    const keys = [...text.matchAll(namedKey)].flatMap(([match, key]) =>
      key in exitCodes ? [] : [`${recipe}: ${match}`]
    );
    return [...codes, ...keys];
  });
  expect(
    wrong,
    "These recipes name an exit code or key that node-src/failure/exitCodes.ts lacks, or pair a code with another code's key. Fix the recipe, or, for another program's exit code, add it to otherPrograms with the program that sets it."
  ).toEqual([]);
});
