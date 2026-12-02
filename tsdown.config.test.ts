import { afterEach, expect, it, vi } from 'vitest';

import config from './tsdown.config';

afterEach(() => {
  vi.unstubAllEnvs();
});

// The CLI and Action bundles' baked-in Sentry environment, which decides whether they report.
const sentryEnvironments = async () => {
  if (typeof config !== 'function')
    throw new Error('tsdown.config.ts no longer exports a function');
  const builds = (await config({}, {} as Parameters<typeof config>[1])) as {
    env?: Record<string, string>;
  }[];
  return builds.map(({ env }) => env?.SENTRY_ENVIRONMENT);
};

it('builds production bundles only when the release scripts set SENTRY_RELEASE', async () => {
  vi.stubEnv('CI', 'true');
  vi.stubEnv('SENTRY_RELEASE', undefined);
  expect(await sentryEnvironments()).toEqual(['development', 'development']);

  vi.stubEnv('SENTRY_RELEASE', '18.15.7--canary.1234.5678.0');
  expect(await sentryEnvironments()).toEqual(['production', 'production']);

  // A manual release build outside CI is a release too.
  vi.stubEnv('CI', undefined);
  expect(await sentryEnvironments()).toEqual(['production', 'production']);
});
