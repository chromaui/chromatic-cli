import { statSync } from 'node:fs';
import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';

import { expect, it } from 'vitest';

import HTTPClient from '../io/httpClient';
import TestLogger from './testLogger';
import { uploadZip } from './uploadZip';

it('times out an attempt the server never answers and retries it', async () => {
  // Never answers the first upload, like a connection that dies partway through.
  let requestCount = 0;
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    requestCount += 1;
    request.resume();
    if (requestCount > 1) request.on('end', () => response.writeHead(204).end());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  const log = new TestLogger();
  const environment = {
    CHROMATIC_DNS_SERVERS: [],
    CHROMATIC_RETRIES: 1,
    CHROMATIC_UPLOAD_TIMEOUT: 200,
  };
  const ctx = {
    log,
    env: environment,
    http: new HTTPClient({ env: environment, log } as any),
    options: {},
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

  await uploadZip(ctx, target, () => {}).finally(() => {
    server.closeAllConnections();
    server.close();
  });

  expect(requestCount).toBe(2);
});
