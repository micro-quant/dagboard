import { describe, expect, it } from 'vitest';
import { hasTimes, inOrder, secondsOf, timeScaleOf } from './times.ts';

const DAY = 86_400_000;

describe("the Stock Chart's times", () => {
  it('gives an instant in milliseconds as the nearest second', () => {
    expect(secondsOf(1_499)).toBe(1);
    expect(secondsOf(1_500)).toBe(2);
  });

  it('keeps one point a time, in order', () => {
    expect(
      inOrder([2, 1, 2].map((time) => ({ time: secondsOf(time * 1000) })))
    ).toEqual([{ time: 1 }, { time: 2 }]);
  });

  it('has times where a candle is off midnight UTC, and only days otherwise', () => {
    expect(hasTimes([{ name: 'A', data: [[DAY, 1, 2, 0, 1]] }])).toBe(false);
    expect(hasTimes([{ name: 'A', data: [[DAY + 3_600_000, 1, 2, 0, 1]] }])).toBe(true);
  });

  it("gives the time scale every series' times, moved, in order and once each", () => {
    const candles = [{ name: 'A', data: [[2 * DAY, 1, 2, 0, 1], [DAY, 1, 2, 0, 1]] }];
    const lines = [{ name: 'B', data: [[DAY, 5], [3 * DAY, 6]] }];
    expect(timeScaleOf(candles, lines, (ms) => ms + 1000)).toEqual(
      [DAY, 2 * DAY, 3 * DAY].map((ms) => ms / 1000 + 1)
    );
  });
});
