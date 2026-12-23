/**
 * Pins how the verify and snapshot steps end a build: the exit code each build outcome the index
 * reports records, and each failure they throw for real.
 */
import './environment';
import '../../errorMonitoring';

import { describe, expect, it, vi } from 'vitest';

import type { Context } from '../../types';
import { afterGitInfo, type Answer, type BuildRow, type Outcome, runBuild } from './run';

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

const ANNOUNCED = { id: 'build-id', number: 1, reportToken: 'report-token', browsers: ['chrome'] };
const ACCOUNT = { exceededThreshold: false, paymentRequired: false, billingUrl: '', setupUrl: '' };

// What the steps before verify would have set.
const beforeVerify = (ctx: Context) => {
  afterGitInfo(ctx);
  ctx.announcedBuild = ANNOUNCED as Context['announcedBuild'];
};

// What the steps before snapshot would have set.
const beforeSnapshot = (ctx: Context) => {
  beforeVerify(ctx);
  ctx.build = {
    ...ANNOUNCED,
    app: { account: ACCOUNT },
    tests: [],
    actualTestCount: 0,
    features: { uiTests: true, uiReview: false },
  } as unknown as Context['build'];
};

const published = (status = 'PUBLISHED'): Answer => ({
  data: { publishBuild: { status, storybookUrl: 'https://storybook.example.com' } },
});
const started = (build: Record<string, unknown>): Answer => ({
  data: { app: { build: { startedAt: 1, upgradeBuilds: [], ...build } } },
});
const verified = (build: Record<string, unknown> = {}): Answer => ({
  data: {
    app: {
      build: {
        ...ANNOUNCED,
        status: 'IN_PROGRESS',
        specCount: 1,
        componentCount: 1,
        testCount: 1,
        actualTestCount: 1,
        webUrl: 'https://www.chromatic.com/build',
        features: { uiTests: true, uiReview: false },
        wasLimited: false,
        app: { account: ACCOUNT },
        tests: [],
        startedAt: 1,
        ...build,
      },
    },
  },
});

/**
 * A verify step that publishes, starts and verifies with these answers.
 *
 * @param answers The index's answers, by operation name, over a build that starts and verifies.
 *
 * @returns The row.
 */
const verify = (answers: BuildRow['index'] = {}): BuildRow => ({
  steps: ['verify'],
  prepare: beforeVerify,
  index: {
    PublishBuildMutation: published(),
    StartedBuildQuery: started({}),
    VerifyBuildQuery: verified(),
    ...answers,
  },
});

/**
 * A snapshot step whose build completes with this status.
 *
 * @param status The completed build's status.
 *
 * @returns The row.
 */
const snapshot = (status: string): BuildRow => ({
  steps: ['snapshot'],
  prepare: beforeSnapshot,
  index: {
    SnapshotBuildQuery: {
      data: { app: { build: { status, completedAt: 1, changeCount: 1, errorCount: 1 } } },
    },
    // The tests a build with changes or errors lists.
    SnapshotBuildTestsQuery: { data: { app: { build: {} } } },
  },
});

const ended = (exitCode: number): Outcome => ({
  exitCode,
  sentry: [],
  print: 'nothing',
  onTaskError: false,
});

describe('build outcomes verify records', () => {
  it.each<[string, BuildRow, Outcome]>([
    [
      'a limited build exits 5',
      verify({ VerifyBuildQuery: verified({ wasLimited: true }) }),
      ended(5),
    ],
    [
      'a limited build over its quota exits 11',
      verify({
        VerifyBuildQuery: verified({
          wasLimited: true,
          app: { account: { ...ACCOUNT, exceededThreshold: true } },
        }),
      }),
      ended(11),
    ],
    [
      'a limited build that needs payment exits 12',
      verify({
        VerifyBuildQuery: verified({
          wasLimited: true,
          app: { account: { ...ACCOUNT, paymentRequired: true } },
        }),
      }),
      ended(12),
    ],
    [
      'a limited publish-only build exits 0: OK overrides the limit code',
      verify({
        VerifyBuildQuery: verified({
          wasLimited: true,
          features: { uiTests: false, uiReview: false },
        }),
      }),
      ended(0),
    ],
  ])('%s', async (_, row, expected) => {
    expect(await runBuild(row)).toEqual(expected);
  });
});

describe('failures verify throws', () => {
  it.each<[string, BuildRow, Outcome]>([
    [
      'the index fails to publish the build',
      verify({ PublishBuildMutation: published('FAILED') }),
      {
        thrown: 'TaskFailure: Failed to publish build',
        exitCode: 3,
        sentry: ['TaskFailure'],
        print: 'box',
        onTaskError: true,
      },
    ],
    [
      'the Storybook is broken',
      verify({ StartedBuildQuery: started({ startedAt: null, failureReason: 'BROKEN' }) }),
      {
        thrown: 'TaskFailure: Failed to publish build',
        exitCode: 23,
        sentry: [],
        print: 'task',
        onTaskError: true,
      },
    ],
    [
      'the build never starts',
      {
        ...verify({ StartedBuildQuery: started({ startedAt: null }) }),
        prepare: (ctx) => {
          beforeVerify(ctx);
          ctx.env = { ...ctx.env, STORYBOOK_VERIFY_TIMEOUT: -1 };
        },
      },
      {
        thrown: 'TaskFailure: Build verification timed out',
        exitCode: 220,
        sentry: ['TaskFailure'],
        print: 'box',
        onTaskError: true,
      },
    ],
  ])('%s', async (_, row, expected) => {
    expect(await runBuild(row)).toEqual(expected);
  });
});

describe('build outcomes snapshot records', () => {
  it.each<[string, BuildRow, Outcome]>([
    ['a passed build exits 0', snapshot('PASSED'), ended(0)],
    ['a build with changes exits 1', snapshot('PENDING'), ended(1)],
    ['a denied build exits 1', snapshot('DENIED'), ended(1)],
    [
      'a build with changes exits 0 with --exit-zero-on-changes',
      { ...snapshot('PENDING'), argv: ['--exit-zero-on-changes'] },
      ended(0),
    ],
    ['a build with errors exits 2', snapshot('BROKEN'), ended(2)],
    ['a failed build exits 3', snapshot('FAILED'), ended(3)],
    ['a canceled build exits 6', snapshot('CANCELLED'), ended(6)],
    [
      'a status the CLI does not know throws a plain Error and exits 255',
      snapshot('SOMETHING_NEW'),
      {
        thrown: 'Error: Unexpected build status: SOMETHING_NEW',
        exitCode: 255,
        sentry: ['Error'],
        print: 'box',
        onTaskError: true,
      },
    ],
  ])('%s', async (_, row, expected) => {
    expect(await runBuild(row)).toEqual(expected);
  });
});
