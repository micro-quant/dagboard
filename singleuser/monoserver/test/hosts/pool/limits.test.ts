// The most workers a device runs: one less than its cores, at most 3 and at least 1.
import { describe, expect, it } from 'vitest';
import { defaultWorkerLimit } from '../../../src/hosts/pool/limits.ts';

describe('the default worker limit', () => {
  it('leaves a core to the page, runs at most 3 workers, and at least 1', () => {
    expect([1, 2, 3, 4, 8, 16].map((cores) => defaultWorkerLimit(cores))).toEqual([1, 1, 2, 3, 3, 3]);
  });
});
