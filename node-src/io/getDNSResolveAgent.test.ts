import dns from 'dns';
import net from 'net';
import { afterEach, describe, expect, it, vi } from 'vitest';

import getDNSResolveAgent from './getDNSResolveAgent';

afterEach(() => {
  vi.restoreAllMocks();
});

const connect = (autoSelectFamily: boolean) =>
  new Promise<string | undefined>((resolve, reject) => {
    const server = net
      .createServer((socket) => socket.end())
      .listen(0, '127.0.0.1', () => {
        const { port } = server.address() as net.AddressInfo;
        const socket = net.connect({
          host: 'index.test',
          port,
          lookup: getDNSResolveAgent().options.lookup,
          autoSelectFamily,
        });
        socket.on('connect', () => resolve(socket.remoteAddress));
        socket.on('error', reject);
        socket.on('close', () => server.close());
      });
  });

describe('getDNSResolveAgent', () => {
  it.each([true, false])('connects to the resolved address (autoSelectFamily %s)', async (auto) => {
    vi.spyOn(dns, 'resolve').mockImplementation(((_hostname: string, callback: any) =>
      callback(null, ['127.0.0.1'])) as any);
    await expect(connect(auto)).resolves.toBe('127.0.0.1');
  });
});
