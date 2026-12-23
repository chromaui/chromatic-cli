/**
 * Clears the variables a run reads, so a CI job, a machine with a token, or a shell with a
 * `CHROMATIC_*` or `STORYBOOK_*` setting, such as `CHROMATIC_TURBOSNAP_DISABLE_HASHES` or
 * `STORYBOOK_BUILD_TIMEOUT`, sees what a laptop sees.
 * `getEnvironment` reads them when it loads, so a pin file imports this first.
 *
 * Rows run real git and a whole `run()`, which can pass Vitest's 5-second default on a busy machine. A row that times
 * out leaves its run going, and that run then sets the exit code and Sentry events the rows after it read.
 */
import { afterAll, vi } from 'vitest';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const CLEARED = [
  'CI',
  'DISABLE_ERROR_MONITORING',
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
for (const name of Object.keys(process.env)) {
  if (/^(CHROMATIC|STORYBOOK)_/.test(name)) vi.stubEnv(name, undefined);
}
afterAll(() => {
  vi.unstubAllEnvs();
});
