// The crashes gathered for a screen reader: those that crash together are said in one message,
// each once while it stays crashed, again once it has drawn and crashed again, and none while held.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CRASH_WINDOW_MS, CrashBatch } from './crash-batch.ts';

let said: string[][];
let batch: CrashBatch;

beforeEach(() => {
  vi.useFakeTimers();
  said = [];
  batch = new CrashBatch((labels) => said.push(labels));
});

afterEach(() => {
  batch.dispose();
  vi.useRealTimers();
});

describe('a batch of crashes', () => {
  it('says the parts that crash within a window of one another in one message', () => {
    batch.crash('a', 'Prices');
    vi.advanceTimersByTime(CRASH_WINDOW_MS / 2);
    batch.crash('b', 'MACD');
    expect(said).toEqual([]);
    vi.advanceTimersByTime(CRASH_WINDOW_MS / 2);
    expect(said).toEqual([['Prices', 'MACD']]);
  });

  it('says a part once while it stays crashed, as its boundary tries it again', () => {
    batch.crash('a', 'Prices');
    vi.advanceTimersByTime(CRASH_WINDOW_MS);
    for (let tries = 0; tries < 3; tries++) {
      batch.crash('a', 'Prices');
      vi.advanceTimersByTime(CRASH_WINDOW_MS);
    }
    expect(said).toEqual([['Prices']]);
  });

  it('says it once when it draws and then crashes again within the window, as from an effect', () => {
    batch.crash('a', 'Prices');
    vi.advanceTimersByTime(CRASH_WINDOW_MS);
    batch.recover('a');
    vi.advanceTimersByTime(CRASH_WINDOW_MS / 2);
    batch.crash('a', 'Prices');
    vi.advanceTimersByTime(CRASH_WINDOW_MS * 2);
    expect(said).toEqual([['Prices']]);
  });

  it('says it again once it has drawn for a window and then crashes', () => {
    batch.crash('a', 'Prices');
    vi.advanceTimersByTime(CRASH_WINDOW_MS);
    batch.recover('a');
    vi.advanceTimersByTime(CRASH_WINDOW_MS);
    batch.crash('a', 'Prices');
    vi.advanceTimersByTime(CRASH_WINDOW_MS);
    expect(said).toEqual([['Prices'], ['Prices']]);
  });

  it('holds the crashes back while held, and says them a window after', () => {
    batch.hold(true);
    batch.crash('a', 'Prices');
    vi.advanceTimersByTime(CRASH_WINDOW_MS * 4);
    expect(said).toEqual([]);
    batch.hold(false);
    expect(said).toEqual([]);
    vi.advanceTimersByTime(CRASH_WINDOW_MS);
    expect(said).toEqual([['Prices']]);
  });

  it("doesn't say a part that left the page before its crash was said", () => {
    batch.crash('a', 'Prices');
    batch.crash('b', 'MACD');
    batch.forget('a');
    vi.advanceTimersByTime(CRASH_WINDOW_MS);
    expect(said).toEqual([['MACD']]);
  });
});
