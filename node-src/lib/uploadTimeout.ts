import { Context } from '../types';

// One extra minute per megabyte (about 17 kB/s), so a slow but live upload still finishes. Ten
// files upload at once, so that holds on a link down to about 1.3 Mbit/s.
const MS_PER_BYTE = 60_000 / 1_000_000;

/**
 * Time out one upload attempt. Without a timeout, a connection that dies silently hangs until the
 * OS gives up on it (about 16 minutes on Linux) before the upload retries.
 *
 * @param environment The environment, for the base timeout in `CHROMATIC_UPLOAD_TIMEOUT`.
 * @param contentLength The size of the upload in bytes.
 *
 * @returns A signal that aborts once the attempt runs out of time.
 */
export function uploadTimeout(
  environment: Pick<Context['env'], 'CHROMATIC_UPLOAD_TIMEOUT'>,
  contentLength: number
) {
  return AbortSignal.timeout(
    environment.CHROMATIC_UPLOAD_TIMEOUT + Math.round(contentLength * MS_PER_BYTE)
  );
}
