import { describe, expect, it, vi } from 'vitest';

import { buildTests } from '../ui/components/__fixtures__/buildTests';
import { createBaseTestContext, log, runSnapshot } from './__fixtures__/snapshotHarness';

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
});
