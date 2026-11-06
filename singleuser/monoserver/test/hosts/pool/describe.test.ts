// What describe() says of a pool's workers and the calls that wait for one.
import { describe, expect, it } from 'vitest';
import { describePool } from '../../../src/hosts/pool/describe.ts';

describe('what the pool says it is doing', () => {
  it('says how many workers there are, what each is doing for how long, and how long the first call has waited', () => {
    const now = 200_000;
    const slots = [
      { doing: 'running mq.faasd.RuntimeWorker/Compute', interrupting: false, since: now - 95_000 },
      { doing: 'starting', interrupting: false, since: now - 120_000 },
      { doing: 'running mq.faasd.RuntimeWorker/Compute', interrupting: true, since: now - 1_400 },
    ];
    expect(describePool(slots, 3, [{ since: now - 95_000 }, { since: now }], now)).toBe(
      '3 of 3 workers: running mq.faasd.RuntimeWorker/Compute for 95 s, starting for 120 s, running mq.faasd.RuntimeWorker/Compute, cancelled, for 1 s; 2 waiting, the first for 95 s',
    );
  });

  it('says when it has no worker and no call waits', () => {
    expect(describePool([], 2, [], 0)).toBe('0 of 2 workers; no call waiting');
  });
});
