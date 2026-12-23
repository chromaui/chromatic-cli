import { inspect } from 'node:util';

import { expect, it } from 'vitest';

import { environmentFailure, exitCodeKeyOf, faultOf, ourFailure, userFailure } from './failures';

it('shows chromatic/node callers only the fields a TaskFailure had before it gained a fault', () => {
  const failure = userFailure('GIT_NOT_CLEAN', 'Working directory is not clean');

  expect(Object.keys(failure)).toEqual(['name', 'exitCode', 'userError']);
  expect(inspect(failure)).not.toMatch(/fault|exitCodeKey/);
  expect(JSON.stringify(failure)).toBe('{"name":"TaskFailure","exitCode":101,"userError":true}');
  expect('fault' in failure).toBe(false);
  expect('exitCodeKey' in failure).toBe(false);
  expect(faultOf(failure)).toBe('user');
  expect(exitCodeKeyOf(failure)).toBe('GIT_NOT_CLEAN');
});

it.each([userFailure, environmentFailure, ourFailure])(
  'starts the stack of a failure built by %o at its throw site, which Sentry groups by',
  (factory) => {
    function throwSite() {
      return factory('UNKNOWN_ERROR', 'Something failed');
    }

    const [, newestFrame] = throwSite().stack?.split('\n') ?? [];

    expect(newestFrame).toMatch(/^\s+at throwSite /);
  }
);
