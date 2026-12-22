import net from 'node:net';

import * as Sentry from '@sentry/node';
import stripAnsi from 'strip-ansi';
import { describe, expect, it, vi } from 'vitest';

import HTTPClient from '../io/httpClient';
import checkForUpdates from './checkForUpdates';
import { runCommand } from './shell/shell';
import TestLogger from './testLogger';

vi.mock('@sentry/node', () => ({
  captureException: vi.fn(),
}));

// Builds the command for whichever package manager `agent` names, as detection would.
let agent = 'npm';
vi.mock('./getPackageManager', () => ({
  getPackageManagerCommand: async (runner: any, args: string[]) => {
    const command = runner(agent, args);
    return [command.command, ...command.args].join(' ');
  },
}));

vi.mock('./shell/shell', () => ({
  runCommand: vi.fn(),
}));

const mockedRunCommand = vi.mocked(runCommand);
const resolveRegistry = (registry: string) =>
  mockedRunCommand.mockResolvedValue({ stdout: `${registry}\n` } as any);
// No proxy in the environment, so the lookup makes no proxy agent.
const http = { env: {}, fetch: vi.fn() };

const getContext = (skipUpdateCheck = false, version = '13.0.0', inAction = false) => {
  return {
    options: { skipUpdateCheck, inAction },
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

  it.each([
    [
      'outside the Action, with the upgrade command',
      false,
      [
        '⚠ Using outdated package',
        'You are using an outdated version of the Chromatic CLI (v13.2.1).',
        'A new major version is available (v14.1.0).',
        'Run npx chromatic@latest doctor --fix to upgrade.',
      ],
    ],
    [
      'in the Action, telling users to update the Action',
      true,
      [
        '⚠ Using outdated GitHub Action',
        'You are using an outdated version of the Chromatic GitHub Action (v13.2.1).',
        'A new major version is available (v14.1.0).',
        'Update chromaui/action to v14 in your workflow to upgrade.',
      ],
    ],
  ])('warns about a new major %s', async (_, inAction, lines) => {
    const ctx = getContext(false, '13.2.1', inAction);
    resolveRegistry('https://registry.npmjs.org/');
    http.fetch.mockResolvedValue({ json: async () => ({ 'dist-tags': { latest: '14.1.0' } }) });
    await checkForUpdates(ctx as any);
    const [message] = vi.mocked(ctx.log.warn).mock.calls[0];
    expect(stripAnsi(message).split('\n')).toEqual(lines);
  });

  describe('registry url', () => {
    it('defaults to the npm registry on error', async () => {
      const ctx = getContext();
      mockedRunCommand.mockRejectedValue(new Error('Command failed with exit code 1'));
      await checkForUpdates(ctx as any);
      expect(ctx.http.fetch).toHaveBeenCalledWith(
        'https://registry.npmjs.org/chromatic',
        expect.anything()
      );
    });

    it('uses custom registries', async () => {
      const ctx = getContext();
      resolveRegistry('https://custom-registry.example.com/');
      await checkForUpdates(ctx as any);
      expect(ctx.log.info).toHaveBeenCalledWith(
        'Using custom npm registry: https://custom-registry.example.com/'
      );
      expect(ctx.http.fetch).toHaveBeenCalledWith(
        'https://custom-registry.example.com/chromatic',
        expect.anything()
      );
    });

    it.each([
      ['npm', 'npm'],
      ['pnpm', 'pnpm'],
      ['yarn', 'yarn'],
      // Bun has no `config` command.
      ['bun', 'npm'],
    ])('asks %s projects with %s, with a timeout', async (projectAgent, binary) => {
      agent = projectAgent;
      try {
        resolveRegistry('https://registry.npmjs.org/');
        await checkForUpdates(getContext() as any);
        expect(runCommand).toHaveBeenLastCalledWith(`${binary} config get registry`, {
          timeout: 10_000,
        });
      } finally {
        agent = 'npm';
      }
    });

    it('falls back to the npm registry on Yarn 2 and later, which have no registry setting', async () => {
      const ctx = getContext();
      mockedRunCommand.mockImplementation(((command: string) => {
        if (command.endsWith(' registry')) {
          return Promise.reject(new Error('Usage Error: no setting named "registry"'));
        }
        return Promise.resolve({ stdout: 'https://registry.example.com/api/npm' });
      }) as any);
      await checkForUpdates(ctx as any);
      // npmRegistryServer often needs credentials the lookup doesn't send, so it isn't asked for.
      expect(runCommand).toHaveBeenCalledTimes(1);
      expect(ctx.http.fetch).toHaveBeenCalledWith(
        'https://registry.npmjs.org/chromatic',
        expect.anything()
      );
      mockedRunCommand.mockReset();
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
      resolveRegistry('https://registry.npmjs.org/');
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
      resolveRegistry('invalid-url');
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
        resolveRegistry('https://registry.npmjs.org/');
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

    it('closes the connection to a proxy that never answers CONNECT once it gives up', async () => {
      // A proxy that accepts the connection, reads the CONNECT, and never answers it.
      const sockets = new Set<net.Socket>();
      const server = net.createServer((socket) => {
        sockets.add(socket);
        socket.resume();
        socket.on('error', () => {});
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as net.AddressInfo;
      const open = () =>
        new Promise<number>((resolve) => server.getConnections((_, count) => resolve(count)));
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      try {
        const log = new TestLogger();
        const environment = { HTTPS_PROXY: `http://127.0.0.1:${port}`, CHROMATIC_DNS_SERVERS: [] };
        const ctx = {
          ...getContext(),
          log,
          http: new HTTPClient({ env: environment as any, log }),
        };
        resolveRegistry('https://registry.npmjs.org/');
        const promise = checkForUpdates(ctx as any);
        await vi.waitFor(async () => expect(await open()).toBe(1));
        await vi.advanceTimersByTimeAsync(5000);
        await expect(promise).resolves.toBeUndefined();
        // An open connection keeps the process alive after the command is done.
        await vi.waitFor(async () => expect(await open()).toBe(0));
      } finally {
        vi.useRealTimers();
        // close() only refuses new connections, so end the accepted ones when an assertion failed.
        for (const socket of sockets) socket.destroy();
        server.close();
      }
    });
  });
});
