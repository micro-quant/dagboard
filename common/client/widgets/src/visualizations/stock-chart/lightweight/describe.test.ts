import { describe, expect, it } from 'vitest';
import { describeTimeSeries } from '../../../shared/utils/chart-description.ts';
import { describeStock } from './describe.ts';

const DAY = 86_400_000;

describe("what a screen reader says of the Stock Chart", () => {
  it("says a candle's value by its close, then the lines'", () => {
    const candles = [{ name: 'A', data: [[DAY, 1, 4, 0.5, 3]] }];
    const lines = [{ name: 'B', data: [[DAY, 2]] }];
    expect(describeStock(candles, lines)).toBe(
      describeTimeSeries('stock', [
        { name: 'A', data: [[DAY, 3]] },
        { name: 'B', data: [[DAY, 2]] },
      ])
    );
  });
});
