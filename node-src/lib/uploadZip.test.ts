import { statSync } from 'node:fs';
import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';

import { afterEach, describe, expect, it, vi } from 'vitest';

import HTTPClient from '../io/httpClient';
import TestLogger from './testLogger';
import { uploadZip } from './uploadZip';

afterEach(() => {
  vi.useRealTimers();
});

/**
 * Upload a zip to a server that never answers the first `hangCount` uploads, like a connection that
 * dies partway through.
 */
async function uploadToHangingServer(hangCount: number, retries: number) {
  let requestCount = 0;
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    requestCount += 1;
    request.resume();
    if (requestCount > hangCount) request.on('end', () => response.writeHead(204).end());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  const log = new TestLogger();
  const environment = {
    CHROMATIC_DNS_SERVERS: [],
    CHROMATIC_RETRIES: retries,
    CHROMATIC_UPLOAD_TIMEOUT: 200,
  };
  const ctx = {
    log,
    env: environment,
    http: new HTTPClient({ env: environment, log } as any),
    // The Visual Tests addon always passes an abort signal, so the timeout must hold alongside one.
    options: { experimental_abortSignal: new AbortController().signal },
  } as any;
  const target = {
    contentLength: statSync('package.json').size,
    contentType: 'application/zip',
    fileKey: 'storybook.zip',
    filePath: 'storybook.zip',
    formAction: `http://127.0.0.1:${port}/`,
    formFields: {},
    localPath: 'package.json',
  };

  const upload = uploadZip(ctx, target, () => {}).finally(() => {
    server.closeAllConnections();
    server.close();
  });
  return { upload, requestCount: () => requestCount };
}

describe('uploadZip', () => {
  it('times out an attempt the server never answers and retries it', async () => {
    // Fake only async-retry's 1-2 second wait before the retry; the attempt's timeout stays real.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { upload, requestCount } = await uploadToHangingServer(1, 1);

    await Promise.all([
      upload,
      vi
        .waitFor(() => expect(vi.getTimerCount()).toBe(1), { interval: 1 })
        .then(() => vi.runOnlyPendingTimers()),
    ]);

    expect(requestCount()).toBe(2);
  });

  it('rejects with a TimeoutError once every attempt times out', async () => {
    const { upload } = await uploadToHangingServer(Infinity, 0);

    await expect(upload).rejects.toMatchObject({ name: 'TimeoutError' });
  });
});
