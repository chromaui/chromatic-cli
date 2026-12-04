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

  it('logs a proxy without credentials unchanged', () => {
    expect(debugLine('http://proxy.test:8080', 'https://c.test').logged).toContain(
      '"proxy":"http://proxy.test:8080"'
    );
  });
});
