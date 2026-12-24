import waitForBuildToComplete, {
  NotifyConnectionError,
  NotifyServiceAuthenticationError,
  NotifyServiceError,
  NotifyServiceMessageTimeoutError,
} from '@cli/waitForBuildToComplete';
import * as Sentry from '@sentry/node';
import { describe, expect, it, vi } from 'vitest';

import { buildTests } from '../ui/components/__fixtures__/buildTests';
import { createBaseTestContext, environment, runSnapshot } from './__fixtures__/snapshotHarness';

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

const mockWaitForBuildToComplete = vi.mocked(waitForBuildToComplete);

describe('snapshotProject', () => {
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
