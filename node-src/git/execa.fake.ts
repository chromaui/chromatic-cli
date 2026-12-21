import { PassThrough, Transform } from 'node:stream';

/**
 * Stands in for what execa returns, so a test controls when the process writes, exits or fails.
 *
 * @returns A promise to settle with `_resolver` or `_rejecter`, and a `stdout` to write to.
 */
export function createExecaStreamer() {
  let resolver;
  let rejecter;
  const promiseLike = new Promise((aResolver, aRejecter) => {
    resolver = aResolver;
    rejecter = aRejecter;
  }) as Promise<unknown> & {
    stdout: Transform;
    _resolver: () => void;
    _rejecter: (err: Error) => void;
  };
  promiseLike.stdout = new PassThrough();
  promiseLike._resolver = resolver;
  promiseLike._rejecter = rejecter;
  return promiseLike;
}
