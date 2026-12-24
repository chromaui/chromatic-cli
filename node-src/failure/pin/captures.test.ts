/**
 * Pins the best-effort reports: Sentry captures that don't fail the build, such as a failed
 * metadata upload or analytics shutdown, each driven through the code that captures it.
 */
import './environment';
import '../../errorMonitoring';

import path from 'path';
import { describe, expect, it, vi } from 'vitest';

import { allowPnpRuntime } from '../../lib/installedPackages';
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

const BUILD = {
  id: 'build-id',
  number: 1,
  reportToken: 'report-token',
  browsers: ['chrome'],
  app: { id: 'app-id' },
  storybookUrl: 'https://storybook.example.com/',
};

// A build that published its Storybook, so runAll uploads the metadata files after it.
const published = (ctx: Context) => {
  afterGitInfo(ctx);
  ctx.announcedBuild = BUILD as unknown as Context['announcedBuild'];
  ctx.build = BUILD as unknown as Context['build'];
};

const passed = (sentry: string[]): Outcome => ({
  exitCode: 0,
  sentry,
  print: 'nothing',
  onTaskError: false,
});

const failingBuild = ['--build-command', 'node --eval process.exit(1)', '--output-dir', 'out'];

// What storybookInfo and initialize would have set.
const beforeBuild = (ctx: Context) => {
  afterGitInfo(ctx);
  ctx.storybook = { projectRoot: process.cwd() } as Context['storybook'];
  ctx.announcedBuild = BUILD as unknown as Context['announcedBuild'];
};

const target = (filePath: string) => ({
  filePath,
  formAction: 'https://uploads.example.com/',
  formFields: {},
});

describe('reports that keep the build going', () => {
  it.each<[string, BuildRow, Outcome]>([
    [
      'runBuild: analytics shutdown rejects',
      {
        steps: [],
        prepare: (ctx) => {
          ctx.analytics = {
            trackEvent: vi.fn(),
            shutdown: () => Promise.reject(new Error('Shutdown failed')),
          };
        },
      },
      passed(['Error']),
    ],
    [
      'uploadMetadataFiles: the index refuses the metadata upload',
      {
        steps: [],
        argv: ['--upload-metadata'],
        prepare: published,
        index: { UploadMetadataMutation: { errors: [{ message: 'Something broke' }] } },
      },
      passed(['Error']),
    ],
    [
      'uploadMetadataFiles: storage rejects a metadata file',
      {
        steps: [],
        argv: ['--upload-metadata'],
        prepare: (ctx) => {
          published(ctx);
          // Without retries, which back off for tens of seconds.
          ctx.env = { ...ctx.env, CHROMATIC_RETRIES: 0 };
        },
        index: {
          UploadMetadataMutation: ({ files }) => ({
            data: {
              uploadMetadata: {
                info: { targets: files.map(({ filePath }: any) => target(filePath)) },
                userErrors: [],
              },
            },
          }),
          upload: { status: 403 },
        },
      },
      passed(['Error', 'Error', 'Error']),
    ],
    [
      'uploadMetadataFiles: a log file it cannot copy, such as a folder',
      {
        steps: [],
        argv: ['--upload-metadata'],
        files: { 'chromatic-log/.keep': '' },
        prepare: (ctx) => {
          published(ctx);
          ctx.options.logFile = path.resolve('chromatic-log');
        },
        index: {
          UploadMetadataMutation: ({ files }) => ({
            data: {
              uploadMetadata: {
                info: { targets: files.map(({ filePath }: any) => target(filePath)) },
                userErrors: [],
              },
            },
          }),
          upload: { status: 204 },
        },
      },
      passed(['Error']),
    ],
  ])('%s', async (_, row, expected) => {
    expect(await runBuild(row)).toEqual(expected);
  });
});

describe('reports beside a failure', () => {
  it.each<[string, BuildRow, Outcome]>([
    [
      'indexClient: telemetry about a failed Storybook build fails to send',
      {
        steps: ['build'],
        argv: failingBuild,
        prepare: async (ctx) => {
          beforeBuild(ctx);
          const { createAnalyticsClient } = await import('../../lib/analytics');
          ctx.analytics = createAnalyticsClient(ctx);
        },
        index: { TrackCLITelemetryEvent: { errors: [{ message: 'Something broke' }] } },
      },
      {
        thrown: expect.stringMatching(/^TaskFailure: Command failed/),
        exitCode: 105,
        sentry: ['Error'],
        print: 'task',
        onTaskError: true,
      },
    ],
    [
      'buildStorybook: tracking a failed Storybook build throws',
      {
        steps: ['build'],
        argv: failingBuild,
        prepare: (ctx) => {
          beforeBuild(ctx);
          ctx.analytics = {
            trackEvent: () => {
              throw new Error('Tracking failed');
            },
            shutdown: async () => undefined,
          };
        },
      },
      {
        thrown: expect.stringMatching(/^TaskFailure: Command failed/),
        exitCode: 105,
        sentry: ['Error'],
        print: 'task',
        onTaskError: true,
      },
    ],
  ])('%s', async (_, row, expected) => {
    expect(await runBuild(row)).toEqual(expected);
  });
});

describe('reports on the way to a passing build', () => {
  it('snapshot: the notify service is unreachable, so it polls instead', async () => {
    const outcome = await runBuild({
      steps: ['snapshot'],
      prepare: (ctx) => {
        published(ctx);
        ctx.build = {
          ...BUILD,
          app: { account: {} },
          tests: [],
          actualTestCount: 1,
        } as unknown as Context['build'];
        ctx.env = { ...ctx.env, CHROMATIC_NOTIFY_SERVICE_URL: 'ws://127.0.0.1:9' };
      },
      index: {
        SnapshotBuildQuery: { data: { app: { build: { status: 'PASSED', completedAt: 1 } } } },
      },
    });
    expect(outcome).toEqual(passed(['NotifyConnectionError']));
  });

  it("pnpRuntime: a project's .pnp.cjs that throws when it sets up", async () => {
    allowPnpRuntime();
    const outcome = await runBuild({
      steps: ['storybookInfo'],
      prepare: (ctx) => afterGitInfo(ctx),
      files: { '.pnp.cjs': 'module.exports = { setup() { throw new Error("Broken PnP") } };' },
    });
    expect(outcome).toEqual(passed(['Error [pnp-runtime, Error]']));
  });
});

describe('TurboSnap 2.0', () => {
  it("reports stats it can't build a manifest from, then 1.0 fails the build as the user's", async () => {
    const outcome = await runBuild({
      steps: ['prepare'],
      repository: true,
      files: {
        'storybook-static/iframe.html': '<html></html>',
        'storybook-static/index.html': '<html></html>',
        'storybook-static/preview-stats.json': JSON.stringify({
          modules: [{ id: './src/Button.tsx', name: './src/Button.tsx', reasons: [] }],
        }),
        'src/Button.tsx': 'export {}',
        '.storybook/main.ts': 'export default {}',
      },
      prepare: (ctx) => {
        afterGitInfo(ctx, { changedFiles: ['src/Button.tsx'] });
        ctx.sourceDir = path.resolve('storybook-static');
        ctx.storybook = {
          configDir: '.storybook',
          projectRoot: process.cwd(),
          staticDirs: [],
        };
        ctx.announcedBuild = BUILD as unknown as Context['announcedBuild'];
        ctx.turboSnap = {};
      },
    });
    // 2.0 reports stats with no stories entry it recognizes. 1.0's failure to find CSF globs in them
    // fails the build as the user's, after logging what to fix, so Sentry gets only 2.0's report.
    expect(outcome).toEqual({
      thrown: 'TaskFailure: Could not retrieve dependent story files.',
      exitCode: 255,
      sentry: ['Error'],
      print: 'task',
      onTaskError: true,
    });
  });

  it('reports an E2E index.json it cannot read, then 1.0 fails the build', async () => {
    const outcome = await runBuild({
      steps: ['prepare'],
      repository: true,
      argv: ['--vitest'],
      files: {
        'storybook-static/iframe.html': '<html></html>',
        'storybook-static/index.html': '<html></html>',
        'storybook-static/index.json': '{',
        'storybook-static/preview-stats.json': JSON.stringify({
          modules: [{ id: './src/Button.tsx', name: './src/Button.tsx', reasons: [] }],
        }),
      },
      prepare: (ctx) => {
        afterGitInfo(ctx, { changedFiles: ['src/Button.tsx'] });
        ctx.sourceDir = path.resolve('storybook-static');
        ctx.storybook = { configDir: '.storybook', projectRoot: process.cwd(), staticDirs: [] };
        ctx.announcedBuild = BUILD as unknown as Context['announcedBuild'];
        ctx.turboSnap = {};
      },
    });
    // The SyntaxError escapes 2.0's own handling, so its outer catch reports it.
    expect(outcome).toEqual({
      thrown: 'TaskFailure: Could not retrieve dependent test files.',
      exitCode: 254,
      sentry: ['SyntaxError'],
      print: 'task',
      onTaskError: true,
    });
  });
});
