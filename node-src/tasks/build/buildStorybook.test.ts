import { AnalyticsEvent } from '@cli/analytics/events';
import * as Sentry from '@sentry/node';
import { execa as execaDefault, parseCommandString } from 'execa';
import { readFileSync } from 'fs';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { exitCodes } from '../../failure/exitCodes';
import { createLogger } from '../../lib/log';
import TestLogger from '../../lib/testLogger';
import { buildStorybook } from './buildStorybook';

vi.mock('execa', async (importOriginal) => {
  const actual = await importOriginal<typeof import('execa')>();
  return {
    ...actual,
    execa: vi.fn(() => Promise.resolve()),
  };
});

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>();
  return {
    ...actual,
    existsSync: vi.fn(() => false),
    readFileSync: vi.fn(() => 'mock log content'),
  };
});
vi.mock('@sentry/node', () => ({
  captureException: vi.fn(),
}));

const execa = vi.mocked(execaDefault);

const baseInput = { git: {} } as any;

beforeEach(() => {
  execa.mockClear();
});

describe('buildStorybook', () => {
  it('runs the build command and returns the build log file', async () => {
    const deps = {
      env: { STORYBOOK_BUILD_TIMEOUT: 1000 },
      log: new TestLogger(),
      options: { storybookLogFile: 'build-storybook.log' },
    } as any;
    const input = { ...baseInput, buildCommand: 'npm run build:storybook --script-args' };

    const { buildLogFile } = await buildStorybook(deps, input);

    expect(buildLogFile).toMatch(/build-storybook\.log$/);
    const [cmd, ...args] = parseCommandString(input.buildCommand);
    expect(execa).toHaveBeenCalledWith(
      cmd,
      args,
      expect.objectContaining({ stdio: expect.any(Array) })
    );
    expect(deps.log.debug).toHaveBeenCalledWith('Running build command:', input.buildCommand);
  });

  it.each([
    ['a Storybook build', {}, 'storybook_build_failed'],
    ['an E2E build', { playwright: true }, 'e2e_build_failed'],
  ])('fails with exit code 106 when %s times out', async (_, options, errorCategory) => {
    const deps = {
      options: { buildScriptName: '', storybookLogFile: 'build-storybook.log', ...options },
      env: { STORYBOOK_BUILD_TIMEOUT: 20 },
      log: new TestLogger(),
      pkg: { version: '1.0.0' },
      analytics: { trackEvent: vi.fn() },
    } as any;
    const input = { ...baseInput, buildCommand: 'npm run build:storybook --script-args' };

    execa.mockReturnValue(new Promise((resolve) => setTimeout(resolve, 200)) as any);
    await expect(buildStorybook(deps, input)).rejects.toMatchObject({
      name: 'TaskFailure',
      message: 'Command timed out: npm run build:storybook --script-args',
      exitCode: 106,
      userError: true,
    });
    const [message] = deps.log.error.mock.calls[0];
    expect(message).toContain('The build command timed out after 20ms:');
    expect(message).toContain(input.buildCommand);
    expect(message).toContain(
      'To allow more time, set STORYBOOK_BUILD_TIMEOUT to a higher number of milliseconds.'
    );
    expect(message).toContain('mock log content');
    expect(deps.analytics.trackEvent).toHaveBeenCalledWith(
      AnalyticsEvent.CLI_STORYBOOK_BUILD_FAILED,
      expect.objectContaining({ errorCategory })
    );
  });

  it('still exits 106 when the build log cannot be read', async () => {
    const deps = {
      options: { buildScriptName: '', storybookLogFile: 'build-storybook.log', playwright: true },
      env: { STORYBOOK_BUILD_TIMEOUT: 20 },
      log: new TestLogger(),
    } as any;
    const input = { ...baseInput, buildCommand: 'npm run build:storybook' };

    vi.mocked(readFileSync).mockImplementationOnce(() => {
      throw Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' });
    });
    execa.mockReturnValue(new Promise((resolve) => setTimeout(resolve, 200)) as any);
    await expect(buildStorybook(deps, input)).rejects.toMatchObject({ exitCode: 106 });
    expect(deps.log.error).toHaveBeenCalledWith(expect.stringContaining('timed out after 20ms'));
  });

  it('throws a TaskFailure carrying the NPM_BUILD_STORYBOOK_FAILED exit code', async () => {
    const deps = {
      options: {},
      env: { STORYBOOK_BUILD_TIMEOUT: 0 },
      log: new TestLogger(),
    } as any;
    const input = { ...baseInput, buildCommand: 'npm run build:storybook' };

    execa.mockRejectedValueOnce(new Error('build failed'));
    await expect(buildStorybook(deps, input)).rejects.toMatchObject({
      name: 'TaskFailure',
      exitCode: exitCodes.NPM_BUILD_STORYBOOK_FAILED,
      userError: true,
    });
  });

  it('passes NODE_ENV=production', async () => {
    const deps = {
      env: { STORYBOOK_BUILD_TIMEOUT: 1000 },
      log: new TestLogger(),
      options: { storybookLogFile: 'build-storybook.log' },
    } as any;
    const input = { ...baseInput, buildCommand: 'npm run build:storybook --script-args' };

    await buildStorybook(deps, input);
    const [cmd, ...args] = parseCommandString(input.buildCommand);
    expect(execa).toHaveBeenCalledWith(
      cmd,
      args,
      expect.objectContaining({
        env: { CI: '1', NODE_ENV: 'production', STORYBOOK_INVOKED_BY: 'chromatic' },
      })
    );
  });

  it('passes CHROMATIC_PROJECT_ID', async () => {
    const deps = {
      env: { STORYBOOK_BUILD_TIMEOUT: 1000 },
      log: new TestLogger(),
      options: {},
    } as any;
    const input = {
      ...baseInput,
      buildCommand: 'npm exec -- build-archive-storybook',
      projectId: 'example-project-id',
    };

    await buildStorybook(deps, input);
    const [cmd, ...args] = parseCommandString(input.buildCommand);
    expect(execa).toHaveBeenCalledWith(
      cmd,
      args,
      expect.objectContaining({
        env: {
          CI: '1',
          NODE_ENV: 'production',
          STORYBOOK_INVOKED_BY: 'chromatic',
          CHROMATIC_PROJECT_ID: 'example-project-id',
        },
      })
    );
  });

  it('allows overriding NODE_ENV with STORYBOOK_NODE_ENV', async () => {
    const deps = {
      env: { STORYBOOK_BUILD_TIMEOUT: 1000, STORYBOOK_NODE_ENV: 'test' },
      log: { debug: vi.fn() },
      options: { storybookLogFile: 'build-storybook.log' },
    } as any;
    const input = { ...baseInput, buildCommand: 'npm run build:storybook --script-args' };

    await buildStorybook(deps, input);
    const [cmd, ...args] = parseCommandString(input.buildCommand);
    expect(execa).toHaveBeenCalledWith(
      cmd,
      args,
      expect.objectContaining({
        env: { CI: '1', NODE_ENV: 'test', STORYBOOK_INVOKED_BY: 'chromatic' },
      })
    );
  });
});

describe('buildStorybook E2E', () => {
  // Error messages that we expect to result in the missing dependency error
  const missingDependencyErrorMessages = [
    { name: 'not found 1', error: 'Command not found: build-archive-storybook' },
    { name: 'not found 2', error: 'Command "build-archive-storybook" not found' },
    { name: 'npm not found', error: 'NPM error code E404\n\nMore error info' },
    {
      name: 'exit code not found',
      error: 'Command failed with exit code 127: some command\n\nsome error line\n\n',
    },
    {
      name: 'single line command failure',
      error:
        'Command failed with exit code 1: npm exec build-archive-storybook --output-dir /tmp/chromatic--4210-0cyodqfYZabe',
    },
  ];

  it.each(missingDependencyErrorMessages)(
    'fails with missing dependency error when error message is $name',
    async ({ error }) => {
      const deps = {
        options: { buildScriptName: '', playwright: true },
        env: { STORYBOOK_BUILD_TIMEOUT: 0 },
        log: { debug: vi.fn(), error: vi.fn() },
      } as any;
      const input = { ...baseInput, buildCommand: 'npm exec build-archive-storybook' };

      execa.mockRejectedValueOnce(new Error(error));
      await expect(buildStorybook(deps, input)).rejects.toMatchObject({
        name: 'TaskFailure',
        exitCode: exitCodes.MISSING_DEPENDENCY,
      });
      expect(deps.log.error).toHaveBeenCalledWith(
        expect.stringContaining('Failed to import `@chromatic-com/playwright`')
      );

      deps.log.error.mockClear();
    }
  );

  it('fails with generic error message when not missing dependency error', async () => {
    const deps = {
      options: { buildScriptName: '', playwright: true },
      env: { STORYBOOK_BUILD_TIMEOUT: 0 },
      log: { debug: vi.fn(), error: vi.fn() },
    } as any;
    const input = { ...baseInput, buildCommand: 'npm exec build-archive-storybook' };

    const errorMessage =
      'Command failed with exit code 1: npm exec build-archive-storybook --output-dir /tmp/chromatic--4210-0cyodqfYZabe\n\nMore error message lines\n\nAnd more';
    execa.mockRejectedValueOnce(new Error(errorMessage));
    await expect(buildStorybook(deps, input)).rejects.toMatchObject({
      name: 'TaskFailure',
      exitCode: exitCodes.E2E_BUILD_FAILED,
    });
    expect(deps.log.error).not.toHaveBeenCalledWith(
      expect.stringContaining('Failed to import `@chromatic-com/playwright`')
    );
    expect(deps.log.error).toHaveBeenCalledWith(
      expect.stringContaining('Failed to run `chromatic --playwright`')
    );
    expect(deps.log.error).toHaveBeenCalledWith(expect.stringContaining(errorMessage));
  });
});

function makeAnalyticsDeps(overrides = {}) {
  return {
    options: {},
    env: { STORYBOOK_BUILD_TIMEOUT: 0 },
    log: new TestLogger(),
    pkg: { version: '1.0.0' },
    analytics: { trackEvent: vi.fn(), shutdown: vi.fn() },
    ...overrides,
  } as any;
}

function makeAnalyticsInput(overrides = {}) {
  return {
    buildCommand: 'npm run build:storybook',
    storybook: { version: '8.0.0' },
    git: { gitUserEmail: 'test@example.com', ciService: 'github-actions' },
    ...overrides,
  } as any;
}

describe('buildStorybook analytics', () => {
  it('tracks storybook_build_failed on build failure', async () => {
    const deps = makeAnalyticsDeps();
    execa.mockRejectedValueOnce(new Error('build failed'));

    await expect(buildStorybook(deps, makeAnalyticsInput())).rejects.toThrow();

    expect(deps.analytics.trackEvent).toHaveBeenCalledWith(
      AnalyticsEvent.CLI_STORYBOOK_BUILD_FAILED,
      expect.objectContaining({
        errorCategory: 'storybook_build_failed',
        buildCommand: 'npm run build:storybook',
        source: 'cli',
        cliVersion: '1.0.0',
        storybookVersion: '8.0.0',
        isCI: expect.any(Boolean),
        ciService: 'github-actions',
        gitUserEmailHash: expect.any(String),
      })
    );
  });

  it('tracks e2e_missing_dependency when E2E dependency is not found', async () => {
    const deps = makeAnalyticsDeps({ options: { playwright: true, buildScriptName: '' } });
    execa.mockRejectedValueOnce(new Error('Command not found: build-archive-storybook'));

    await expect(buildStorybook(deps, makeAnalyticsInput())).rejects.toThrow();

    expect(deps.analytics.trackEvent).toHaveBeenCalledWith(
      AnalyticsEvent.CLI_STORYBOOK_BUILD_FAILED,
      expect.objectContaining({ errorCategory: 'e2e_missing_dependency' })
    );
  });

  it('tracks e2e_build_failed on generic E2E build failure', async () => {
    const deps = makeAnalyticsDeps({ options: { playwright: true, buildScriptName: '' } });
    const error = 'Command failed with exit code 1: build-archive-storybook\n\nMultiple lines';
    execa.mockRejectedValueOnce(new Error(`${error}\n\nOf error`));

    await expect(buildStorybook(deps, makeAnalyticsInput())).rejects.toThrow();

    expect(deps.analytics.trackEvent).toHaveBeenCalledWith(
      AnalyticsEvent.CLI_STORYBOOK_BUILD_FAILED,
      expect.objectContaining({ errorCategory: 'e2e_build_failed' })
    );
  });

  it.each([
    ['the build rejects', () => execa.mockRejectedValueOnce(new Error('aborted'))],
    [
      'the timeout fires before the build stops',
      () => execa.mockReturnValueOnce(new Promise((resolve) => setTimeout(resolve, 100)) as any),
    ],
  ])('tracks aborted when build is cancelled via abort signal and %s', async (_, mockBuild) => {
    const controller = new AbortController();
    const reason = new Error('cancelled by the caller');
    controller.abort(reason);
    const deps = makeAnalyticsDeps({
      options: { experimental_abortSignal: controller.signal, buildScriptName: '' },
    });
    mockBuild();

    await expect(buildStorybook(deps, makeAnalyticsInput())).rejects.toBe(reason);

    expect(deps.analytics.trackEvent).toHaveBeenCalledWith(
      AnalyticsEvent.CLI_STORYBOOK_BUILD_FAILED,
      expect.objectContaining({ errorCategory: 'aborted' })
    );
    expect(deps.log.error).not.toHaveBeenCalledWith(expect.stringContaining('timed out'));
  });

  it('sanitizes the stack trace before sending', async () => {
    const deps = makeAnalyticsDeps();
    const err = new Error('build failed');
    err.stack = 'Error: build failed\n    at x (/Users/user/secret/project/file.js:1:1)';
    execa.mockRejectedValueOnce(err);

    await expect(buildStorybook(deps, makeAnalyticsInput())).rejects.toThrow();

    expect(deps.analytics.trackEvent).toHaveBeenCalledWith(
      AnalyticsEvent.CLI_STORYBOOK_BUILD_FAILED,
      expect.objectContaining({
        stackTrace: 'Error: build failed\n    at x (<path>/file.js:1:1)',
      })
    );
  });

  it('keeps the build output, the run secrets and paths out of the event', async () => {
    const logger = createLogger();
    logger.setSecrets(['run-secret-value']);
    onTestFinished(() => logger.setSecrets([]));
    const { execa: realExeca } = await vi.importActual<typeof import('execa')>('execa');
    const err = await realExeca(
      'node',
      ['-e', 'console.error(process.env.OUTPUT); process.exit(1)', 'run-secret-value'],
      { env: { OUTPUT: 'Error: 401\n    at fetch (/pkg?token=npm_output_secret)' } }
    ).catch((error) => error);
    execa.mockRejectedValueOnce(err);
    const deps = makeAnalyticsDeps();
    const input = makeAnalyticsInput({
      buildCommand: String.raw`npm run build-storybook --token=run-secret-value --output-dir=/home/Alice\ Smith/app`,
    });

    await expect(buildStorybook(deps, input)).rejects.toThrow();

    const [, { stackTrace, buildCommand }] = deps.analytics.trackEvent.mock.calls[0];
    expect(buildCommand).toBe('npm run build-storybook --token=<redacted> --output-dir=<path>/app');
    const [message, ...frames] = stackTrace.split('\n');
    expect(message).toBe('ExecaError: Command failed with exit code 1');
    expect(frames.length).toBeGreaterThan(0);
    for (const frame of frames) expect(frame).toMatch(/^\s+at /);
    expect(stackTrace).not.toContain('npm_output_secret');
    expect(stackTrace).not.toContain('run-secret-value');
  });

  it('keeps the reason for a cancelled build out of the event', async () => {
    const controller = new AbortController();
    const reason = new Error('cancel-marker');
    controller.abort(reason);
    const { execa: realExeca } = await vi.importActual<typeof import('execa')>('execa');
    const err = await realExeca('node', ['-e', 'setTimeout(() => {}, 10_000)'], {
      cancelSignal: controller.signal,
    }).catch((error) => error);
    execa.mockRejectedValueOnce(err);
    const deps = makeAnalyticsDeps({
      options: { experimental_abortSignal: controller.signal, buildScriptName: '' },
    });

    await expect(buildStorybook(deps, makeAnalyticsInput())).rejects.toBe(reason);

    const [, { stackTrace }] = deps.analytics.trackEvent.mock.calls[0];
    const [message, ...frames] = stackTrace.split('\n');
    expect(message).toBe('ExecaError: Command was canceled');
    for (const frame of frames) expect(frame).toMatch(/^\s+at /);
    expect(stackTrace).not.toContain('cancel-marker');
  });

  it('reports to Sentry and still throws the build failure when analytics throws', async () => {
    vi.mocked(Sentry.captureException).mockClear();
    const analyticsError = new Error('analytics exploded');
    const deps = makeAnalyticsDeps({
      analytics: {
        trackEvent: vi.fn(() => {
          throw analyticsError;
        }),
        shutdown: vi.fn(),
      },
    });
    execa.mockRejectedValueOnce(new Error('build failed'));

    const thrown = await buildStorybook(deps, makeAnalyticsInput()).catch((err) => err);

    // assert: outer throw is the build failure, not the analytics failure
    expect(thrown.name).toBe('TaskFailure');
    expect(thrown).not.toBe(analyticsError);
    expect(Sentry.captureException).toHaveBeenCalledWith(analyticsError);
  });
});
