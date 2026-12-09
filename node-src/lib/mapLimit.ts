import pLimit from 'p-limit';

/**
 * Like `Promise.all(items.map(fn))`, but runs at most `limit` calls of `fn` at once. Results keep
 * the order of `items`. When a call rejects, the promise rejects with that error, and the calls
 * still queued run anyway, as they would have under `Promise.all`.
 *
 * @param items The items to map.
 * @param limit How many calls may run at once. Pick it for what `fn` does, such as spawning git.
 * @param fn Called with each item and its index.
 *
 * @returns The results, in the order of `items`.
 */
export function mapLimit<T, R>(
  items: Iterable<T>,
  limit: number,
  fn: (item: T, index: number) => PromiseLike<R> | R
): Promise<R[]> {
  const limiter = pLimit(limit);
  return Promise.all([...items].map((item, index) => limiter(() => fn(item, index))));
}
