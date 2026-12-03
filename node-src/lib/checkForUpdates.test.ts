import * as Sentry from '@sentry/node';
import { describe, expect, it, vi } from 'vitest';

import checkForUpdates from './checkForUpdates';
import spawn from './spawn';
import TestLogger from './testLogger';

vi.mock('@sentry/node', () => ({
  captureException: vi.fn(),
}));

vi.mock('./spawn', () => ({
  default: vi.fn(),
}));

const mockedSpawn = vi.mocked(spawn);
const http = { fetch: vi.fn() };

const getContext = (skipUpdateCheck = false, version = '13.0.0') => {
  return {
    options: { skipUpdateCheck },
    log: new TestLogger(),
    http,
    pkg: { name: 'chromatic', version },
  };
};

describe('checkForUpdates', () => {
  it('skips update check when "skipUpdateCheck" option is true', async () => {
    const ctx = getContext(true);
    await checkForUpdates(ctx as any);
    expect(ctx.log.info).toHaveBeenCalledWith(expect.stringContaining('Skipping update check'));
    expect(ctx.http.fetch).not.toHaveBeenCalled();
  });

  it('skips update check with a warning when the version is invalid', async () => {
    const ctx = getContext(false, 'invalid-version');
    await checkForUpdates(ctx as any);
    expect(ctx.log.warn).toHaveBeenCalledWith(
      expect.stringContaining('Invalid semver version in package.json')
    );
    expect(ctx.http.fetch).not.toHaveBeenCalled();
  });

  describe('registry url', () => {
    it('defaults to the npm registry on error', async () => {
      const ctx = getContext();
      mockedSpawn.mockRejectedValue(new Error('spawn error'));
      await checkForUpdates(ctx as any);
      expect(spawn).toHaveBeenCalledWith(['config', 'get', 'registry']);
      expect(ctx.http.fetch).toHaveBeenCalledWith(
        'https://registry.npmjs.org/chromatic',
        expect.anything()
      );
    });

    it('uses custom registries', async () => {
      const ctx = getContext();
      mockedSpawn.mockResolvedValue('https://custom-registry.example.com/');
      await checkForUpdates(ctx as any);
      expect(spawn).toHaveBeenCalledWith(['config', 'get', 'registry']);
      expect(ctx.log.info).toHaveBeenCalledWith(
        expect.stringContaining('https://custom-registry.example.com/')
      );
      expect(ctx.http.fetch).toHaveBeenCalledWith(
        'https://custom-registry.example.com/chromatic',
        expect.anything()
      );
    });

    it('falls back to the npm registry on Yarn 2 and later, which have no registry setting', async () => {
      const ctx = getContext();
      mockedSpawn.mockImplementation(async (args) => {
        if (args.at(-1) === 'registry') throw new Error('Usage Error: no setting named "registry"');
        return 'https://registry.example.com/api/npm';
      });
      await checkForUpdates(ctx as any);
      // npmRegistryServer often needs credentials the lookup doesn't send, so it isn't asked for.
      expect(spawn).toHaveBeenCalledTimes(1);
      expect(ctx.http.fetch).toHaveBeenCalledWith(
        'https://registry.npmjs.org/chromatic',
        expect.anything()
      );
      mockedSpawn.mockReset();
    });
  });

  describe('registry fetch errors', () => {
    const rejectFetch = (error: Error) => http.fetch.mockRejectedValue(error);
    const rejectBody = (error: Error) =>
      http.fetch.mockResolvedValue({ json: () => Promise.reject(error) });

    it.each([
      ['a reset connection', rejectFetch, new Error('read ECONNRESET')],
      ['an untrusted certificate', rejectFetch, new Error('self-signed certificate in chain')],
      ['an HTTP error status', rejectFetch, new Error('HTTPClient failed to fetch, got 401')],
      ['an aborted response body', rejectBody, new Error('Invalid response body: Premature close')],
    ])('warns without reporting to Sentry on %s', async (_, fail, error) => {
      const ctx = getContext();
      mockedSpawn.mockResolvedValue('https://registry.npmjs.org/');
      fail(error);
      await checkForUpdates(ctx as any);
      expect(ctx.log.warn).toHaveBeenCalledWith(
        expect.stringContaining('Could not retrieve package info from registry')
      );
      expect(ctx.log.warn).toHaveBeenCalledWith(error);
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('warns without reporting to Sentry on an invalid registry URL', async () => {
      const ctx = getContext();
      mockedSpawn.mockResolvedValue('invalid-url');
      await checkForUpdates(ctx as any);
      expect(ctx.http.fetch).not.toHaveBeenCalled();
      expect(ctx.log.warn).toHaveBeenCalledWith(
        expect.stringContaining('Could not retrieve package info from registry')
      );
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('gives up after 5 seconds, even while reading the reply, and aborts the request without reporting to Sentry', async () => {
      vi.useFakeTimers();
      try {
        const ctx = getContext();
        mockedSpawn.mockResolvedValue('https://registry.npmjs.org/');
        // The registry sends headers, then never finishes the body.
        http.fetch.mockResolvedValue({ json: () => new Promise(() => {}) });
        const promise = checkForUpdates(ctx as any);
        await vi.advanceTimersByTimeAsync(5000);
        await expect(promise).resolves.toBeUndefined();
        expect(ctx.log.warn).toHaveBeenCalledWith(
          expect.objectContaining({ message: expect.stringContaining('Timed out after 5000ms') })
        );
        expect(Sentry.captureException).not.toHaveBeenCalled();
        // An unaborted request to a registry that stops answering keeps the process alive for minutes.
        expect(http.fetch.mock.lastCall?.[1].signal.aborted).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
