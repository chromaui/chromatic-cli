import retry from 'async-retry';

import { Context } from '../types';

// Chromatic writes a sentinel file once it has unpacked an uploaded zip or copied deduplicated
// files. It holds 'OK' on success and 'ERROR' on failure.
const SENTINEL_SUCCESS_VALUE = 'OK';

/**
 * Poll a sentinel file once a second until it reads `OK`. A 404 means it isn't written yet, so the
 * poll goes on; `ERROR` or a 403 rejects at once.
 */
export async function waitForSentinel(
  ctx: Pick<Context, 'log' | 'http' | 'options'>,
  { name, url }: { name: string; url: string }
) {
  const { experimental_abortSignal: signal } = ctx.options;

  ctx.log.debug(`Waiting for '${name}' sentinel file to appear at ${url}`);

  return retry(
    async (bail) => {
      if (signal?.aborted) {
        return bail(signal.reason || new Error('Aborted'));
      }

      try {
        const response = await ctx.http.fetch(
          url,
          { signal },
          { retries: 0, noLogErrorBody: true }
        );
        const result = await response.text();
        if (result !== SENTINEL_SUCCESS_VALUE) {
          ctx.log.debug(`Sentinel file '${name}' not OK, got '${result}'.`);
          return bail(new Error(`Sentinel file '${name}' not OK.`));
        }
        ctx.log.debug(`Sentinel file '${name}' OK.`);
      } catch (err) {
        const { message, response = {} } = err;
        if (response.status === 403) {
          return bail(new Error('Provided signature expired.'));
        }
        if (response.status === 404) {
          throw new Error(`Sentinel file '${name}' not present.`);
        }
        if (ctx.log.getLevel() === 'debug') {
          ctx.log.debug(await response.text());
        }
        return bail(new Error(message));
      }
    },
    {
      retries: 185, // About 3 minutes: just over the zip-unpack Lambda's 3-minute timeout
      minTimeout: 1000,
      maxTimeout: 1000,
    }
  );
}
