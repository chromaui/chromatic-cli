// Registers the mocks before `.` loads the modules they replace, so it stays the first import.
import './__fixtures__/runMocks';

import { expect, it, onTestFinished, vi } from 'vitest';

import { runAll } from '.';
import { fetch, getContext } from './__fixtures__/runHarness';
import { Context } from './types';

it('leaves options.originalArgv out of the error passed to experimental_onTaskError', async () => {
  const ctx = getContext([]);
  const onTaskError = vi.fn();
  ctx.extraOptions = {
    originalArgv: ['--project-token', 'chpt_secret_argv_token'],
    projectId: 'kept-project-id',
    experimental_onTaskError: onTaskError,
  };

  ctx.env.CHROMATIC_PROJECT_TOKEN = '';
  await runAll(ctx);

  expect(onTaskError).toHaveBeenCalledTimes(1);
  const [[, { formattedError }]] = onTaskError.mock.calls;
  expect(formattedError).toContain('kept-project-id');
  expect(formattedError).not.toContain('originalArgv');
  expect(formattedError).not.toContain('chpt_secret_argv_token');
});

// Note this tests options errors, but not fatal task or runtime errors.
it('passes options error to experimental_onTaskError', async () => {
  const ctx = getContext([]);
  ctx.extraOptions = {
    experimental_onTaskError: vi.fn(),
  };

  ctx.env.CHROMATIC_PROJECT_TOKEN = '';
  await runAll(ctx);

  expect(ctx.extraOptions.experimental_onTaskError).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      formattedError: expect.stringContaining('Missing project token'), // Long formatted error fatalError https://github.com/chromaui/chromatic-cli/blob/217e77671179748eb4ddb8becde78444db93d067/node-src/ui/messages/errors/fatalError.ts#L11
      originalError: expect.any(Error),
    })
  );
});

it('leaves options.env out of the error passed to experimental_onTaskError', async () => {
  const ctx = getContext([]);
  const onTaskError = vi.fn();
  ctx.extraOptions = {
    env: {
      CHROMATIC_PROJECT_TOKEN: 'chpt_secret_env_token',
      HTTPS_PROXY: 'http://user:secret-proxy-pw@proxy.example',
      SOME_OTHER_SECRET: 'secret-under-any-key',
    } as unknown as Context['env'],
    projectId: 'kept-project-id',
    experimental_onTaskError: onTaskError,
  };

  ctx.env.CHROMATIC_PROJECT_TOKEN = '';
  await runAll(ctx);

  const [[, { formattedError }]] = onTaskError.mock.calls;
  expect(formattedError).toContain('kept-project-id');
  expect(formattedError).not.toContain('chpt_secret_env_token');
  expect(formattedError).not.toContain('secret-proxy-pw');
  expect(formattedError).not.toContain('secret-under-any-key');
});

it('reports each distinct GraphQL error when the index returns several', async () => {
  const graphqlError = {
    path: ['announceBuild'],
    locations: [{ line: 2, column: 3 }],
    extensions: { code: 'INTERNAL_SERVER_ERROR' },
  };
  const errors = [
    { ...graphqlError, message: 'First problem' },
    { ...graphqlError, message: 'First problem' },
    // Validation errors have no path or locations
    { message: 'Other problem', extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } },
  ];
  const defaultFetch = fetch.getMockImplementation();
  if (!defaultFetch) throw new Error('node-fetch is not mocked');
  fetch.mockImplementation(async (url, init) => {
    if (!String(init?.body).includes('AnnounceBuildMutation')) return defaultFetch(url, init);
    return { ok: true, json: async () => ({ errors }) } as any;
  });
  onTestFinished(() => {
    fetch.mockImplementation(defaultFetch);
  });

  const ctx = getContext(['--project-token=asdf1234']);
  await runAll(ctx);

  expect(ctx.exitCode).toBe(202); // GRAPHQL_ERROR
  const [message] = ctx.testLogger.errors;
  expect(message).toContain('Failed to initialize build');
  expect(message.match(/INTERNAL_SERVER_ERROR: First problem/g)).toHaveLength(1);
  expect(message).toContain('GRAPHQL_VALIDATION_FAILED: Other problem');
});

const forbidden = { ok: false, status: 403, statusText: 'Forbidden', text: async () => '' };
// What the index returns when it can't load the project during an outage
const noApp = { ok: true, json: async () => ({ data: { app: null } }) };

/**
 * Fail one index request, then run the CLI to completion past the HTTP client's retry backoff.
 *
 * @param query The GraphQL operation to fail.
 * @param response The response to return for it, or undefined to throw an unclassified error.
 */
async function runWithFailingRequest(
  query: string,
  response?: typeof forbidden | { ok: boolean; json: () => Promise<unknown> },
  flags: string[] = []
) {
  const defaultFetch = fetch.getMockImplementation();
  if (!defaultFetch) throw new Error('node-fetch is not mocked');
  fetch.mockImplementation(async (url, init) => {
    if (!String(init?.body).includes(query)) return defaultFetch(url, init);
    if (!response) throw new Error('Something unexpected');
    return response as any;
  });
  onTestFinished(() => {
    fetch.mockImplementation(defaultFetch);
  });

  const ctx = getContext(['--project-token=asdf1234', '--junit-report', ...flags]);
  const run = { settled: false };
  const running = runAll(ctx).finally(() => (run.settled = true));
  while (!run.settled) await vi.advanceTimersByTimeAsync(1000);
  await running;
  return ctx;
}

it.each([
  {
    failure: 'an HTTP error status',
    response: forbidden,
    exitCode: 201,
    exitCodeKey: 'FETCH_ERROR',
  },
  {
    failure: 'an unclassified error',
    response: undefined,
    exitCode: 255,
    exitCodeKey: 'UNKNOWN_ERROR',
  },
])(
  'exits $exitCode and prints it in the debug block when the index fails with $failure',
  async ({ response, exitCode, exitCodeKey }) => {
    const ctx = await runWithFailingRequest('AnnounceBuildMutation', response);

    expect(ctx.exitCode).toBe(exitCode);
    const debugBlock = ctx.testLogger.errors.find((message) => message.includes('"exitCode"'));
    expect(debugBlock).toContain(`"exitCode": ${exitCode}`);
    expect(debugBlock).toContain(`"exitCodeKey": "${exitCodeKey}"`);
  }
);

it.each([
  { status: 403, statusText: 'Forbidden', proxyHint: true },
  { status: 404, statusText: 'Not Found', proxyHint: false },
])(
  "doesn't blame the connection when the index fails with $status",
  async ({ status, statusText, proxyHint }) => {
    const ctx = await runWithFailingRequest('AnnounceBuildMutation', {
      ...forbidden,
      status,
      statusText,
    });

    const message = ctx.testLogger.errors[0];
    expect(message).toContain('failed with the HTTP status below.');
    expect(message.includes('proxy or firewall')).toBe(proxyHint);
    expect(message).toContain(`Status: ${status} ${statusText}`);
    expect(message).not.toContain('Could not connect');
  }
);

it('keeps the connection and outage wording when the index fails with a 5xx', async () => {
  const ctx = await runWithFailingRequest('AnnounceBuildMutation', {
    ...forbidden,
    status: 502,
    statusText: 'Bad Gateway',
  });

  const message = ctx.testLogger.errors[0];
  expect(message).toContain(
    'Could not connect to the Chromatic API. Check your internet connection or try again later.'
  );
  expect(message).toContain('https://status.chromatic.com');
  expect(message).toContain('Status: 502 Bad Gateway');
  expect(message).not.toContain('failed with the HTTP status');
});

it.each([
  { body: 'no data', data: null },
  { body: 'empty data', data: {} },
  { body: 'no app', data: { app: null } },
])(
  'exits 201 and says Chromatic may be having trouble when the index returns $body',
  async ({ data }) => {
    const ctx = await runWithFailingRequest('LastBuildQuery', {
      ...noApp,
      json: async () => ({ data }),
    });

    expect(ctx.exitCode).toBe(201); // FETCH_ERROR
    expect(ctx.testLogger.errors[0]).toContain('Chromatic may be having trouble');
  }
);

it('exits 201 when the index returns no app for a passed build report', async () => {
  const ctx = await runWithFailingRequest('ReportQuery', noApp, ['--exit-zero-on-changes']);

  expect(ctx.exitCode).toBe(201); // FETCH_ERROR
  expect(ctx.testLogger.errors[0]).toContain('Failed to generate build report');
});

it('keeps the build result when a later index request fails with an HTTP error status', async () => {
  const ctx = await runWithFailingRequest('ReportQuery', forbidden);

  expect(ctx.exitCode).toBe(1); // BUILD_HAS_CHANGES
});
