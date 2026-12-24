import { statSync } from 'node:fs';
import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';

import { afterEach, describe, expect, it, Mock, vi } from 'vitest';

import HTTPClient from '../io/httpClient';
import { Context } from '../types';
import TestLogger from './testLogger';
import { uploadFiles } from './uploadFiles';

const target = {
  contentLength: statSync('package.json').size,
  contentType: 'text/plain',
  fileKey: 'chromatic.log',
  filePath: 'chromatic.log',
  formAction: 'https://s3',
  formFields: {},
  localPath: 'package.json',
  targetPath: '.chromatic/chromatic.log',
};

// No CHROMATIC_UPLOAD_TIMEOUT, as from a Node API caller that passes its own `env`.
const createContext = (fetch: Mock, retries: number) => ({
  log: new TestLogger(),
  http: { fetch } as Partial<HTTPClient> as HTTPClient,
  env: { CHROMATIC_RETRIES: retries } as Context['env'],
  options: {} as Context['options'],
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * Start a server that reads each upload and never answers the first `hangCount` of them, like a
 * connection that dies partway through.
 */
async function startUploadServer(hangCount: number) {
  const requests: IncomingMessage[] = [];
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    requests.push(request);
    request.resume();
    if (requests.length > hangCount) request.on('end', () => response.writeHead(204).end());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    formAction: `http://127.0.0.1:${port}/`,
    requests,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

function uploadContext(
  environment: { CHROMATIC_RETRIES: number; CHROMATIC_UPLOAD_TIMEOUT: number },
  options: { experimental_abortSignal?: AbortSignal } = {}
) {
  const log = new TestLogger();
  const fullEnvironment = { ...environment, CHROMATIC_DNS_SERVERS: [] } as any;
  return {
    log,
    env: fullEnvironment,
    http: new HTTPClient({ env: fullEnvironment, log }),
    options,
  } as any;
}

describe('uploadFiles', () => {
  it('logs the network error behind a retried upload', async () => {
    const uploadError = Object.assign(new Error('socket hang up'), {
      name: 'FetchError',
      code: 'ECONNRESET',
    });
    const ctx = createContext(vi.fn().mockRejectedValueOnce(uploadError).mockResolvedValue({}), 1);

    vi.useFakeTimers();
    const upload = uploadFiles(ctx, [target]);
    await vi.runAllTimersAsync(); // skip the delay before the retry
    await upload;

    expect(ctx.log.debug).toHaveBeenCalledWith('Retrying upload for package.json', {
      name: 'FetchError',
      code: 'ECONNRESET',
      message: 'socket hang up',
    });
  });

  it('rejects with the failed file as the message and the upload error as the cause', async () => {
    const uploadError = new Error('socket hang up');
    const ctx = createContext(vi.fn().mockRejectedValue(uploadError), 0);

    await expect(uploadFiles(ctx, [target])).rejects.toMatchObject({
      message: 'package.json',
      cause: uploadError,
    });
  });

  // The Visual Tests addon always passes an abort signal, so the timeout must hold alongside one.
  it.each([
    ['without', {}],
    ['with', { experimental_abortSignal: new AbortController().signal }],
  ])(
    'times out an attempt the server never answers and retries it, %s a user abort signal',
    async (_, options) => {
      const server = await startUploadServer(1);
      const ctx = uploadContext({ CHROMATIC_RETRIES: 1, CHROMATIC_UPLOAD_TIMEOUT: 200 }, options);
      // Fake only async-retry's 1-2 second wait before the retry; the attempt's timeout stays real.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

      const upload = uploadFiles(ctx, [{ ...target, formAction: server.formAction }]);
      await Promise.all([
        upload.finally(server.close),
        vi
          .waitFor(() => expect(vi.getTimerCount()).toBe(1), { interval: 1 })
          .then(() => vi.runOnlyPendingTimers()),
      ]);

      expect(server.requests).toHaveLength(2);
    }
  );

  it('rejects with a TimeoutError cause once every attempt times out', async () => {
    const server = await startUploadServer(Infinity);
    const ctx = uploadContext({ CHROMATIC_RETRIES: 0, CHROMATIC_UPLOAD_TIMEOUT: 200 });

    const upload = uploadFiles(ctx, [{ ...target, formAction: server.formAction }]);

    await expect(upload.finally(server.close)).rejects.toMatchObject({
      message: 'package.json',
      cause: { name: 'TimeoutError' },
    });
  });

  // A body stream that ends while the request fails used to crash the process with "Controller is
  // already closed" instead of rejecting.
  it('rejects with the connection error when storage refuses the connection', async () => {
    const server = await startUploadServer(0);
    server.close();
    const ctx = uploadContext({ CHROMATIC_RETRIES: 0, CHROMATIC_UPLOAD_TIMEOUT: 60_000 });
    const targets = Array.from({ length: 20 }, () => ({
      ...target,
      formAction: server.formAction,
    }));

    await expect(uploadFiles(ctx, targets)).rejects.toMatchObject({
      message: 'package.json',
      cause: { code: 'ECONNREFUSED' },
    });
  });

  it('stops without retrying when the user aborts', async () => {
    const server = await startUploadServer(Infinity);
    const controller = new AbortController();
    const ctx = uploadContext(
      { CHROMATIC_RETRIES: 2, CHROMATIC_UPLOAD_TIMEOUT: 60_000 },
      { experimental_abortSignal: controller.signal }
    );
    setTimeout(() => controller.abort(new Error('Cancelled')), 100);
    const startedAt = Date.now();

    const upload = uploadFiles(ctx, [{ ...target, formAction: server.formAction }]);

    await expect(upload.finally(server.close)).rejects.toThrow('Cancelled');
    expect(server.requests).toHaveLength(1);
    // A retry would wait at least a second first.
    expect(Date.now() - startedAt).toBeLessThan(1000);
  });
});
