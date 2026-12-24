import retry from 'async-retry';
import { FetchError } from 'node-fetch';

import { environmentFailure, markEnvironmentFault } from '../failure';
import { Context } from '../types';
import indexUnavailable from '../ui/messages/errors/indexUnavailable';
import HTTPClient, { HTTPClientOptions } from './httpClient';

const RETRYABLE_ERROR_CODE = 'RETRYABLE_ERROR_CODE';

/**
 * Node's codes for a connection to the index that failed, such as one that timed out, was reset or
 * refused, or a host name that didn't resolve. The network between the user and the index, or an
 * index outage, causes these, and outages are monitored on the index side, so Sentry drops them.
 * Other fetch failures, such as an invalid address from the CLI's own DNS resolver, stay reported.
 */
const CONNECTION_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  // The custom DNS resolver's timeout
  'ETIMEOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

/**
 * Whether the connection to the index failed, before or during a successful response, such as a
 * 200 whose body a reset cuts off. An error response that fails while it's read, such as a 500 cut
 * off by a reset, stays reported: `HTTPClient` puts the response on it, or node-fetch rejects with
 * a plain `Error` while it decompresses one.
 */
function isConnectionFailure(err: unknown) {
  return (
    err instanceof FetchError && CONNECTION_ERROR_CODES.has(err.code ?? '') && !('response' in err)
  );
}

export interface GraphQLError {
  message: string;
  locations?: { line: number; column: number }[];
  // The GraphQL spec makes `extensions` optional, and a proxy or gateway in front of the index can
  // answer with errors that have none.
  extensions?: {
    code: string;
    exception?: { stacktrace?: string[] };
  };
  /** Every error in the response, which `runQuery` attaches to the first one it throws. */
  errors?: GraphQLError[];
}

/**
 * The failure for an index that answers without errors but returns no data, empty data, or no app.
 * The index does that when it can't load the project, such as during an outage, and also when it
 * rejects the machine's IP address: it treats the request as anonymous and resolves `app` to null
 * instead of reporting an error. An outage is monitored on the index side, so it is the
 * environment's. It keeps its own name, which the debug box prints.
 */
const indexUnavailableError = () =>
  Object.assign(environmentFailure('FETCH_ERROR', indexUnavailable()), {
    name: 'IndexUnavailableError',
  });

/**
 * Whether an answer without errors has nothing for the caller. The CLI's operations always select
 * fields, so no data, empty data and a null app all mean the index couldn't answer.
 *
 * @returns True when the query should fail with `indexUnavailableError`.
 */
const hasNoData = (data: any) => !data || Object.keys(data).length === 0 || data.app === null;

/**
 * Runs GraphQL operations against the index. `HTTPClient` retries a request that fails or gets a
 * non-2xx answer, and `runQuery` retries the operation when the index answers with
 * RETRYABLE_ERROR_CODE.
 */
export default class GraphQLClient {
  endpoint: string;
  headers: Record<string, string>;
  client: HTTPClient;

  constructor(
    ctx: Pick<Context, 'env' | 'log'>,
    endpoint: string,
    httpClientOptions: HTTPClientOptions
  ) {
    if (!endpoint) throw new Error('Option `endpoint` required.');
    this.endpoint = endpoint;
    this.client = new HTTPClient(ctx, httpClientOptions);
    this.headers = { 'Content-Type': 'application/json' };
  }

  setAuthorization(token: string) {
    this.headers.Authorization = `Bearer ${token}`;
  }

  async runQuery<T>(
    query: string,
    variables: Record<string, any>,
    { endpoint = this.endpoint, headers = {}, retries = 2 } = {}
  ): Promise<T> {
    return retry(
      async (bail) => {
        let result;
        try {
          const response = await this.client.fetch(
            endpoint,
            {
              body: JSON.stringify({ query, variables }),
              headers: { ...this.headers, ...headers },
              method: 'post',
            },
            { retries }
          );
          result = await response.json();
        } catch (err) {
          // bail() rejects the query but returns nothing, so return before anything reads its
          // result: a throw here would make async-retry send the query again after the caller failed
          return bail(isConnectionFailure(err) ? markEnvironmentFault(err) : err);
        }
        const { data, errors } = result;

        if (!errors) return hasNoData(data) ? bail(indexUnavailableError()) : data;
        if (!Array.isArray(errors)) return bail(errors);

        this.client.log.debug({ errors }, 'GraphQL errors');
        for (const err of errors) {
          // The index marks the errors that are safe to retry with RETRYABLE_ERROR_CODE.
          if (err.extensions && err.extensions.code === RETRYABLE_ERROR_CODE) throw err;

          err.name = err.name || 'GraphQLError';
        }
        // Throw a single error, so callers handle it like any other, and keep the rest with it
        return bail({ ...errors[0], errors });
      },
      { retries }
    );
  }
}
