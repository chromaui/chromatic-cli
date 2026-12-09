import { expect, it } from 'vitest';

import { mapLimit } from './mapLimit';

it('runs at most limit calls at once and keeps the order of items', async () => {
  let running = 0;
  let most = 0;
  const results = await mapLimit([30, 10, 20, 0, 5], 2, async (delay, index) => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((resolve) => setTimeout(resolve, delay));
    running -= 1;
    return `${index}:${delay}`;
  });

  expect(most).toBe(2);
  expect(results).toEqual(['0:30', '1:10', '2:20', '3:0', '4:5']);
});

it('rejects with the first error and still runs the queued calls, as Promise.all does', async () => {
  const error = new Error('first');
  const started: number[] = [];
  const result = mapLimit([0, 1, 2, 3, 4], 1, async (item) => {
    started.push(item);
    if (item === 0) throw error;
    return item;
  });

  await expect(result).rejects.toBe(error);
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(started).toEqual([0, 1, 2, 3, 4]);
});

it('rejects as soon as a call fails, without waiting for the others', async () => {
  const error = new Error('first');
  const result = mapLimit([0, 1], 2, (item) =>
    item === 0 ? Promise.reject(error) : new Promise<never>(() => {})
  );

  await expect(result).rejects.toBe(error);
});
