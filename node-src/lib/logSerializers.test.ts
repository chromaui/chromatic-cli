import { expect, it } from 'vitest';

import { errorSerializer } from './logSerializers';

it('keeps the name and message of an error and strips its environment', () => {
  class BuildError extends Error {}
  const err = Object.assign(new BuildError('git timed out'), {
    code: 'ETIMEDOUT',
    envPairs: ['PRIVATE_SENTINEL=fake-secret'],
    options: { cwd: '/repo', envPairs: ['PRIVATE_SENTINEL=fake-secret'] },
  });
  const serialized = errorSerializer(err);

  expect(serialized.sanitizedErr).toEqual({
    name: 'Error',
    message: 'git timed out',
    code: 'ETIMEDOUT',
  });
  expect(serialized.options).toEqual({ cwd: '/repo' });
  expect(JSON.stringify(serialized)).not.toContain('PRIVATE_SENTINEL');
});

it('serializes an error whose options are null', () => {
  const err = Object.assign(new Error('failure'), { options: null });
  expect(errorSerializer(err)).toEqual({ sanitizedErr: { name: 'Error', message: 'failure' } });
});

it('does not add random things to the error', () => {
  const err = new Error('error');
  expect(errorSerializer(err).options).toBeUndefined();
});
