/* eslint-disable max-lines -- the file grew past 500 lines pinning the snapshot routing (review request) */

import { stripVTControlCharacters } from 'node:util';

import waitForBuildToComplete, {
  NotifyConnectionError,
  NotifyServiceAuthenticationError,
  NotifyServiceError,
  NotifyServiceMessageTimeoutError,
} from '@cli/waitForBuildToComplete';
import * as Sentry from '@sentry/node';
import { describe, expect, it, vi } from 'vitest';

import TestLogger from '../lib/testLogger';
import { keepBranchDecisions } from '../options';
import { runSteps } from '../renderer/steps';
import { buildTests } from '../ui/components/__fixtures__/buildTests';
import { snapshotStep } from './snapshot';

const applySnapshotOutput = snapshotStep.applyOutput;
const extractSnapshotInput = snapshotStep.extractInput;
const snapshotProject = snapshotStep.run;

vi.mock('@sentry/node', () => ({
  captureException: vi.fn(),
}));

vi.mock(import('@cli/waitForBuildToComplete'), async (importOriginal) => {
  const originalModule = await importOriginal();
  // returning a partial mock: mocked default function, but original NotifyServiceError and NotifyConnectionError
  return {
    ...originalModule,
    default: vi.fn(),
  };
});

const environment = {
  CHROMATIC_POLL_INTERVAL: 0,
  CHROMATIC_OUTPUT_INTERVAL: 0,
  CHROMATIC_NOTIFY_SERVICE_URL: 'wss://test.com',
};
const log = new TestLogger();

const createBaseTestContext = () => ({
  client: { runQuery: vi.fn(), setAuthorization: vi.fn() },
  env: environment,
  log,
  options: {},
});

const mockWaitForBuildToComplete = vi.mocked(waitForBuildToComplete);

// What gitInfo decides for a branch that turns none of the branch-glob options on.
const noBranchOptions = {
  onlyChanged: false,
  skip: false,
  autoAcceptChanges: false,
  exitZeroOnChanges: false,
  exitOnceUploaded: false,
  forceRebuild: false,
  ignoreLastBuildOnBranch: false,
};

// Project ctx into the (deps, input) seam the way `runTask` would, run the task body, then fold its
// result back onto ctx so the legacy assertions (ctx.build, ctx.exitCode) keep holding. gitInfo
// would have kept the branch decisions first, with exitZeroOnChanges as given.
const runSnapshot = async (ctx: any, exitZeroOnChanges = false) => {
  keepBranchDecisions(ctx, { ...noBranchOptions, exitZeroOnChanges });
  const report = vi.fn();
  const deps = { report, client: ctx.client, log: ctx.log, env: ctx.env, options: ctx.options };
  const input = extractSnapshotInput(ctx);
  const result = await snapshotProject(deps, input);
  if (result.kind === 'continue') {
    applySnapshotOutput(ctx, result.output);
  }
  return { result, report };
};

// Run a passing build whose project is linked to a repository, so the speed-up-CI tip is eligible.
const runLinkedBuild = (options = {}) => {
  const build = { app: { repository: { provider: 'github' } }, number: 1, features: {} };
  const ctx = { ...createBaseTestContext(), build, uploadedBytes: 100, options } as any;
  ctx.client.runQuery.mockReturnValueOnce({
    app: { build: { changeCount: 0, status: 'PASSED', completedAt: 1 } },
  });
  return runSnapshot(ctx);
};

// Answers the poll and the test-list query by name, so the assertions don't depend on call order.
const contextFor = (status: string, testsQuery: () => unknown, completed = {}) => {
  const build = { app: {}, number: 7, features: {}, reportToken: 'report-token' };
  const ctx = { ...createBaseTestContext(), build } as any;
  ctx.client.runQuery.mockImplementation(async (query: string) =>
    query.includes('SnapshotBuildTestsQuery')
      ? testsQuery()
      : { app: { build: { status, errorCount: 1, pendingCount: 1, completedAt: 1, ...completed } } }
  );
  return ctx;
};

const testsQueryCalls = (ctx: any) =>
  ctx.client.runQuery.mock.calls.filter(([query]) => query.includes('SnapshotBuildTestsQuery'));

describe('snapshotProject', () => {
  it('waits for the build to complete and sets it on context', async () => {
    const build = {
      app: { repository: { provider: 'github' } },
      number: 1,
      features: {},
      reportToken: 'report-token',
    };
    const ctx = { ...createBaseTestContext(), build } as any;

    ctx.client.runQuery.mockReturnValueOnce({ app: { build: { status: 'IN_PROGRESS' } } });
    ctx.client.runQuery.mockReturnValueOnce({
      app: { build: { changeCount: 0, status: 'PASSED', completedAt: 1 } },
    });

    await runSnapshot(ctx);
    expect(ctx.client.runQuery).toHaveBeenCalledWith(
      expect.stringMatching(/SnapshotBuildQuery/),
      { number: 1 },
      { headers: { Authorization: `Bearer report-token` } }
    );
    expect(ctx.client.runQuery).toHaveBeenCalledTimes(2);
    expect(ctx.build).toEqual({ ...build, changeCount: 0, status: 'PASSED', completedAt: 1 });
    expect(ctx.exitCode).toBe(0);
  });

  describe('speed-up-CI tip', () => {
    it('suggests --exit-once-uploaded for CI builds', async () => {
      await runLinkedBuild();
      expect(log.info).toHaveBeenCalledWith(expect.stringContaining('--exit-once-uploaded'));
    });

    it('suggests the exitOnceUploaded workflow input in the GitHub Action', async () => {
      await runLinkedBuild({ inAction: true });
      expect(log.info).toHaveBeenCalledWith(expect.stringContaining('exitOnceUploaded: true'));
    });

    it('is not shown for local builds', async () => {
      await runLinkedBuild({ isLocalBuild: true });
      expect(log.info).not.toHaveBeenCalledWith(
        expect.stringContaining('Speed up Continuous Integration')
      );
    });
  });

  it('queries the counts and keeps the verify-time features on the completed build', async () => {
    const features = { uiTests: true, uiReview: false, accessibilityTests: { enabled: true } };
    const build = { app: {}, number: 1, features, reportToken: 'report-token' };
    const ctx = { ...createBaseTestContext(), build } as any;

    ctx.client.runQuery.mockReturnValueOnce({
      app: {
        build: { ignoredCount: 3, pendingCount: 2, status: 'PASSED', completedAt: 1 },
      },
    });

    await runSnapshot(ctx);
    expect(ctx.client.runQuery).toHaveBeenCalledWith(
      expect.stringContaining('ignoredCount: testCount(statuses: [IGNORED])'),
      { number: 1 },
      { headers: { Authorization: `Bearer report-token` } }
    );
    for (const field of [
      'pendingCount: testCount(statuses: [PENDING])',
      'acceptedCount: testCount(statuses: [ACCEPTED])',
      'deniedCount: testCount(statuses: [DENIED])',
    ]) {
      expect(ctx.client.runQuery).toHaveBeenCalledWith(
        expect.stringContaining(field),
        { number: 1 },
        { headers: { Authorization: `Bearer report-token` } }
      );
    }
    expect(ctx.build).toMatchObject({ ignoredCount: 3, pendingCount: 2, features });
  });

  it('sets exitCode to 1 when build has changes', async () => {
    const build = { app: { repository: { provider: 'github' } }, number: 1, features: {} };
    const ctx = { ...createBaseTestContext(), build, announcedBuild: build } as any;

    ctx.client.runQuery.mockReturnValueOnce({ app: { build: { status: 'IN_PROGRESS' } } });
    ctx.client.runQuery.mockReturnValueOnce({
      app: { build: { changeCount: 2, status: 'PENDING', completedAt: 1 } },
    });

    await runSnapshot(ctx);
    expect(ctx.build).toEqual({ ...build, changeCount: 2, status: 'PENDING', completedAt: 1 });
    expect(ctx.exitCode).toBe(1);
  });

  it('sets exitCode to 0 and routes to the passed log when build has changes but --exit-zero-on-changes is on', async () => {
    const build = { app: { repository: { provider: 'github' } }, number: 1, features: {} };
    const ctx = {
      ...createBaseTestContext(),
      build,
      announcedBuild: build,
    } as any;

    ctx.client.runQuery.mockReturnValueOnce({ app: { build: { status: 'IN_PROGRESS' } } });
    ctx.client.runQuery.mockReturnValueOnce({
      app: { build: { changeCount: 2, status: 'PENDING', completedAt: 1 } },
    });

    const { result } = await runSnapshot(ctx, true);
    expect(ctx.build).toEqual({ ...build, changeCount: 2, status: 'PENDING', completedAt: 1 });
    expect(ctx.exitCode).toBe(0);
    expect(result).toMatchObject({ kind: 'continue', output: { log: 'passed' } });
  });

  it('routes to the passed log for auto-accepted builds even with --exit-zero-on-changes set', async () => {
    const build = { app: { repository: { provider: 'github' } }, number: 1, features: {} };
    const ctx = {
      ...createBaseTestContext(),
      build,
      announcedBuild: build,
    } as any;

    ctx.client.runQuery.mockReturnValueOnce({
      app: {
        build: { changeCount: 2, status: 'ACCEPTED', autoAcceptChanges: true, completedAt: 1 },
      },
    });

    const { result } = await runSnapshot(ctx, true);
    expect(ctx.exitCode).toBe(0);
    expect(result).toMatchObject({ kind: 'continue', output: { log: 'passed' } });
  });

  it('logs the changes reason for accepted builds with neither auto-accept nor --exit-zero-on-changes', async () => {
    const build = { app: { repository: { provider: 'github' } }, number: 1, features: {} };
    const ctx = { ...createBaseTestContext(), build, announcedBuild: build } as any;

    ctx.client.runQuery.mockReturnValueOnce({
      app: { build: { changeCount: 2, status: 'ACCEPTED', completedAt: 1 } },
    });

    const { result } = await runSnapshot(ctx);
    expect(ctx.exitCode).toBe(1);
    expect(result).toMatchObject({ kind: 'continue', output: { log: 'changes' } });
  });

  it('sets exitCode to 2 when build is broken (capture error)', async () => {
    const build = { app: { repository: { provider: 'github' } }, number: 1, features: {} };
    const ctx = { ...createBaseTestContext(), build, announcedBuild: build } as any;

    ctx.client.runQuery.mockReturnValueOnce({ app: { build: { status: 'IN_PROGRESS' } } });
    ctx.client.runQuery.mockReturnValueOnce({
      app: { build: { changeCount: 2, status: 'BROKEN', completedAt: 1 } },
    });

    await runSnapshot(ctx);
    expect(ctx.build).toEqual({ ...build, changeCount: 2, status: 'BROKEN', completedAt: 1 });
    expect(ctx.exitCode).toBe(2);
  });

  describe('result test lists', () => {
    const renderFailureTests = buildTests('Icon', 1);
    const pendingTests = buildTests('Form', 1);

    it('fetches the lists once the build completes, capped at 50, with the report token', async () => {
      const ctx = contextFor('BROKEN', () => ({
        app: { build: { renderFailureCount: 1, renderFailureTests, pendingTests } },
      }));

      await runSnapshot(ctx);

      expect(testsQueryCalls(ctx)).toEqual([
        [
          expect.stringContaining(
            'renderFailureTests: tests(statuses: [BROKEN], hasInteractionFailure: false, limit: $limit)'
          ),
          { number: 7, limit: 50 },
          { headers: { Authorization: 'Bearer report-token' } },
        ],
      ]);
      expect(ctx.build).toMatchObject({ renderFailureTests, pendingTests });
      expect(ctx.exitCode).toBe(2);
    });

    // Someone can review tests between the last poll and the list query.
    it('replaces the poll counts with the counts read alongside the lists', async () => {
      const ctx = contextFor(
        'PENDING',
        () => ({ app: { build: { pendingCount: 1, pendingTests } } }),
        {
          pendingCount: 80,
        }
      );

      await runSnapshot(ctx);

      expect(ctx.build.pendingCount).toBe(1);
      expect(ctx.log.error).toHaveBeenCalledWith(expect.not.stringContaining('more'));
    });

    it('does not fetch the lists for a passed build', async () => {
      const ctx = contextFor('PASSED', () => ({ app: { build: { renderFailureTests } } }));

      await runSnapshot(ctx);

      expect(testsQueryCalls(ctx)).toEqual([]);
    });

    // Auto-accept covers changes, not errors: a broken auto-accepted build still prints its errors.
    it.each([
      ['BROKEN', 1],
      ['PENDING', 0],
    ])('fetches the lists for an auto-accepted %s build: %i calls', async (status, calls) => {
      const ctx = contextFor(status, () => ({ app: { build: { renderFailureTests } } }), {
        autoAcceptChanges: true,
      });

      await runSnapshot(ctx);

      expect(testsQueryCalls(ctx)).toHaveLength(calls);
    });

    // Under --exit-zero-on-changes, an accepted build prints the passed message, which lists no
    // tests. Pending builds print the result block, while onboarding too.
    it.each([
      ['ACCEPTED', false, 0],
      ['PENDING', false, 1],
      ['PENDING', true, 1],
    ])(
      'fetches the lists for a %s build under --exit-zero-on-changes (onboarding: %s): %i calls',
      async (status, isOnboarding, calls) => {
        const ctx = contextFor(status, () => ({ app: { build: { pendingTests } } }));
        ctx.isOnboarding = isOnboarding;

        await runSnapshot(ctx, true);

        expect(testsQueryCalls(ctx)).toHaveLength(calls);
        expect(ctx.exitCode).toBe(0);
      }
    );

    it('keeps the exit code and leaves the lists out when the index rejects the query', async () => {
      const ctx = contextFor('PENDING', () => {
        throw { name: 'GraphQLError', message: 'Cannot access those build fields' };
      });

      await runSnapshot(ctx);

      expect(ctx.exitCode).toBe(1);
      expect(ctx.build.pendingTests).toBeUndefined();
      expect(ctx.log.error).toHaveBeenCalledWith(expect.stringContaining('1 change needs review'));
    });
  });

  it('sets exitCode to 3 when build fails (system error)', async () => {
    const build = { app: { repository: { provider: 'github' } }, number: 1, features: {} };
    const ctx = { ...createBaseTestContext(), build, announcedBuild: build } as any;

    ctx.client.runQuery.mockReturnValueOnce({ app: { build: { status: 'IN_PROGRESS' } } });
    ctx.client.runQuery.mockReturnValueOnce({
      app: { build: { changeCount: 2, status: 'FAILED', completedAt: 1 } },
    });

    await runSnapshot(ctx);
    expect(ctx.build).toEqual({ ...build, changeCount: 2, status: 'FAILED', completedAt: 1 });
    expect(ctx.exitCode).toBe(3);
  });

  it('sets exitCode to 6 when build is canceled', async () => {
    const build = { app: { repository: { provider: 'github' } }, number: 1, features: {} };
    const ctx = { ...createBaseTestContext(), build, announcedBuild: build } as any;

    ctx.client.runQuery.mockReturnValueOnce({
      app: { build: { status: 'CANCELLED', completedAt: 1 } },
    });

    await runSnapshot(ctx);
    expect(ctx.exitCode).toBe(6);
  });

  it('reports snapshot-count progress through deps.report', async () => {
    const build = {
      app: { repository: { provider: 'github' } },
      number: 1,
      features: {},
      reportToken: 'report-token',
      actualTestCount: 5,
      inProgressCount: 5,
    };
    const ctx = { ...createBaseTestContext(), build } as any;

    ctx.client.runQuery.mockReturnValueOnce({
      app: { build: { status: 'IN_PROGRESS', inProgressCount: 5 } },
    });
    ctx.client.runQuery.mockReturnValueOnce({
      app: { build: { status: 'IN_PROGRESS', inProgressCount: 3 } },
    });
    ctx.client.runQuery.mockReturnValueOnce({
      app: { build: { changeCount: 0, status: 'PASSED', completedAt: 1, inProgressCount: 0 } },
    });

    const { report } = await runSnapshot(ctx);

    expect(report).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ progress: { progress: 1, total: 5, unit: 'snapshots' } })
    );
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ progress: { progress: 3, total: 5, unit: 'snapshots' } })
    );
    // Each report carries the live polled build so the engine can keep ctx.build fresh mid-task.
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ build: expect.objectContaining({ status: 'IN_PROGRESS' }) })
    );
  });

  it('does not call waitForBuildToComplete if there are no tests', async () => {
    const build = {
      app: { repository: { provider: 'github' } },
      number: 1,
      features: {},
      reportToken: 'report-token',
      id: 'build-123',
      actualTestCount: 0,
    };
    const ctx = { ...createBaseTestContext(), build } as any;

    mockWaitForBuildToComplete.mockResolvedValue();
    ctx.client.runQuery.mockReturnValueOnce({
      app: { build: { changeCount: 0, status: 'PASSED', completedAt: 1 } },
    });

    await runSnapshot(ctx);

    expect(mockWaitForBuildToComplete).not.toHaveBeenCalled();
  });

  it('calls waitForBuildToComplete with correct arguments', async () => {
    const build = {
      app: { repository: { provider: 'github' } },
      number: 1,
      features: {},
      reportToken: 'report-token',
      id: 'build-123',
      actualTestCount: 1,
    };
    const ctx = { ...createBaseTestContext(), build } as any;

    mockWaitForBuildToComplete.mockResolvedValue();
    ctx.client.runQuery.mockReturnValueOnce({
      app: { build: { changeCount: 0, status: 'PASSED', completedAt: 1 } },
    });

    await runSnapshot(ctx);

    expect(mockWaitForBuildToComplete).toHaveBeenCalledWith({
      notifyServiceUrl: environment.CHROMATIC_NOTIFY_SERVICE_URL,
      buildId: 'build-123',
      progressMessageCallback: expect.any(Function),
      log: ctx.log,
      headers: {
        Authorization: 'Bearer report-token',
      },
    });
  });

  it('handles NotifyConnectionError gracefully and continues execution', async () => {
    const build = {
      app: { repository: { provider: 'github' } },
      number: 1,
      features: {},
      reportToken: 'report-token',
      id: 'build-123',
      actualTestCount: 1,
    };
    const ctx = { ...createBaseTestContext(), build } as any;

    const connectionError = new NotifyConnectionError('Failed to connect to notify service', 1006);
    mockWaitForBuildToComplete.mockRejectedValue(connectionError);
    ctx.client.runQuery.mockReturnValueOnce({
      app: { build: { changeCount: 0, status: 'PASSED', completedAt: 1 } },
    });

    await runSnapshot(ctx);

    expect(ctx.log.debug).toHaveBeenCalledWith(
      'Failed to connect to notify service, falling back to polling: code: 1006, original error: undefined'
    );
    expect(ctx.build).toEqual({ ...build, changeCount: 0, status: 'PASSED', completedAt: 1 });
    expect(ctx.exitCode).toBe(0);
  });

  it('handles NotifyServiceError gracefully and continues execution', async () => {
    const build = {
      app: { repository: { provider: 'github' } },
      number: 1,
      features: {},
      reportToken: 'report-token',
      id: 'build-123',
      actualTestCount: 1,
    };
    const ctx = { ...createBaseTestContext(), build } as any;

    const notifyError = new NotifyServiceError(
      'Connection failed',
      1001,
      'Going away',
      new Error('Original error')
    );
    mockWaitForBuildToComplete.mockRejectedValue(notifyError);
    ctx.client.runQuery.mockReturnValueOnce({
      app: { build: { changeCount: 0, status: 'PASSED', completedAt: 1 } },
    });

    await runSnapshot(ctx);

    expect(ctx.log.debug).toHaveBeenCalledWith(
      'Error getting updates from notify service: Connection failed code: 1001, reason: Going away, original error: Original error'
    );
    expect(ctx.build).toEqual({ ...build, changeCount: 0, status: 'PASSED', completedAt: 1 });
    expect(ctx.exitCode).toBe(0);
  });

  it('handles NotifyServiceMessageTimeoutError gracefully and continues execution', async () => {
    const build = {
      app: { repository: { provider: 'github' } },
      number: 1,
      features: {},
      reportToken: 'report-token',
      id: 'build-123',
      actualTestCount: 1,
    };
    const ctx = { ...createBaseTestContext(), build } as any;

    const timeoutError = new NotifyServiceMessageTimeoutError(
      'Timed out waiting for message',
      408,
      '408 Request Timeout'
    );
    mockWaitForBuildToComplete.mockRejectedValue(timeoutError);
    ctx.client.runQuery.mockReturnValueOnce({
      app: { build: { changeCount: 0, status: 'PASSED', completedAt: 1 } },
    });

    await runSnapshot(ctx);

    expect(ctx.log.debug).toHaveBeenCalledWith(
      'Timed out waiting for message from notify service, falling back to polling'
    );
    expect(Sentry.captureException).toHaveBeenCalledWith(timeoutError);
    expect(ctx.build).toEqual({ ...build, changeCount: 0, status: 'PASSED', completedAt: 1 });
    expect(ctx.exitCode).toBe(0);
  });

  it('handles generic errors gracefully and continues execution', async () => {
    const build = {
      app: { repository: { provider: 'github' } },
      number: 1,
      features: {},
      reportToken: 'report-token',
      id: 'build-123',
      actualTestCount: 1,
    };
    const ctx = { ...createBaseTestContext(), build } as any;

    const genericError = new Error('Generic connection error');
    mockWaitForBuildToComplete.mockRejectedValue(genericError);
    ctx.client.runQuery.mockReturnValueOnce({
      app: { build: { changeCount: 0, status: 'PASSED', completedAt: 1 } },
    });

    await runSnapshot(ctx);

    expect(ctx.log.error).toHaveBeenCalledWith(
      'Unexpected error from notify service: Generic connection error'
    );
    expect(ctx.build).toEqual({ ...build, changeCount: 0, status: 'PASSED', completedAt: 1 });
    expect(ctx.exitCode).toBe(0);
  });

  it('handles authentication errors gracefully and continues execution', async () => {
    const build = {
      app: { repository: { provider: 'github' } },
      number: 1,
      features: {},
      reportToken: 'report-token',
      id: 'build-123',
      actualTestCount: 1,
    };
    const ctx = { ...createBaseTestContext(), build } as any;

    const authenticationError = new NotifyServiceAuthenticationError('Unauthorized request', 401);
    mockWaitForBuildToComplete.mockRejectedValue(authenticationError);
    ctx.client.runQuery.mockReturnValueOnce({
      app: { build: { changeCount: 0, status: 'PASSED', completedAt: 1 } },
    });

    await runSnapshot(ctx);

    expect(ctx.log.debug).toHaveBeenCalledWith(
      'Error authenticating with notify service: 401 Unauthorized request'
    );
    expect(ctx.build).toEqual({ ...build, changeCount: 0, status: 'PASSED', completedAt: 1 });
    expect(ctx.exitCode).toBe(0);
  });

  it('names the test at the cursor in interactive progress, and none past the last test', async () => {
    const tests = buildTests('Button', 2);
    const build = {
      app: {},
      number: 1,
      features: {},
      reportToken: 'report-token',
      tests,
      testCount: 2,
      actualTestCount: 2,
      id: 'build-123',
    };
    const ctx = { ...createBaseTestContext(), build, options: { interactive: true } } as any;

    let progressCallback: any;
    mockWaitForBuildToComplete.mockImplementation(({ progressMessageCallback }) => {
      progressCallback = progressMessageCallback;
      return Promise.resolve();
    });
    ctx.client.runQuery.mockReturnValueOnce({
      app: { build: { changeCount: 0, status: 'PASSED', completedAt: 1 } },
    });

    const { report } = await runSnapshot(ctx);
    progressCallback({ inProgressCount: 1 });
    progressCallback({ inProgressCount: 0 });

    const outputs = report.mock.calls.map(([update]) => update.output);
    expect(outputs).toHaveLength(2);
    expect(outputs[0]).toContain('Button › Primary Dark');
    expect(outputs[1]).not.toContain('Button ›');
  });

  it('reports progress via the waitForBuildToComplete progress callback', async () => {
    const build = {
      app: { repository: { provider: 'github' } },
      number: 1,
      features: {},
      reportToken: 'report-token',
      actualTestCount: 5,
      id: 'build-123',
    };
    const ctx = { ...createBaseTestContext(), build } as any;

    let progressCallback: any;
    mockWaitForBuildToComplete.mockImplementation(({ progressMessageCallback }) => {
      progressCallback = progressMessageCallback;
      return Promise.resolve();
    });
    ctx.client.runQuery.mockReturnValueOnce({
      app: { build: { changeCount: 0, status: 'PASSED', completedAt: 1 } },
    });

    const { report } = await runSnapshot(ctx);

    progressCallback({ inProgressCount: 3, status: 'IN_PROGRESS' });
    progressCallback({ inProgressCount: 1, status: 'IN_PROGRESS' });

    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ progress: { progress: 3, total: 5, unit: 'snapshots' } })
    );
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ progress: { progress: 5, total: 5, unit: 'snapshots' } })
    );
  });
});

describe('applySnapshotOutput', () => {
  it('sets the exit code, writes the build onto ctx, and logs the passed message', () => {
    const build = { number: 1, changeCount: 0, webUrl: 'https://x' } as any;
    const ctx = { log, options: {} } as any;
    applySnapshotOutput(ctx, { outcome: 'OK', log: 'passed', build });

    expect(ctx.build).toBe(build);
    expect(ctx.exitCode).toBe(0);
    expect(ctx.log.info).toHaveBeenCalled();
  });

  it('sets the changes exit code as a user error and logs the changes message', () => {
    const build = { number: 1, changeCount: 2, webUrl: 'https://x' } as any;
    const ctx = { log, options: {} } as any;
    applySnapshotOutput(ctx, { outcome: 'BUILD_HAS_CHANGES', log: 'changes', build });

    expect(ctx.exitCode).toBe(1);
    expect(ctx.userError).toBe(true);
    expect(ctx.log.error).toHaveBeenCalled();
  });

  it('logs the completed-build summary for a pending build', () => {
    const build = { number: 1, changeCount: 2, status: 'PENDING', webUrl: 'https://x' } as any;
    const ctx = { log, options: {} } as any;
    applySnapshotOutput(ctx, { outcome: 'OK', log: 'passed', build });

    expect(ctx.exitCode).toBe(0);
    expect(ctx.log.info).toHaveBeenCalledWith(expect.stringContaining('View Build 1: https://x'));
  });
});

// A fresh logger per test, and `actualTestCount: 0` keeps the `pending` transition off the stats
// path. The task self-skips before it polls.
const createSkipContext = (overrides: any): any => {
  const ctx = {
    ...createBaseTestContext(),
    log: new TestLogger(),
    build: { actualTestCount: 0 },
    ...overrides,
  };
  keepBranchDecisions(ctx, noBranchOptions);
  return ctx;
};

describe('snapshot step skip frames', () => {
  it('renders the dry-run frame and does not set an exit code', async () => {
    const ctx = createSkipContext({ options: { dryRun: true } });

    await runSteps(ctx, [snapshotStep]);

    expect(ctx.log.info).toHaveBeenCalledWith(expect.stringContaining('Skipped due to --dry-run'));
    expect(ctx.client.runQuery).not.toHaveBeenCalled();
    expect(ctx.exitCode).toBeUndefined();
  });

  it('renders the dry-run frame when ctx.build is undefined', async () => {
    const ctx = createSkipContext({ options: { dryRun: true }, build: undefined });

    await expect(runSteps(ctx, [snapshotStep])).resolves.toBeUndefined();

    expect(ctx.log.info).toHaveBeenCalledWith(expect.stringContaining('Skipped due to --dry-run'));
    expect(ctx.exitCode).toBeUndefined();
  });

  it('renders a generic pending frame when ctx.build is the TurboSnap baseline build', async () => {
    // With --only-changed, gitInfo stores the baseline build, which has no test counts, and a dry
    // run never replaces it.
    const ctx = createSkipContext({
      options: { dryRun: true },
      build: { id: 'baseline', number: 1, status: 'PASSED', webUrl: 'https://example.com' },
      onlyStoryFiles: ['./src/Button.stories.tsx'],
    });

    await runSteps(ctx, [snapshotStep]);

    expect(ctx.log.info).toHaveBeenNthCalledWith(1, 'Test your stories');
  });

  it('renders the publish-only skip frame when ctx.skipSnapshots is set', async () => {
    const ctx = createSkipContext({ skipSnapshots: true, isPublishOnly: true });

    await runSteps(ctx, [snapshotStep]);

    expect(ctx.log.info).toHaveBeenCalledWith(
      expect.stringContaining('No UI tests or UI review enabled')
    );
    expect(ctx.exitCode).toBeUndefined();
  });

  it('renders the --exit-once-uploaded skip frame when ctx.skipSnapshots is set', async () => {
    const ctx = createSkipContext({ skipSnapshots: true });

    await runSteps(ctx, [snapshotStep]);

    expect(ctx.log.info).toHaveBeenCalledWith(
      expect.stringContaining('Skipped due to --exit-once-uploaded')
    );
    expect(ctx.client.runQuery).not.toHaveBeenCalled();
  });
});

// Run the snapshot step in a terminal for a build Chromatic completes with `status`, and return the
// line its Clack renderer ends the step with and the line under it.
const runInTerminal = async (status: string) => {
  const ctx = createSkipContext({
    options: { interactive: true },
    build: { app: {}, number: 7, actualTestCount: 0, features: {} },
  });
  ctx.client.runQuery.mockResolvedValue({ app: { build: { status, completedAt: 1 } } });
  let written = '';
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    written += String(chunk);
    return true;
  });
  try {
    await runSteps(ctx, [snapshotStep]);
  } finally {
    write.mockRestore();
  }
  const lines = stripVTControlCharacters(written).split('\n');
  const index = lines.findIndex((line) => line.includes('Build 7'));
  return { line: lines[index], next: lines[index + 1] };
};

describe('snapshot step completion in a terminal', () => {
  it('marks a passed build with the success mark', async () => {
    const { line } = await runInTerminal('PASSED');
    expect(line).toMatch(/^◆ {2}Build 7 passed!/);
  });

  it.for([
    ['BROKEN', 'Build 7 failed after'],
    ['FAILED', 'Build 7 failed due to system error'],
    ['CANCELLED', 'Build 7 canceled'],
  ])('marks a %s build with the error mark', async ([status, title]) => {
    const { line } = await runInTerminal(status);
    expect(line.startsWith(`■  ${title}`), line).toBe(true);
  });

  it('keeps the explanation under a failed build', async () => {
    const { next } = await runInTerminal('FAILED');
    expect(next).toContain('Please try again, or contact us if the problem persists');
  });
});
