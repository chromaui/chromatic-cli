import retry from 'async-retry';

import { Context } from '../types';

// Chromatic writes a sentinel file once it has unpacked an uploaded zip or copied deduplicated
// files. It holds 'OK' on success and 'ERROR' on failure.
const SENTINEL_SUCCESS_VALUE = 'OK';

/**
 * Handle a failed poll. A 404 means the sentinel isn't written yet, and a dropped connection or an
 * S3 5xx is transient, so these throw and the poll goes on; a 403 or another 4xx bails.
 */
async function onPollError(
  ctx: Pick<Context, 'log'>,
  name: string,
  err: any,
  bail: (error: Error) => void
) {
  const { message, response } = err;
  if (response?.status === 403) {
    return bail(new Error('Provided signature expired.'));
  }
  if (response?.status === 404) {
    throw new Error(`Sentinel file '${name}' not present.`);
  }
  if (!response || response.status >= 500) {
    ctx.log.debug(`Polling sentinel file '${name}' failed, retrying: ${message}`);
    // A plain Error, as when this bailed, so a wait that runs out still ends the run the same way.
    throw new Error(message);
  }
  if (ctx.log.getLevel() === 'debug') {
    ctx.log.debug(await response.text());
  }
  return bail(new Error(message));
}

/**
 * Poll a sentinel file once a second until it reads `OK`. A 404, a dropped connection or an S3 5xx
 * means it may still appear, so the poll goes on; `ERROR`, a 403 or another 4xx rejects at once.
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
        // An aborted fetch has no response, so stop here rather than poll again.
        if (signal?.aborted) {
          return bail(signal.reason || new Error('Aborted'));
        }
        return onPollError(ctx, name, err, bail);
      }
    },
    {
      retries: 185, // About 3 minutes: just over the zip-unpack Lambda's 3-minute timeout
      minTimeout: 1000,
      maxTimeout: 1000,
    }
  );
}
