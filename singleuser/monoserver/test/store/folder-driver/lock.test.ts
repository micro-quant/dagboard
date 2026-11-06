// The lock a folder's syncs run under: a Web Lock by name where the browser has them, and a queue
// in this tab otherwise, which runs one task at a time, in order, past one that fails.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEVICE_DATABASE } from '../../../src/store/index.ts';
import { webLock } from '../../../src/store/folder/driver/lock.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('webLock', () => {
  it('runs one task at a time, in order, without Web Locks', async () => {
    const exclusive = webLock();
    const order: string[] = [];
    let release!: () => void;
    const first = exclusive(async () => {
      order.push('first starts');
      await new Promise<void>((resolve) => (release = resolve));
      order.push('first ends');
      return 1;
    });
    const second = exclusive(async () => {
      order.push('second');
      return 2;
    });
    await vi.waitFor(() => expect(order).toEqual(['first starts']));
    release();
    expect(await Promise.all([first, second])).toEqual([1, 2]);
    expect(order).toEqual(['first starts', 'first ends', 'second']);
  });

  it('runs the next task after one that fails, which still rejects', async () => {
    const exclusive = webLock();
    const failed = exclusive(async () => {
      throw new Error('stopped');
    });
    await expect(failed).rejects.toThrow('stopped');
    expect(await exclusive(async () => 'next')).toBe('next');
  });

  it('asks the browser\'s Web Locks by name, the workspace\'s by default', async () => {
    const request = vi.fn(async (_name: string, task: () => Promise<unknown>) => task());
    vi.stubGlobal('navigator', { locks: { request } });
    expect(await webLock()(async () => 'done')).toBe('done');
    expect(await webLock('a-source/sync')(async () => 'too')).toBe('too');
    expect(request.mock.calls.map(([name]) => name)).toEqual([`${DEVICE_DATABASE}/sync`, 'a-source/sync']);
  });
});
