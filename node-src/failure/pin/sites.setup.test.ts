/**
 * Pins each failure the auth, storybookInfo and initialize steps throw for real, from the input that
 * makes them throw to how the build ends.
 */
import './environment';
import '../../errorMonitoring';

import { describe, expect, it, vi } from 'vitest';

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

const ANNOUNCED = {
  data: {
    announceBuild: {
      id: 'build-id',
      number: 1,
      browsers: ['chrome'],
      reportToken: 'report-token',
      autoAcceptChanges: false,
      features: { isReactNativeApp: true },
      app: { id: 'app-id', turboSnapAvailability: 'APPLIED', isOnboarding: false },
    },
  },
};

describe('failures the steps before the build throw', () => {
  it.each<[string, BuildRow, Outcome]>([
    [
      'auth: an unknown project token (No app with code)',
      {
        steps: ['auth'],
        index: { CreateAppTokenMutation: { errors: [{ message: 'No app with code chpt_pin' }] } },
      },
      {
        thrown: 'TaskFailure: Invalid project token',
        exitCode: 202,
        sentry: [],
        print: 'task',
        onTaskError: true,
      },
    ],
    [
      'auth: a project the user token has no access to (No Access)',
      {
        steps: ['auth'],
        token: false,
        options: { projectId: 'Project:abc', userToken: 'user-token' },
        index: { CreateCLITokenMutation: { errors: [{ message: 'No Access' }] } },
      },
      {
        thrown: expect.stringMatching(/^TaskFailure: .*Project:abc/),
        exitCode: 202,
        sentry: [],
        print: 'task',
        onTaskError: true,
      },
    ],
    [
      'storybookInfo: no build script in package.json',
      { steps: ['storybookInfo'], scripts: {}, prepare: (ctx) => afterGitInfo(ctx) },
      {
        thrown: 'TaskFailure: Build script "build-storybook" not found in package.json',
        exitCode: 254,
        sentry: [],
        print: 'task',
        onTaskError: true,
      },
    ],
    [
      'initialize: --only-changed on a React Native project',
      {
        steps: ['initialize'],
        repository: true,
        argv: ['--only-changed'],
        index: { AnnounceBuildMutation: ANNOUNCED },
        prepare: (ctx) => {
          afterGitInfo(ctx);
          ctx.turboSnap = {};
          ctx.storybook = { projectRoot: process.cwd() } as any;
        },
      },
      {
        thrown: expect.stringMatching(/^TaskFailure: .*React Native/),
        exitCode: 255,
        sentry: [],
        print: 'task',
        onTaskError: true,
      },
    ],
  ])('%s', async (_, row, expected) => {
    expect(await runBuild(row)).toEqual(expected);
  });
});
