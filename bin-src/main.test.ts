import { afterEach, describe, expect, it, vi } from 'vitest';

const captureException = vi.hoisted(() => vi.fn());
vi.mock('@sentry/node', () => ({ captureException, flush: vi.fn() }));
vi.mock('../node-src/errorMonitoring', () => ({}));

import { main } from './main';

afterEach(() => {
  process.exitCode = undefined;
  vi.restoreAllMocks();
});

describe('main', () => {
  // Arguments the build refuses are the user's to fix: exit 254, and nothing reaches Sentry.
  it.each([[['--no-such-flag']], [['--log-level=nope']], [['--skip', '--skip']]])(
    'exits 254 for %j without reporting it',
    async (argv) => {
      vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      await main(argv);
      expect(process.exitCode).toBe(254);
      expect(error.mock.calls.flat().join('\n')).toMatch(/^Error: /);
      expect(captureException).not.toHaveBeenCalled();
    }
  );
});
