import { inspect } from 'node:util';

import { expect, it } from 'vitest';

import { faultOf, userFailure } from './failures';

it('shows chromatic/node callers only the fields a TaskFailure had before it gained a fault', () => {
  const failure = userFailure('GIT_NOT_CLEAN', 'Working directory is not clean');

  expect(Object.keys(failure)).toEqual(['name', 'exitCode', 'userError']);
  expect(inspect(failure)).not.toMatch(/fault|exitCodeKey/);
  expect(JSON.stringify(failure)).toBe('{"name":"TaskFailure","exitCode":101,"userError":true}');
  expect(faultOf(failure)).toBe('user');
  expect(failure.exitCodeKey).toBe('GIT_NOT_CLEAN');
});
