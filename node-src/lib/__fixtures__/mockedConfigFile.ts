/**
 * The mocked `fs` functions `getConfiguration.*.test.ts` files steer. A test file mocks `fs` itself,
 * so these are that mock. Importing it registers the hook that resets them before each test, with a
 * default config file present.
 */
import { existsSync, readFileSync } from 'fs';
import { beforeEach, vi } from 'vitest';

export const mockedReadFile = vi.mocked(readFileSync);
export const mockedExistsSync = vi.mocked(existsSync);

beforeEach(() => {
  mockedReadFile.mockReset();
  mockedExistsSync.mockReset();
  // Most tests exercise parsing of an existing default config file
  mockedExistsSync.mockReturnValue(true);
});
