import { execa, ExecaError } from 'execa';
import { describe, expect, it } from 'vitest';

import { shouldReport } from './decide';
import { environmentFailure, userFailure } from './failures';

// Waits on stdin until killed, like a long listing interrupted by a CI job being cancelled.
const stop = async (signal: NodeJS.Signals) => {
  const subprocess = execa('git', ['hash-object', '--stdin']);
  subprocess.kill(signal);
  return subprocess.catch((error: unknown) => error);
};

// Stands in for a shell that reports a killed command by its exit code.
const exited = (command: string, exitCode: number) =>
  Object.assign(new ExecaError(), { command, exitCode });

// The failure pin holds a command killed by SIGTERM or SIGINT, also as a cause. These are the
// cases around it.
describe('shouldReport', () => {
  it('drops a command a shell reports as stopped from outside, at any depth of causes', async () => {
    const terminated = await stop('SIGTERM');
    for (const thrown of [
      exited('git ls-files', 143),
      exited('yarn build-storybook', 130),
      // Such as TurboSnap's GitCommandError around a failed `git diff`, wrapped once more.
      new Error('TurboSnap failed', {
        cause: new Error('Git command failed: git diff', { cause: terminated }),
      }),
    ]) {
      expect(shouldReport(thrown)).toBe(false);
    }
  });

  it('reports a command execa itself stopped, or one killed by any other signal', async () => {
    // execa sends SIGTERM for its own timeout, cancel signal and buffer limit too.
    const timedOut = await execa('git', ['hash-object', '--stdin'], { timeout: 1 }).catch(
      (error: unknown) => error
    );
    const controller = new AbortController();
    const canceling = execa('git', ['hash-object', '--stdin'], { cancelSignal: controller.signal });
    controller.abort();
    const canceled = await canceling.catch((error: unknown) => error);
    // Keeps writing until execa kills it for outgrowing the buffer.
    const overflowed = await execa(
      process.execPath,
      ['--eval', 'setInterval(() => process.stdout.write("output"), 1)'],
      { maxBuffer: 5 }
    ).catch((error: unknown) => error);
    expect([timedOut, canceled, overflowed]).toEqual(
      Array.from({ length: 3 }, () => expect.objectContaining({ signal: 'SIGTERM' }))
    );

    for (const thrown of [
      timedOut,
      canceled,
      overflowed,
      await stop('SIGKILL'),
      exited('git ls-files', 137),
    ]) {
      expect(shouldReport(thrown)).toBe(true);
    }
  });

  it('judges only the first command in a chain, as the rule always has', async () => {
    // Such as a command that failed reading an input stream that a stopped command fed.
    const failed = Object.assign(exited('git hash-object --stdin', 1), {
      cause: await stop('SIGTERM'),
    });
    expect(shouldReport(failed)).toBe(true);
    expect(shouldReport(new Error('Wrapped', { cause: failed }))).toBe(true);
  });

  it("drops the environment's failure found only in a cause", () => {
    const outage = environmentFailure('FETCH_ERROR', 'Chromatic may be having trouble');
    expect(shouldReport(new Error('Lookup failed', { cause: outage }))).toBe(false);
  });

  it("reports a user's failure found only in a cause, as before the rule moved here", () => {
    const wrapped = new Error('Wrapped', {
      cause: userFailure('GIT_NOT_CLEAN', 'Uncommitted changes'),
    });
    expect(shouldReport(wrapped)).toBe(true);
  });
});
