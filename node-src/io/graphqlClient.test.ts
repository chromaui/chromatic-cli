import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';

import { FetchError } from 'node-fetch';
import { describe, expect, it, vi } from 'vitest';

import { shouldReport } from '../failure';
import { createLogger } from '../lib/log';
import GraphQLClient from './graphqlClient';
import { HTTPClientError } from './httpClient';

// Runs one query at `endpoint`, failing its fetch with `error` when given, and returns what it threw.
const queryIndex = async (endpoint: string, error?: Error) => {
  const ctx = { env: { CHROMATIC_DNS_SERVERS: [] }, log: createLogger() } as any;
  const client = new GraphQLClient(ctx, endpoint, {});
  if (error) client.client.fetch = () => Promise.reject(error);
  return client.runQuery('query { app { id } }', {}, { retries: 0 }).catch((error_) => error_);
};

const systemError = (code: string) => new FetchError(`failed: ${code}`, 'system', { code });

describe('runQuery', () => {
  it('marks connection failures as not our bug, so Sentry drops them', async () => {
    // A real connection to a closed port, as node-fetch reports it.
    const refused = await queryIndex('http://127.0.0.1:9/graphql');
    expect(refused).toMatchObject({ code: 'ECONNREFUSED' });
    expect(shouldReport(refused)).toBe(false);

    for (const code of [
      'ECONNRESET',
      'ETIMEDOUT',
      'ETIMEOUT',
      'ENOTFOUND',
      'EAI_AGAIN',
      'EHOSTUNREACH',
      'ENETUNREACH',
    ]) {
      const error = systemError(code);
      // The user still sees the same error and message.
      expect(await queryIndex('http://index', error)).toBe(error);
      expect(shouldReport(error)).toBe(false);
    }
  });

  it.each([
    ['partway through its body', {}],
    // node-fetch waits for compressed data before it resolves the response
    ['before a compressed body starts', { 'Content-Encoding': 'deflate' }],
  ])('keeps a 500 reportable when a reset cuts it off %s', async (_, headers) => {
    const server = createServer((_request, response) => {
      response.writeHead(500, { 'Content-Length': '1000', ...headers });
      if (headers['Content-Encoding']) response.flushHeaders();
      else response.write('partial');
      setTimeout(() => response.socket?.destroy(), 20);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const cutOff = await queryIndex(`http://127.0.0.1:${port}/graphql`);
    server.close();

    expect(cutOff).toMatchObject({ code: 'ECONNRESET' });
    expect(shouldReport(cutOff)).toBe(true);
  });

  it.each([
    ['the fetch', (error: Error) => Promise.reject(error)],
    ['reading the body', (error: Error) => Promise.resolve({ json: () => Promise.reject(error) })],
  ])('sends a query no more after %s fails and rejects it', async (_, fail) => {
    vi.useFakeTimers();
    try {
      const ctx = { env: { CHROMATIC_DNS_SERVERS: [] }, log: createLogger() } as any;
      const client = new GraphQLClient(ctx, 'http://index', {});
      const error = systemError('ECONNREFUSED');
      const fetch = vi.fn(() => fail(error) as any);
      client.client.fetch = fetch;

      const rejected = client
        .runQuery('mutation { x }', {}, { retries: 2 })
        .catch((error_) => error_);
      expect(await rejected).toBe(error);
      // Well past async-retry's backoff for every retry left
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps HTTP error responses and other fetch failures reportable', async () => {
    const response = { url: 'http://index', status: 500, statusText: 'Internal Server Error' };
    for (const error of [
      new HTTPClientError(response as any),
      // Such as from the CLI's own DNS resolver, or a proxy's certificate the user must trust.
      systemError('ERR_INVALID_IP_ADDRESS'),
      systemError('DEPTH_ZERO_SELF_SIGNED_CERT'),
    ]) {
      expect(await queryIndex('http://index', error)).toBe(error);
      expect(shouldReport(error)).toBe(true);
    }
  });
});
