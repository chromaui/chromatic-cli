import retry from 'async-retry';

import { InitialContext } from '..';
import { exitCodes, markNotOurBug, TaskFailure } from '../lib/setExitCode';
import indexUnavailable from '../ui/messages/errors/indexUnavailable';
import HTTPClient, { HTTPClientOptions } from './httpClient';

const RETRYABLE_ERROR_CODE = 'RETRYABLE_ERROR_CODE';

export interface GraphQLError {
  message: string;
  locations?: { line: number; column: number }[];
  extensions: {
    code: string;
    exception?: { stacktrace?: string[] };
  };
  /** Every error in the response, which `runQuery` attaches to the first one it throws. */
  errors?: GraphQLError[];
}

/**
 * Thrown when the index answers without errors but returns no data, empty data, or no app. The
 * index does that when it can't load the project, such as during an outage, and also when it
 * rejects the machine's IP address: it treats the request as anonymous and resolves `app` to null
 * instead of reporting an error.
 */
class IndexUnavailableError extends TaskFailure {
  constructor() {
    super(indexUnavailable(), { exitCode: exitCodes.FETCH_ERROR });
    this.name = 'IndexUnavailableError';
    // An outage is monitored on the index side, so Sentry drops it, also when another error wraps it.
    markNotOurBug(this);
  }
}

/**
 * Interact with a GraphQL server using fetch and retries.
 */
export default class GraphQLClient {
  endpoint: string;
  headers: Record<string, string>;
  client: HTTPClient;

  constructor(ctx: InitialContext, endpoint: string, httpClientOptions: HTTPClientOptions) {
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
        const { data, errors } = await this.client
          .fetch(
            endpoint,
            {
              body: JSON.stringify({ query, variables }),
              headers: { ...this.headers, ...headers },
              method: 'post',
            },
            { retries }
          )
          .then((result) => result.json() as any)
          .catch(bail);

        if (!errors) {
          // The CLI's operations always select fields, so empty data has nothing for the caller
          if (!data || Object.keys(data).length === 0 || data.app === null) {
            return bail(new IndexUnavailableError());
          }
          return data;
        }
        if (!Array.isArray(errors)) return bail(errors);

        // GraphQL typically returns a list of errors
        this.client.log.debug({ errors }, 'GraphQL errors');
        for (const err of errors) {
          // Throw an error to retry the query if it's safe to do so, otherwise bail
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
