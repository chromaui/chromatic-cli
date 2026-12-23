/**
 * Pins how the GitHub Action ends: a build's exit code passes through, the inner catch around
 * `run()` exits 1 without reporting, and the outer catch reports a crash and exits 1. The Action
 * runs with the real `@actions/core`, whose `setFailed` sets the exit code to 1.
 */
import './environment';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as Entries from './entries';
import type * as Run from './run';

vi.mock('@sentry/node', (importOriginal) =>
  import('./sentry').then((pin) => pin.recordingSentry(importOriginal))
);
const github = vi.hoisted(() => ({ context: {} as Record<string, any> }));
vi.mock('@actions/github', () => github);
vi.mock('node-fetch', (importOriginal) =>
  import('./run').then((pin) => pin.fakeIndex(importOriginal))
);
vi.mock('../../lib/checkForUpdates', () => ({ default: vi.fn() }));
vi.mock('../../lib/installedPackages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/installedPackages')>()),
  allowPnpRuntime: vi.fn(),
}));

const PUSH = {
  eventName: 'push',
  payload: { ref: 'refs/heads/main', after: 'abc', repository: { full_name: 'my-org/my-app' } },
};
const TOKEN = { projectToken: 'chpt_pin' };

let harness: typeof Run & typeof Entries;

// The Action runs when it loads, so each row loads it, and this harness, afresh. A mocked module
// survives `vi.resetModules()`, so each row mocks the steps again: otherwise `runTask` would come
// from the first row's modules, and a step's `TaskFailure` would fail its `instanceof` check.
beforeEach(async () => {
  vi.resetModules();
  vi.doMock('../../renderer/steps', (importOriginal) =>
    import('./run').then((pin) => pin.rowSteps(importOriginal))
  );
  harness = { ...(await import('./run')), ...(await import('./entries')) };
});

describe('action-src/main.ts', () => {
  it('a failed build passes its exit code through and fails the job', async () => {
    const step = harness.throwing(() => new Error('Something broke'));
    const outcome = await harness.runAction(github.context, PUSH, TOKEN, { steps: [step] });
    expect(outcome).toEqual({
      thrown: 'Error: Something broke',
      exitCode: 255,
      sentry: ['Error'],
      print: 'box',
      errors: ['non-zero exit code'],
    });
  });

  it("a push in a repository with one commit (Found only one commit) exits 255 and doesn't report", async () => {
    const outcome = await harness.runAction(github.context, PUSH, TOKEN, {
      steps: ['gitInfo'],
      repository: true,
    });
    expect(outcome).toEqual({
      thrown: expect.stringMatching(/^TaskFailure: .*only one commit/i),
      exitCode: 255,
      sentry: [],
      print: 'task',
      errors: ['non-zero exit code'],
    });
  });

  it("the inner catch: run() rejects, so the Action exits 1 and doesn't report", async () => {
    const outcome = await harness.runAction(github.context, PUSH, TOKEN, {
      steps: [],
      packageJson: '{ not json',
    });
    expect(outcome).toEqual({
      exitCode: 1,
      sentry: [],
      print: 'nothing',
      errors: [
        expect.stringContaining('JSON'),
        expect.stringContaining('TaskFailure'),
        expect.stringContaining('JSON'),
      ],
    });
  });

  it('the outer catch: a crash reading the event exits 1 and is reported', async () => {
    const outcome = await harness.runAction(github.context, { eventName: 'pull_request' }, TOKEN, {
      steps: [],
    });
    expect(outcome).toEqual({
      exitCode: 1,
      sentry: ['TypeError'],
      print: 'nothing',
      errors: [expect.stringContaining('TypeError'), expect.stringContaining("reading 'sha'")],
    });
  });

  it('an unsupported event exits 1 without reporting', async () => {
    const outcome = await harness.runAction(github.context, { eventName: 'fork' }, TOKEN, {
      steps: [],
    });
    expect(outcome).toEqual({
      exitCode: 1,
      sentry: [],
      print: 'nothing',
      errors: ['fork event is not supported in this action'],
    });
  });
});
