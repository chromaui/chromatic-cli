/**
 * Pins runAll's catch around option handling: every failure there exits 254, prints the debug box,
 * calls `experimental_onTaskError` and reports nothing, before any step runs. Also pins `--skip`,
 * which ends a build with exit 0 there without a token, or in gitInfo with one.
 */
import './environment';
import '../../errorMonitoring';

import { describe, expect, it, vi } from 'vitest';

import { git } from './__fixtures__/project';
import { type BuildRow, runBuild } from './run';

vi.mock('@sentry/node', (importOriginal) =>
  import('./sentry').then((pin) => pin.recordingSentry(importOriginal))
);
vi.mock('node-fetch', (importOriginal) =>
  import('./run').then((pin) => pin.fakeIndex(importOriginal))
);
vi.mock('../../renderer/steps', (importOriginal) =>
  import('./run').then((pin) => pin.rowSteps(importOriginal))
);
vi.mock('../../lib/checkForUpdates', () => ({ default: vi.fn() }));

const invalidOptions = { exitCode: 254, sentry: [], print: 'box', onTaskError: true };

describe("runAll's catch around option handling", () => {
  it.each<[string, Omit<BuildRow, 'steps'>]>([
    [
      'two options validate.ts rejects together',
      { argv: ['--build-script-name', 'a', '--build-command', 'b'] },
    ],
    ['an option validate.ts rejects alone', { argv: ['--repository-slug', 'no-slash'] }],
    ['a config file that is missing', { argv: ['--config-file', 'missing.json'] }],
    ['no project token', { token: false }],
    [
      "a config file that isn't JSON",
      { argv: ['--config-file', 'chromatic.config.json'], files: { 'chromatic.config.json': '{' } },
    ],
    [
      "#1824: a package.json scripts block that isn't an object",
      { packageJson: JSON.stringify({ name: 'my-app', scripts: 'sb build' }) },
    ],
  ])('%s', async (_, row) => {
    const outcome = await runBuild({ steps: ['auth'], ...row });
    expect(outcome).toEqual(invalidOptions);
  });

  it('--skip without a project token on a branch it skips exits 0 before any step', async () => {
    const outcome = await runBuild({
      steps: ['auth'],
      token: false,
      repository: true,
      argv: ['--skip', 'main'],
    });
    expect(outcome).toEqual({ exitCode: 0, sentry: [], print: 'nothing', onTaskError: false });
  });
});

describe('--skip past option handling', () => {
  it('--skip with a project token: gitInfo tells the index to skip, and the build exits 0', async () => {
    const outcome = await runBuild({
      steps: ['gitInfo'],
      repository: true,
      argv: ['--skip', 'main'],
      prepare: (_, directory) => git(directory, 'commit', '--allow-empty', '--message', 'Two'),
      index: { SkipBuildMutation: { data: { skipBuild: true } } },
    });
    expect(outcome).toEqual({ exitCode: 0, sentry: [], print: 'nothing', onTaskError: false });
  });
});
