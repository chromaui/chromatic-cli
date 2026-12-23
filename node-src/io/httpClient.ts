import retry from 'async-retry';
import dns from 'dns';
import { HttpsProxyAgentOptions } from 'https-proxy-agent';
import fetch, { RequestInit, Response } from 'node-fetch';

import { Context } from '../types';
import getDNSResolveAgent from './getDNSResolveAgent';
import getProxyAgent from './getProxyAgent';

export class HTTPClientError extends Error {
  response: Response;

  constructor(fetchResponse: Response, message?: string, ...parameters: any[]) {
    super(...parameters);

    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, HTTPClientError);
    }

    this.response = fetchResponse;
    this.message =
      message ||
      `HTTPClient failed to fetch ${fetchResponse.url}, got ${fetchResponse.status}/${fetchResponse.statusText}`;
  }
}

export interface HTTPClientOptions {
  headers?: Record<string, string>;
  retries?: number;
}

export interface HTTPClientFetchOptions {
  noLogErrorBody?: boolean;
  proxy?: HttpsProxyAgentOptions<any>;
  retries?: number;
}

/**
 * node-fetch sent through the agent for `HTTPS_PROXY`/`HTTP_PROXY` or for `CHROMATIC_DNS_SERVERS`,
 * retried `retries` times (none by default). A non-2xx response throws `HTTPClientError`, unless
 * reading its body for the debug log fails: then the body-read error is thrown instead, with
 * `response` attached, so `instanceof HTTPClientError` doesn't catch that case.
 */
export default class HTTPClient {
  env: Context['env'];

  log: Context['log'];

  headers: Record<string, string>;

  retries: number;

  constructor(
    { env, log }: Pick<Context, 'env' | 'log'>,
    { headers = {}, retries = 0 }: HTTPClientOptions = {}
  ) {
    if (!log) throw new Error(`Missing required option in HTTPClient: log`);
    this.env = env;
    this.log = log;
    this.headers = headers;
    this.retries = retries;
  }

  async fetch(url: string, options: RequestInit = {}, options_: HTTPClientFetchOptions = {}) {
    let agent =
      options.agent || getProxyAgent({ env: this.env, log: this.log }, url, options_.proxy);

    if (this.env.CHROMATIC_DNS_SERVERS.length > 0) {
      this.log.debug(`Using custom DNS servers: ${this.env.CHROMATIC_DNS_SERVERS.join(', ')}`);
      dns.setServers(this.env.CHROMATIC_DNS_SERVERS);
      agent = getDNSResolveAgent();
    }

    const retries = options_.retries === undefined ? this.retries : options_.retries;
    const onRetry = (err, n) => {
      this.log.debug({ url, err }, `Fetch failed; retrying ${n}/${retries}`);
      // node-fetch puts ENOTFOUND in the message and `code`; undici puts it in `cause.code`.
      if (err.message.includes('ENOTFOUND') || [err.code, err.cause?.code].includes('ENOTFOUND')) {
        if (!agent) {
          this.log.warn('Fetch failed due to DNS lookup; switching to custom DNS resolver');
          agent = getDNSResolveAgent();
        } else if (this.env.CHROMATIC_DNS_FAILOVER_SERVERS.length > 0) {
          this.log.warn('Fetch failed due to DNS lookup; switching to failover DNS servers');
          dns.setServers(this.env.CHROMATIC_DNS_FAILOVER_SERVERS);
        }
      }
    };

    return retry(
      async () => {
        const headers = { ...this.headers, ...options.headers };
        const result = await fetch(url, { ...options, agent, headers });
        if (!result.ok) {
          const error = new HTTPClientError(result);
          // Reading the body consumes it, so a caller that reads it passes `noLogErrorBody`.
          if (!options_.noLogErrorBody) {
            // Keep the response on a body that fails to read, so callers know the server answered
            const body = await result.text().catch((bodyError) => {
              throw Object.assign(bodyError, { response: result });
            });
            this.log.debug(error.message);
            this.log.debug(body);
          }
          throw error;
        }
        return result;
      },
      { retries, onRetry }
    );
  }

  // Declared so the published types print `Buffer`; the inferred `Buffer<ArrayBufferLike>` fails on TypeScript < 5.7.
  async fetchBuffer(url: string, options?: RequestInit): Promise<Buffer> {
    const result = await this.fetch(url, options);
    return result.buffer();
  }
}
