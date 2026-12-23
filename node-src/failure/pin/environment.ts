/**
 * Clears the variables a run reads, so a CI job or a machine with a token sees what a laptop sees.
 * `getEnvironment` reads them when it loads, so a pin file imports this first.
 *
 * Rows run real git and a whole `run()`, which can pass Vitest's 5-second default on a busy machine. A row that times
 * out leaves its run going, and that run then sets the exit code and Sentry events the rows after it read.
 */
import { afterAll, vi } from 'vitest';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const CLEARED = [
  'CI',
  'CHROMATIC_PROJECT_TOKEN',
  'CHROMATIC_SHA',
  'CHROMATIC_BRANCH',
  'CHROMATIC_SLUG',
  'CHROMATIC_ACTION',
  'CHROMATIC_PULL_REQUEST_SHA',
  'GITHUB_ACTIONS',
  'GITHUB_EVENT_NAME',
  'GITHUB_REPOSITORY',
  'GITHUB_REF',
  'GITHUB_HEAD_REF',
  'GITHUB_BASE_REF',
  'GITHUB_SHA',
  'TRAVIS',
  'TRAVIS_EVENT_TYPE',
];

for (const name of CLEARED) vi.stubEnv(name, '');
afterAll(() => {
  vi.unstubAllEnvs();
});
