/**
 * Pins how `share()` from `chromatic/node`, which the Visual Tests addon calls, fails: it rejects,
 * or calls `onError` and resolves when the caller passes one. It sets no exit code, prints a failed
 * task's own title and message without the debug box, and nothing on its path loads Sentry.
 */
import './environment';

import { describe, expect, it, vi } from 'vitest';

import type { ShareOptions } from '../../share';
import { type BuildRow, inProject, throwing } from './run';
import { sentryStarted } from './sentry';

vi.mock('@sentry/node', (importOriginal) =>
  import('./sentry').then((pin) => pin.recordingSentry(importOriginal))
);
vi.mock('node-fetch', (importOriginal) =>
  import('./run').then((pin) => pin.fakeIndex(importOriginal))
);
vi.mock('../../renderer/steps', (importOriginal) =>
  import('./run').then((pin) => pin.rowSteps(importOriginal))
);

const describeError = (error: any) => error && `${error.name}: ${error.message}`;

/**
 * Shares the project for the row, with and without `onError`.
 *
 * @param row The failure path.
 *
 * @returns What `share()` rejected with, what it passed `onError`, and for both calls the exit code,
 * what printed and what reached Sentry.
 */
async function share(row: BuildRow) {
  const { share: shareStorybook } = await import('../../share');
  const options: ShareOptions = { userToken: 'user-token' };
  const onError = vi.fn();
  const calls = [
    () => shareStorybook(options).then(() => undefined, describeError),
    () => shareStorybook({ ...options, onError }),
  ];
  const ended: Awaited<ReturnType<typeof inProject<unknown>>>[] = [];
  const exitCodes: unknown[] = [];
  for (const call of calls) {
    process.exitCode = undefined;
    ended.push(await inProject(row, call));
    exitCodes.push(process.exitCode);
  }
  const [{ result: rejected }, { result: resolved }] = ended;
  return {
    rejected,
    onError: onError.mock.calls.map(([error]) => describeError(error)),
    resolved,
    exitCodes,
    print: ended.map(({ print }) => print),
    sentry: ended.flatMap(({ sentry }) => sentry),
    sentryStarted: sentryStarted(),
  };
}

const RESERVED = {
  data: {
    uploadStorybookShare: {
      shareId: 'share-id',
      shareUrl: 'https://share.example.com/share-id',
      info: { targets: [] },
    },
  },
};

describe('share()', () => {
  it("without a package.json, rejects or calls onError with the user's failure", async () => {
    const outcome = await share({ steps: [], packageJson: false });
    expect(outcome).toEqual({
      rejected: 'TaskFailure: No package.json found',
      onError: ['TaskFailure: No package.json found'],
      resolved: { shareUrl: '' },
      exitCodes: [undefined, undefined],
      print: ['nothing', 'nothing'],
      sentry: [],
      sentryStarted: false,
    });
  });

  it('a GraphQL error reserving the share rejects with it, a plain object', async () => {
    const outcome = await share({
      steps: [],
      index: { UploadShareMutation: { errors: [{ message: 'Not allowed' }] } },
    });
    expect(outcome).toEqual({
      rejected: 'GraphQLError: Not allowed',
      onError: ['GraphQLError: Not allowed'],
      resolved: { shareUrl: '' },
      exitCodes: [undefined, undefined],
      print: ['nothing', 'nothing'],
      sentry: [],
      sentryStarted: false,
    });
  });

  it('a failed step confirms the share as failed, then rejects with the error', async () => {
    const statuses: string[] = [];
    const outcome = await share({
      steps: [throwing(() => new Error('Something broke'))],
      index: {
        UploadShareMutation: RESERVED,
        ConfirmShare: ({ status }) => {
          statuses.push(status);
          return { data: { confirmStorybookShare: { daysToExpire: 7 } } };
        },
      },
    });
    expect(outcome).toEqual({
      rejected: 'Error: Something broke',
      onError: ['Error: Something broke'],
      resolved: { shareUrl: 'https://share.example.com/share-id' },
      exitCodes: [undefined, undefined],
      print: ['task', 'task'],
      sentry: [],
      sentryStarted: false,
    });
    expect(statuses).toEqual(['error', 'error']);
  });
});
