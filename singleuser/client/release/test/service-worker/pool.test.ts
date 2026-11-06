// The precache's concurrency.

import { expect, it } from 'vitest';
import { CONCURRENCY, pool } from '../../src/service-worker/pool.ts';

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

it('runs every item, at most CONCURRENCY at once', async () => {
  let running = 0;
  let most = 0;
  const done: number[] = [];
  await pool(Array.from({ length: 20 }, (_, i) => i), async (item) => {
    running++;
    most = Math.max(most, running);
    await tick();
    running--;
    done.push(item);
  });
  expect(most).toBe(CONCURRENCY);
  expect(done.sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i));
});

it('rejects with the first error once the started tasks settle, and starts no more', async () => {
  const started: number[] = [];
  let settled = 0;
  const run = pool(Array.from({ length: 20 }, (_, i) => i), async (item) => {
    started.push(item);
    await tick();
    settled++;
    if (item === 1 || item === 2) {
      throw new Error(`item ${item}`);
    }
  });
  await expect(run).rejects.toThrow('item 1');
  expect(settled).toBe(started.length);
  expect(started.length).toBeLessThan(20);
});

it('runs nothing for no items', async () => {
  await expect(pool([], () => Promise.reject(new Error('never')))).resolves.toBeUndefined();
});
