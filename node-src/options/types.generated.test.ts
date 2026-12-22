import { expect, it } from 'vitest';

import { printOptionTypes, readOptionTypes } from '../../scripts/generateOptions.mjs';

it('types.generated.ts matches the rows', { timeout: 60_000 }, async () => {
  expect(
    readOptionTypes(),
    'types.generated.ts is stale: run `yarn generate:options` and commit the result'
  ).toBe(await printOptionTypes());
});
