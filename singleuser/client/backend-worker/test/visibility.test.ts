// The tab's visibility as the window tells the monoserver, and the sign-ins it renews first as the
// tab is shown again, since a sleeping computer's timers left them due.
import { STORAGE_VISIBLE } from '@microquant/contracts/storage';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Gateway } from '../src/gateway.ts';
import { followVisibility, WAKE_CHECK_MS, WAKE_WAIT_MS, type PageVisibility } from '../src/workspace-storage.ts';

class Page extends EventTarget implements PageVisibility {
  visibilityState: DocumentVisibilityState = 'visible';

  show(shown: boolean): void {
    this.visibilityState = shown ? 'visible' : 'hidden';
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

function setUp(wake: () => Promise<unknown>) {
  const page = new Page();
  const told: boolean[] = [];
  const call = vi.fn(async (method: string, request: { shown: boolean }) => {
    expect(method).toBe(STORAGE_VISIBLE);
    told.push(request.shown);
    return {};
  });
  const stop = followVisibility({ call } as unknown as Gateway, page, wake);
  stops.push(stop);
  return { page, told };
}

const stops: (() => void)[] = [];
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  vi.useRealTimers();
});

describe("the tab's visibility", () => {
  it('renews the sign-ins due before it tells the monoserver the tab is shown, so its first sync has their tokens', async () => {
    const order: string[] = [];
    // Each wake's renewals, which the test ends
    const waking: (() => void)[] = [];
    const wake = vi.fn(() => {
      order.push('wake');
      return new Promise<void>((done) => {
        waking.push(() => {
          order.push('renewed');
          done();
        });
      });
    });
    const renewed = async () => {
      await vi.waitFor(() => expect(waking).toHaveLength(1));
      waking.shift()!();
    };
    const { page, told } = setUp(wake);
    await Promise.resolve();
    expect(told).toEqual([]);
    await renewed();
    await vi.waitFor(() => expect(told).toEqual([true]));

    page.show(false);
    await vi.waitFor(() => expect(told).toEqual([true, false]));
    page.show(true);
    await vi.waitFor(() => expect(waking).toHaveLength(1));
    expect(told).toEqual([true, false]);
    await renewed();
    await vi.waitFor(() => expect(told).toEqual([true, false, true]));
    expect(order).toEqual(['wake', 'renewed', 'wake', 'renewed']);
  });

  it('tells it the tab is shown after a few seconds where the renewals wait for a network that is not back, and each change in turn', async () => {
    vi.useFakeTimers();
    const { page, told } = setUp(() => new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(WAKE_WAIT_MS - 1);
    expect(told).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(told).toEqual([true]);

    page.show(false);
    page.show(true);
    page.show(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(told).toEqual([true, false]);
    // The hidden tab's word waits for the shown one's before it
    await vi.advanceTimersByTimeAsync(WAKE_WAIT_MS);
    expect(told).toEqual([true, false, true, false]);
  });

  it('looks at the clock every minute too, for a computer that slept while the tab stayed shown', async () => {
    vi.useFakeTimers();
    const wake = vi.fn(async () => {});
    setUp(wake);
    await vi.advanceTimersByTimeAsync(0);
    expect(wake).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2 * WAKE_CHECK_MS);
    expect(wake).toHaveBeenCalledTimes(3);
  });
});
