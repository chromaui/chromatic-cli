import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { exitCodes } from '../../failure/exitCodes';
import TestLogger from '../../lib/testLogger';
import { verifyBuild } from './verifyBuild';

const environment = {
  CHROMATIC_POLL_INTERVAL: 10,
  CHROMATIC_UPGRADE_TIMEOUT: 100,
  STORYBOOK_VERIFY_TIMEOUT: 20,
};
const log = new TestLogger();

const buildDeps = (client: { runQuery: ReturnType<typeof vi.fn> }) =>
  ({ client, env: environment, log, report: vi.fn() }) as any;

const defaultInput = {
  options: {},
  exitOnceUploaded: false,
  announcedBuild: { number: 1, reportToken: 'report-token' },
  storybookUrl: 'https://61b0a4b8ebf0e344c2aa231c-wdooytetbw.dev-chromatic.com/',
} as any;

// verifyBuild polls and times out on timers, so on real ones a busy machine can hit a timeout
// before polling finishes. This runs it on fake timers through its longest wait, the upgrade timeout.
const runVerifyBuild = async (client: { runQuery: ReturnType<typeof vi.fn> }) => {
  const run = verifyBuild(buildDeps(client), defaultInput);
  // Mark a rejection handled while the timers advance; the caller still sees it.
  run.catch(() => undefined);
  await vi.advanceTimersByTimeAsync(environment.CHROMATIC_UPGRADE_TIMEOUT);
  return run;
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('verifyBuild', () => {
  it('waits for the build to start', async () => {
    const build = {
      status: 'IN_PROGRESS',
      features: { uiTests: true, uiReview: false },
      app: {},
      startedAt: Date.now(),
    };
    const publishedBuild = { ...build, status: 'PUBLISHED', startedAt: null, upgradeBuilds: [] };
    const client = { runQuery: vi.fn() };
    client.runQuery
      // We can safely poll three times without hitting the timeout
      .mockReturnValueOnce({ app: { build: publishedBuild } })
      .mockReturnValueOnce({ app: { build: publishedBuild } })
      .mockReturnValue({ app: { build } });

    const result = await runVerifyBuild(client);

    expect(client.runQuery).toHaveBeenNthCalledWith(
      1,
      expect.stringMatching(/StartedBuildQuery/),
      { number: 1 },
      { headers: { Authorization: `Bearer report-token` } }
    );
    expect(client.runQuery).toHaveBeenNthCalledWith(
      2,
      expect.stringMatching(/StartedBuildQuery/),
      { number: 1 },
      { headers: { Authorization: `Bearer report-token` } }
    );
    expect(client.runQuery).toHaveBeenNthCalledWith(
      3,
      expect.stringMatching(/StartedBuildQuery/),
      { number: 1 },
      { headers: { Authorization: `Bearer report-token` } }
    );
    expect(client.runQuery).toHaveBeenNthCalledWith(
      4,
      expect.stringMatching(/VerifyBuildQuery[\S\s]*accessibilityTests\s*{\s*enabled\s*}/),
      { number: 1 },
      { headers: { Authorization: `Bearer report-token` } }
    );
    expect(client.runQuery).toHaveBeenCalledTimes(4);
    expect(result.build).toMatchObject(build);
    expect(result.limitOutcome).toBe(undefined);
    expect(result.skipSnapshots).toBe(false);
  });

  it('times out if build takes too long to start', async () => {
    const publishedBuild = {
      status: 'PUBLISHED',
      features: { uiTests: true, uiReview: false },
      app: {},
      startedAt: null,
      upgradeBuilds: [],
    };
    const client = { runQuery: vi.fn() };
    client.runQuery.mockReturnValue({ app: { build: publishedBuild } });

    const error = await runVerifyBuild(client).catch((error_) => error_);
    expect(error.message).toBe('Build verification timed out');
    expect(error.exitCode).toBe(exitCodes.VERIFICATION_TIMEOUT);
  });

  it('waits for upgrade builds before starting verification timeout', async () => {
    const build = {
      status: 'IN_PROGRESS',
      features: { uiTests: true, uiReview: false },
      app: {},
      startedAt: Date.now(),
    };
    const upgradeBuilds = [{ completedAt: null }];
    const completed = [{ completedAt: Date.now() }];
    const publishedBuild = { ...build, status: 'PUBLISHED', startedAt: null, upgradeBuilds };
    const client = { runQuery: vi.fn() };
    client.runQuery
      // Polling while upgrade builds are in progress is irrelevant
      .mockReturnValueOnce({ app: { build: publishedBuild } })
      .mockReturnValueOnce({ app: { build: publishedBuild } })
      .mockReturnValueOnce({ app: { build: publishedBuild } })
      .mockReturnValueOnce({ app: { build: publishedBuild } })
      .mockReturnValueOnce({ app: { build: publishedBuild } })
      // We can safely poll three times without hitting the timeout
      .mockReturnValueOnce({ app: { build: { ...publishedBuild, upgradeBuilds: completed } } })
      .mockReturnValueOnce({ app: { build: { ...publishedBuild, upgradeBuilds: completed } } })
      .mockReturnValue({ app: { build } });

    const result = await runVerifyBuild(client);

    expect(result.build).toMatchObject(build);
    expect(result.limitOutcome).toBe(undefined);
  });

  it('times out if upgrade builds take too long to complete', async () => {
    const build = {
      status: 'IN_PROGRESS',
      features: { uiTests: true, uiReview: false },
      app: {},
      startedAt: Date.now(),
    };
    const upgradeBuilds = [{ completedAt: null }];
    const publishedBuild = { ...build, status: 'PUBLISHED', startedAt: null, upgradeBuilds };
    const client = { runQuery: vi.fn() };
    client.runQuery.mockReturnValue({ app: { build: publishedBuild } });

    await expect(runVerifyBuild(client)).rejects.toThrow(
      'Timed out waiting for upgrade builds to complete'
    );
  });

  it('reports a limit exit code of 5 if build was limited', async () => {
    const client = { runQuery: vi.fn() };
    client.runQuery.mockReturnValue({
      app: {
        build: {
          number: 1,
          status: 'IN_PROGRESS',
          storybookUrl: 'https://5d67dc0374b2e300209c41e7-pfkaemtlit.chromatic.com/',
          features: { uiTests: true, uiReview: false },
          app: { account: {} },
          wasLimited: true,
          startedAt: Date.now(),
        },
      },
    });

    const result = await verifyBuild(buildDeps(client), defaultInput);
    expect(result.limitOutcome).toBe('BUILD_WAS_LIMITED');
  });

  it('reports a limit exit code of 11 if snapshot quota was reached', async () => {
    const client = { runQuery: vi.fn() };
    client.runQuery.mockReturnValue({
      app: {
        build: {
          number: 1,
          status: 'IN_PROGRESS',
          storybookUrl: 'https://5d67dc0374b2e300209c41e7-pfkaemtlit.chromatic.com/',
          features: { uiTests: true, uiReview: false },
          app: { account: { exceededThreshold: true } },
          wasLimited: true,
          startedAt: Date.now(),
        },
      },
    });

    const result = await verifyBuild(buildDeps(client), defaultInput);
    expect(result.limitOutcome).toBe('ACCOUNT_QUOTA_REACHED');
  });

  it('reports a limit exit code of 12 if payment is required', async () => {
    const client = { runQuery: vi.fn() };
    client.runQuery.mockReturnValue({
      app: {
        build: {
          number: 1,
          status: 'IN_PROGRESS',
          storybookUrl: 'https://5d67dc0374b2e300209c41e7-pfkaemtlit.chromatic.com/',
          features: { uiTests: true, uiReview: false },
          app: { account: { paymentRequired: true } },
          wasLimited: true,
          startedAt: Date.now(),
        },
      },
    });

    const result = await verifyBuild(buildDeps(client), defaultInput);
    expect(result.limitOutcome).toBe('ACCOUNT_PAYMENT_REQUIRED');
  });

  it('skips snapshotting for publish-only builds', async () => {
    const client = { runQuery: vi.fn() };
    client.runQuery.mockReturnValue({
      app: {
        build: {
          number: 1,
          status: 'IN_PROGRESS',
          storybookUrl: 'https://5d67dc0374b2e300209c41e7-pfkaemtlit.chromatic.com/',
          features: { uiTests: false, uiReview: false },
          app: { account: { paymentRequired: true } },
          wasLimited: true,
          startedAt: Date.now(),
        },
      },
    });

    const result = await verifyBuild(buildDeps(client), defaultInput);
    expect(result.isPublishOnly).toBe(true);
    expect(result.skipSnapshots).toBe(true);
  });

  it('logs build failure reasons and throws error with exit code of 23', async () => {
    const client = { runQuery: vi.fn() };
    client.runQuery.mockReturnValue({
      app: {
        build: {
          startedAt: Date.now(),
          failureReason: "Viewport width in mode 'w30000h1000' is out of range [200, 2560]",
        },
      },
    });

    await expect(verifyBuild(buildDeps(client), defaultInput)).rejects.toThrow(
      expect.objectContaining({
        message: 'Failed to publish build',
        exitCode: exitCodes.STORYBOOK_BROKEN,
      })
    );

    const warning = log.warn.mock.calls[0][0];
    expect(warning).toMatchInlineSnapshot(`
      "✖ Failed to extract stories from your Storybook
      This is usually a problem with your published Storybook, not with Chromatic.

      Build and open your Storybook locally and check the browser console for errors.
      Visit your published Storybook at https://61b0a4b8ebf0e344c2aa231c-wdooytetbw.dev-chromatic.com/
      The following error was encountered while running your Storybook:

      Viewport width in mode 'w30000h1000' is out of range [200, 2560]"
    `);
  });

  it('logs Vitest test run build failure reasons and throws error with exit code of 23', async () => {
    const client = { runQuery: vi.fn() };
    client.runQuery.mockReturnValue({
      app: {
        build: {
          startedAt: Date.now(),
          failureReason: "Viewport width in mode 'w30000h1000' is out of range [200, 2560]",
        },
      },
    });

    await expect(
      verifyBuild(buildDeps(client), {
        ...defaultInput,
        options: { ...defaultInput.options, vitest: true },
      })
    ).rejects.toThrow(
      expect.objectContaining({
        message: 'Failed to publish build',
        exitCode: exitCodes.STORYBOOK_BROKEN,
      })
    );

    const warning = log.warn.mock.calls[0][0];
    expect(warning).toMatchInlineSnapshot(`
      "✖ Failed to process your Vitest test run
      This is usually caused by an issue with your test or configuration, not Chromatic.
      Review the error below, then update the affected test or configuration and rerun Vitest.

      Viewport width in mode 'w30000h1000' is out of range [200, 2560]

      View the published archives at https://61b0a4b8ebf0e344c2aa231c-wdooytetbw.dev-chromatic.com/"
    `);
  });
});

// A client whose every query answers with this build, as one that has already started.
const clientFor = (build: Record<string, unknown>) => ({
  runQuery: vi.fn().mockReturnValue({ app: { build } }),
});

describe('verifyBuild notices', () => {
  const noticesInput = { ...defaultInput, storybookUrl: 'https://storybook.example.com/' };
  const startedBuild = {
    number: 1,
    status: 'IN_PROGRESS',
    features: { uiTests: true, uiReview: false },
    app: { manageUrl: 'https://www.chromatic.com/manage' },
    startedAt: Date.now(),
    componentCount: 1,
    specCount: 2,
    actualCaptureCount: 2,
    inheritedCaptureCount: 3,
    turboSnapEnabled: true,
    tests: [
      { spec: { name: 'Primary', component: { name: 'Button', displayName: 'Button' } } },
      { spec: { name: 'Secondary', component: { name: 'Button', displayName: 'Button' } } },
    ],
  };
  it('reports a partial build for --only-story-names and --only-story-files, not for TurboSnap 2.0 files', async () => {
    const deps = buildDeps(clientFor(startedBuild));
    await verifyBuild(deps, {
      ...noticesInput,
      options: { onlyStoryNames: ['Button/*'] },
      onlyStoryFiles: ['Button.stories.tsx'],
      turboSnapOutcome: { mechanism: 'v2' },
    });
    expect(deps.report.mock.calls).toEqual([
      [
        {
          status: 'pending',
          title: 'Starting partial build',
          output: "Snapshots will be limited to stories matching 'Button/*'",
        },
      ],
    ]);

    const filesDeps = buildDeps(clientFor(startedBuild));
    await verifyBuild(filesDeps, { ...noticesInput, options: { onlyStoryFiles: ['Button.*'] } });
    expect(filesDeps.report.mock.calls).toEqual([
      [
        {
          status: 'pending',
          title: 'Starting partial build',
          output: "Snapshots will be limited to story files matching 'Button.*'",
        },
      ],
    ]);
  });

  it('logs the story list, TurboSnap and the published Storybook in that order for --list', async () => {
    const result = await verifyBuild(buildDeps(clientFor(startedBuild)), {
      ...noticesInput,
      options: { list: true },
      turboSnap: {},
    });

    expect(result.skipSnapshots).toBe(true);
    expect(log.warn).not.toHaveBeenCalled();
    expect(log.info.mock.calls.map(([message]) => message)).toMatchInlineSnapshot(`
      [
        "Listing available stories:
      → Button/Primary
      → Button/Secondary

      ℹ Use --only-story-names to run a build for a specific component or story.
      Globs are supported, for example: --only-story-names "Button/**"",
        "✔ TurboSnap enabled
      Capturing 2 snapshots; copying 3 snapshots with TurboSnap.",
        "✔ Storybook published
      We found 1 component with 2 stories.
      ℹ View your Storybook at https://storybook.example.com/",
      ]
    `);
  });

  it('warns that TurboSnap is unavailable instead of crediting it', async () => {
    await verifyBuild(buildDeps(clientFor(startedBuild)), {
      ...noticesInput,
      turboSnap: { unavailable: true },
    });

    expect(log.warn.mock.calls.map(([message]) => message)).toMatchInlineSnapshot(`
      [
        "⚠ TurboSnap not available for your account
      To ensure your project is fully setup and baselines are properly established,
      TurboSnap is not available until at least 10 builds are created from CI.

      ℹ Review your TurboSnap availability on the Manage screen:
      https://www.chromatic.com/manage",
      ]
    `);
    expect(log.info.mock.calls.map(([message]) => message)).toMatchInlineSnapshot(`
      [
        "✔ Storybook published
      We found 1 component with 2 stories.
      ℹ View your Storybook at https://storybook.example.com/",
      ]
    `);
  });

  it('logs nothing about TurboSnap when the build did not use it', async () => {
    await verifyBuild(buildDeps(clientFor(startedBuild)), {
      ...noticesInput,
      turboSnap: undefined,
    });
    await verifyBuild(buildDeps(clientFor({ ...startedBuild, turboSnapEnabled: false })), {
      ...noticesInput,
      turboSnap: {},
    });

    expect(log.warn).not.toHaveBeenCalled();
    expect(log.info.mock.calls.flat().join('\n')).not.toContain('TurboSnap');
  });
});
