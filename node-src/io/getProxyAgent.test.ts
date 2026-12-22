import https from 'node:https';
import net from 'node:net';

import { describe, expect, it, vi } from 'vitest';

import getProxyAgent from './getProxyAgent';

const debugLine = (proxy: string, url: string) => {
  const log = { debug: vi.fn() };
  const agent = getProxyAgent({ env: { HTTPS_PROXY: proxy } as any, log: log as any }, url);
  return { agent, logged: JSON.stringify(log.debug.mock.calls) };
};

describe('getProxyAgent', () => {
  it('logs the proxy without its credentials but connects with them', () => {
    const { agent, logged } = debugLine('http://user:s3cret@proxy.test:8080', 'https://a.test');
    expect(logged).toContain('http://<redacted>@proxy.test:8080');
    expect(logged).not.toContain('s3cret');
    expect(logged).not.toContain('user');
    expect(agent.proxy.password).toBe('s3cret');
  });

  it.each([
    ['a password containing @', 'http://user:p@ss@proxy.test:8080', 'http://<redacted>@proxy.test'],
    ['no scheme', 'user:s3cret@proxy.test:8080', '"<redacted>@proxy.test:8080"'],
    ['a newline, which URL parsing drops', 'http://user:s3\ncret@proxy.test', '<redacted>@proxy'],
  ])('redacts credentials with %s', (_, proxy, expected) => {
    const { logged } = debugLine(proxy, `https://${proxy.length}.test`);
    expect(logged).toContain(expected);
    expect(logged).not.toMatch(/s3|cret|ss@|user/);
  });

  it("ends each request's CONNECT that the proxy never answers when its own signal aborts", async () => {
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
    const context = {
      env: { HTTPS_PROXY: `http://127.0.0.1:${port}` } as any,
      log: { debug: vi.fn() } as any,
    };
    try {
      // Two requests to one host, so a shared agent would end the second with the first's signal.
      const controllers = [new AbortController(), new AbortController()];
      for (const controller of controllers) {
        const agent = getProxyAgent(context, 'https://stalled.test', { signal: controller.signal });
        https
          .get('https://stalled.test', { agent, signal: controller.signal })
          .on('error', () => {});
      }
      await vi.waitFor(async () => expect(await open()).toBe(2));
      controllers[0].abort();
      await vi.waitFor(async () => expect(await open()).toBe(1));
      controllers[1].abort();
      await vi.waitFor(async () => expect(await open()).toBe(0));
    } finally {
      // close() only refuses new connections, so end the accepted ones when an assertion failed.
      for (const socket of sockets) socket.destroy();
      server.close();
    }
  });

  it('logs a proxy without credentials unchanged', () => {
    expect(debugLine('http://proxy.test:8080', 'https://c.test').logged).toContain(
      '"proxy":"http://proxy.test:8080"'
    );
  });
});
