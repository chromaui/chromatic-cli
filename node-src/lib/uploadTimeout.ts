import { Context } from '../types';

const DEFAULT_BASE_TIMEOUT = 60_000;

// Allow for a link that moves at least 1 MB every 6 seconds (about 1.3 Mbit/s), shared by every
// upload running at once. Ten files at once get a minute per MB each; a zip alone gets 6 seconds.
const MS_PER_BYTE_OF_LINK = 6000 / 1_000_000;

/**
 * Time out one upload attempt. Without a timeout, a connection that dies silently hangs until the
 * OS gives up on it (about 16 minutes on Linux) before the upload retries.
 *
 * @param environment The environment, for the base timeout in `CHROMATIC_UPLOAD_TIMEOUT` (60
 * seconds when unset or not a number).
 * @param contentLength The size of the upload in bytes.
 * @param parallelUploads How many uploads share the link with this one, including itself.
 *
 * @returns A signal that aborts once the attempt runs out of time.
 */
export function uploadTimeout(
  environment: Pick<Context['env'], 'CHROMATIC_UPLOAD_TIMEOUT'>,
  contentLength: number,
  parallelUploads: number
) {
  const base = environment.CHROMATIC_UPLOAD_TIMEOUT;
  const baseTimeout =
    base !== undefined && Number.isFinite(base) && base >= 0 ? base : DEFAULT_BASE_TIMEOUT;
  // AbortSignal.timeout throws on a fractional delay.
  return AbortSignal.timeout(
    Math.round(baseTimeout + contentLength * parallelUploads * MS_PER_BYTE_OF_LINK)
  );
}
