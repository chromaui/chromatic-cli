import { TaskFailure } from '@cli/setExitCode';
import { describe, expect, it, vi } from 'vitest';

import TestLogger from '../lib/testLogger';
import { initialize } from '../tasks/initialize';
import { renderInitialize } from './initialize';

vi.mock('../tasks/initialize', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../tasks/initialize')>()),
  extractInitializeInput: vi.fn(() => ({})),
  initialize: vi.fn(),
}));

const failWith = async (error: Error) => {
  vi.mocked(initialize).mockRejectedValue(error);
  const ctx = { env: {}, log: new TestLogger(), options: {} } as any;
  await expect(renderInitialize(ctx)).rejects.toBe(error);
  return vi.mocked(ctx.log.info).mock.calls.map(([line]) => line);
};

describe('renderInitialize', () => {
  it('leaves a user error out of the failed step, since the task logs it', async () => {
    const lines = await failWith(
      new TaskFailure('Remove the flag', { exitCode: 255, userError: true })
    );

    expect(lines.slice(-1)).toEqual(['Initializing build failed']);
    expect(lines.join('\n')).not.toContain('Remove the flag');
  });

  it('shows any other error in the failed step', async () => {
    const lines = await failWith(new Error('Unsupported version'));

    expect(lines.slice(-2)).toEqual(['Initializing build failed', '    → Unsupported version']);
  });
});
