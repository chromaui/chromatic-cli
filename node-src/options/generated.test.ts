import { expect, it } from 'vitest';

import {
  printActionYml,
  printOptionTypes,
  readActionYml,
  readOptionTypes,
} from '../../scripts/generateOptions.mjs';

it('types.generated.ts matches the rows', { timeout: 60_000 }, async () => {
  expect(
    readOptionTypes(),
    'types.generated.ts is stale: run `yarn generate:options` and commit the result'
  ).toBe(await printOptionTypes());
});

it("action.yml's inputs match the rows", { timeout: 60_000 }, () => {
  expect(
    readActionYml(),
    "action.yml's inputs are stale: run `yarn generate:options` and commit the result"
  ).toBe(printActionYml());
});

const crlf = (text: string) => text.replaceAll(/\r?\n/g, '\r\n');

it("keeps a CRLF checkout's line endings in action.yml", { timeout: 60_000 }, () => {
  expect(printActionYml(crlf(readActionYml()))).toBe(crlf(printActionYml()));
});

it("keeps a CRLF checkout's line endings in types.generated.ts", { timeout: 60_000 }, async () => {
  expect(await printOptionTypes(crlf(readOptionTypes()))).toBe(crlf(await printOptionTypes()));
});
