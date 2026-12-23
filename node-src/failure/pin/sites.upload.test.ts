/**
 * Pins each failure the prepare and upload steps throw for real, and the reports upload sends to
 * Sentry when the index skips a build and then fails to answer about it.
 */
import './environment';
import '../../errorMonitoring';

import path from 'path';
import { describe, expect, it, vi } from 'vitest';

import type { Context } from '../../types';
import { afterGitInfo, type BuildRow, type Outcome, runBuild } from './run';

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

const STORYBOOK = {
  'storybook-static/iframe.html': '<html></html>',
  'storybook-static/index.html': '<html></html>',
  'storybook-static/preview-stats.json': JSON.stringify({ modules: [] }),
};

/**
 * What the steps before prepare would have set, for a TurboSnap 1.0 build that changed one file.
 *
 * @param announced Whether initialize announced a build, which upload needs.
 *
 * @returns The row's `prepare`.
 */
const beforePrepare = (announced: boolean) => (ctx: Context) => {
  afterGitInfo(ctx, { changedFiles: ['src/Button.tsx'] });
  ctx.sourceDir = path.resolve('storybook-static');
  ctx.storybook = {
    configDir: '.storybook',
    projectRoot: process.cwd(),
    staticDirs: [],
  };
  if (announced) {
    const build = { id: 'build-id', number: 1, reportToken: 'report-token', browsers: ['chrome'] };
    ctx.announcedBuild = build as Context['announcedBuild'];
  } else {
    ctx.turboSnap = {};
  }
};

const userFailure = (thrown: string | RegExp, exitCode: number): Outcome => ({
  thrown: typeof thrown === 'string' ? thrown : expect.stringMatching(thrown),
  exitCode,
  sentry: [],
  print: 'task',
  onTaskError: true,
});

const uploadBuild = (fields: Record<string, unknown>) => ({
  data: { uploadBuild: { info: { targets: [] }, userErrors: [], ...fields } },
});

describe('failures prepare throws', () => {
  it.each<[string, BuildRow, Outcome]>([
    [
      'TurboSnap 1.0 with a --storybook-base-dir that holds none of the changed modules',
      {
        steps: ['prepare'],
        repository: true,
        files: STORYBOOK,
        argv: ['--storybook-base-dir', 'does-not-exist'],
        prepare: beforePrepare(false),
      },
      userFailure(/^TaskFailure: /, 254),
    ],
    [
      'TurboSnap 1.0 for Vitest with no source modules in the stats',
      {
        steps: ['prepare'],
        repository: true,
        files: STORYBOOK,
        argv: ['--vitest'],
        prepare: beforePrepare(false),
      },
      userFailure(/^TaskFailure: /, 254),
    ],
  ])('%s', async (_, row, expected) => {
    expect(await runBuild(row)).toEqual(expected);
  });
});

describe('upload', () => {
  it('a rejected upload exits 255 without a box or a report', async () => {
    const outcome = await runBuild({
      steps: ['prepare', 'upload'],
      files: STORYBOOK,
      prepare: beforePrepare(true),
      index: {
        UploadBuildMutation: uploadBuild({
          userErrors: [{ __typename: 'MaxFileCountExceededError', message: 'Too many files' }],
        }),
      },
    });
    expect(outcome).toEqual(userFailure('TaskFailure: Upload rejected due to user error', 255));
  });

  it('reports failing to prepare or read a skipped build, and the build still passes', async () => {
    const outcome = await runBuild({
      steps: ['prepare', 'upload'],
      files: STORYBOOK,
      prepare: beforePrepare(true),
      index: {
        UploadBuildMutation: uploadBuild({ build: { id: 'build-id', status: 'SKIPPED' } }),
        PrepareBuild: { errors: [{ message: 'Something broke' }] },
        SkippedBuildQuery: { errors: [{ message: 'Something broke' }] },
      },
    });
    // GraphQL errors are plain objects, which Sentry titles Error.
    expect(outcome).toEqual({
      exitCode: 0,
      sentry: ['Error', 'Error'],
      print: 'nothing',
      onTaskError: false,
    });
  });
});
