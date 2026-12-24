/**
 * Pins what runBuild does with each kind of error a step throws: its exit code, the Sentry event
 * that leaves the real `beforeSend`, whether the debug box prints, and whether
 * `experimental_onTaskError` fires. The rows run through `run()`, so a reshape of runBuild's catch,
 * runTask's catch or `errorMonitoring.ts` changes only this file's imports.
 */
import './environment';
import '../../errorMonitoring';

import { FetchError } from 'node-fetch';
import { describe, expect, it, vi } from 'vitest';

import { type Outcome, runBuild, throwing } from './run';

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
// Retry as often as the CLI does, without waiting between attempts.
vi.mock('async-retry', async (importOriginal) => {
  const { default: retry } = await importOriginal<{ default: typeof import('async-retry') }>();
  return {
    default: (run: Parameters<typeof retry>[0], options?: import('async-retry').Options) =>
      retry(run, { ...options, minTimeout: 0, randomize: false }),
  };
});

const response = (status: number) =>
  ({ url: 'https://index.chromatic.com/graphql', status, statusText: 'Error' }) as any;

const { HTTPClientError } = await import('../../io/httpClient');

const unknownError: Omit<Outcome, 'thrown'> = {
  exitCode: 255,
  sentry: ['Error'],
  print: 'box',
  onTaskError: true,
};

describe("runBuild's ladder for errors the CLI didn't create, in today's order", () => {
  it.each<[string, () => unknown, Partial<Outcome>]>([
    [
      // CAP-5997: #1785 moved this branch first, so every HTTP status from any request exits 201.
      'CAP-5997: any HTTP status exits 201, also a 4xx',
      () => new HTTPClientError(response(404)),
      // HTTPClientError keeps the name Error, so Sentry titles it Error.
      { exitCode: 201, sentry: ['Error'] },
    ],
    [
      'a 5xx exits 201',
      () => new HTTPClientError(response(503)),
      { exitCode: 201, sentry: ['Error'] },
    ],
    [
      'any error with code ECONNREFUSED exits 201',
      () =>
        Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:443'), { code: 'ECONNREFUSED' }),
      { exitCode: 201, sentry: ['Error'] },
    ],
    [
      'an error named GraphQLError exits 202',
      () => Object.assign(new Error('Something broke'), { name: 'GraphQLError' }),
      { exitCode: 202, sentry: ['GraphQLError'] },
    ],
    [
      'a GraphQLError saying the build has no stories exits 202, because GraphQLError matches first',
      () =>
        Object.assign(new Error('Cannot run a build with no stories.'), { name: 'GraphQLError' }),
      { exitCode: 202, sentry: ['GraphQLError'] },
    ],
    [
      'any other error saying the build has no stories exits 4',
      () => new Error('Cannot run a build with no stories.'),
      { exitCode: 4, sentry: ['Error'] },
    ],
    ['any other error exits 255', () => new Error('Something broke'), {}],
    [
      'a thrown string exits 255',
      () => 'Something broke',
      { sentry: ['Error'], thrown: 'Something broke' },
    ],
  ])('%s', async (_, fail, expected) => {
    const outcome = await runBuild({ steps: [throwing(fail)] });
    expect(outcome).toEqual({ ...unknownError, thrown: expect.any(String), ...expected });
  });
});

describe('errors from the index, through the real GraphQL client', () => {
  it.each<[string, Record<string, any>, Outcome]>([
    [
      'a GraphQL error the step rethrows is a plain object, exits 202 and is reported',
      { errors: [{ message: 'Something broke' }] },
      {
        thrown: 'GraphQLError: Something broke',
        exitCode: 202,
        // Sentry can't read a plain object's name, so it titles it Error.
        sentry: ['Error'],
        print: 'box',
        onTaskError: true,
      },
    ],
    [
      'a refused connection exits 201 and stays out of Sentry (markEnvironmentFault in graphqlClient)',
      {
        throws: new FetchError('connect ECONNREFUSED', 'system', {
          code: 'ECONNREFUSED',
        }),
      },
      {
        thrown: 'FetchError: connect ECONNREFUSED',
        exitCode: 201,
        sentry: [],
        print: 'box',
        onTaskError: true,
      },
    ],
    [
      'an answer with no data is IndexUnavailableError, exits 201 and stays out of Sentry',
      { data: {} },
      {
        thrown: expect.stringMatching(/^IndexUnavailableError: /),
        exitCode: 201,
        sentry: [],
        print: 'box',
        onTaskError: true,
      },
    ],
  ])('%s', async (_, answer, expected) => {
    const outcome = await runBuild({
      steps: ['auth'],
      index: { CreateAppTokenMutation: answer as any },
    });
    expect(outcome).toEqual(expected);
  });
});

describe('aborts, signals and errors marked as not ours', () => {
  it('an abort before a step exits 6, is reported, and prints no box', async () => {
    const outcome = await runBuild({
      steps: [throwing(() => new Error('unreached'))],
      options: { experimental_abortSignal: AbortSignal.abort() },
    });
    expect(outcome).toEqual({
      thrown: 'AbortError: This operation was aborted',
      exitCode: 6,
      sentry: ['AbortError'],
      print: 'nothing',
      onTaskError: true,
    });
  });

  it('an HTTP status during an abort exits 6, not 201', async () => {
    const controller = new AbortController();
    const step = throwing(() => {
      controller.abort();
      return new HTTPClientError(response(500));
    });
    const outcome = await runBuild({
      steps: [step],
      options: { experimental_abortSignal: controller.signal },
    });
    expect(outcome).toMatchObject({ exitCode: 6, sentry: ['Error'], print: 'task' });
  });

  it('a command stopped by SIGTERM or SIGINT stays out of Sentry, also as a cause', async () => {
    const { execa } = await import('execa');
    for (const signal of ['SIGTERM', 'SIGINT'] as const) {
      const subprocess = execa('git', ['hash-object', '--stdin']);
      subprocess.kill(signal);
      const stopped = await subprocess.catch((error: unknown) => error);
      for (const fail of [() => stopped, () => new Error('Wrapped', { cause: stopped })]) {
        const outcome = await runBuild({ steps: [throwing(fail)] });
        expect(outcome).toMatchObject({ exitCode: 255, sentry: [], print: 'box' });
      }
    }
  });

  it('EPIPE on stdout stays out of Sentry (markEnvironmentFault in errorMonitoring)', async () => {
    const epipe = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
    const step = throwing(() => {
      try {
        process.stdout.emit('error', epipe);
      } catch {
        // No listener, so emit throws it back.
      }
      return epipe;
    });
    const outcome = await runBuild({ steps: [step] });
    expect(outcome).toEqual({ ...unknownError, thrown: 'Error: write EPIPE', sentry: [] });
  });
});

describe('a cause chain that loops', () => {
  it('is reported as it is; before shouldReport, beforeSend overflowed and Sentry got a RangeError', async () => {
    const step = throwing(() => {
      const looping = new Error('Loops');
      looping.cause = new Error('Inner', { cause: looping });
      return looping;
    });
    const outcome = await runBuild({ steps: [step] });
    expect(outcome).toEqual({ ...unknownError, thrown: 'Error: Loops' });
  });
});

describe("runAll's Promise.all(...).catch", () => {
  it('an experimental_onTaskError that throws reaches it, and run() then rejects', async () => {
    const callbackError = new Error('The callback broke');
    const onTaskError = vi.fn(() => {
      throw callbackError;
    });
    const rejected = await runBuild({
      steps: [throwing(() => new Error('Something broke'))],
      options: { experimental_onTaskError: onTaskError },
    }).catch((error: unknown) => error);
    // The catch reports the callback's error, then calls the callback again, which throws again.
    expect(rejected).toBe(callbackError);
    expect(onTaskError).toHaveBeenCalledTimes(2);
    const { sentEvents } = await import('./sentry');
    expect(await sentEvents()).toEqual(['Error', 'Error']);
  });
});
