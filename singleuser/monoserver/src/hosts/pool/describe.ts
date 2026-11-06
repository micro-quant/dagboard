// What a pool is doing, as describe() says it: how many workers it has, what each is doing and for
// how long, starting, running a method or idle after one, and how many calls wait, and for how
// long the first has, for a test to say where a brick stalled.

import type { Call } from './call.ts';
import type { Slot } from './slot.ts';

/**
 * The text of a pool's `slots` and `waiting` calls at `now`, such as `2 of 3 workers: running
 * mq.faasd.RuntimeWorker/Compute for 95 s, starting for 120 s; 1 waiting, the first for 95 s`.
 */
export function describePool(
  slots: readonly Pick<Slot, 'doing' | 'interrupting' | 'since'>[], workerLimit: number, waiting: readonly Pick<Call, 'since'>[], now: number,
): string {
  const seconds = (since: number): string => `${Math.round((now - since) / 1000)} s`;
  const workers = slots.map((slot) => `${slot.doing}${slot.interrupting ? ', cancelled,' : ''} for ${seconds(slot.since)}`);
  const calls = waiting.length === 0 ? 'no call waiting' : `${waiting.length} waiting, the first for ${seconds(waiting[0].since)}`;
  return `${slots.length} of ${workerLimit} workers${workers.length > 0 ? `: ${workers.join(', ')}` : ''}; ${calls}`;
}
