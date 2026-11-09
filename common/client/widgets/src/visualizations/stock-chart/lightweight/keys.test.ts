import { describe, expect, it } from 'vitest';
import type { UTCTimestamp } from 'lightweight-charts';

import { writeTime } from '../../../shared/utils/chart-description.ts';
import { moveTime, spokenAt, valuesAt } from './keys.ts';

const DAY = 86_400_000;
const secondOf = (ms: number) => (ms / 1000) as UTCTimestamp;

describe("the Stock Chart's keys", () => {
  it('move along the times, stopping at the ends, and start at the first', () => {
    expect(moveTime(3, undefined, 'ArrowRight')).toBe(0);
    expect(moveTime(3, undefined, '')).toBe(0);
    expect(moveTime(3, 0, 'ArrowRight')).toBe(1);
    expect(moveTime(3, 2, 'ArrowRight')).toBe(2);
    expect(moveTime(3, 0, 'ArrowLeft')).toBe(0);
    expect(moveTime(3, 1, 'End')).toBe(2);
    expect(moveTime(3, 1, 'Home')).toBe(0);
    expect(moveTime(3, 1, '')).toBe(1);
    expect(moveTime(3, 1, 'ArrowUp')).toBeUndefined();
    expect(moveTime(3, undefined, 'a')).toBeUndefined();
    expect(moveTime(0, undefined, 'ArrowRight')).toBeUndefined();
  });

  it('stay within the times a zoom shows, starting at its first', () => {
    const visible = [3, 5] as const;
    expect(moveTime(10, 0, 'ArrowRight', visible)).toBe(3);
    expect(moveTime(10, 5, 'ArrowRight', visible)).toBe(5);
    expect(moveTime(10, 3, 'ArrowLeft', visible)).toBe(3);
    expect(moveTime(10, 4, 'Home', visible)).toBe(3);
    expect(moveTime(10, 4, 'End', visible)).toBe(5);
    // A range past the ends is cut to them, and one that holds no time is left out
    expect(moveTime(10, 4, 'End', [-2.5, 20])).toBe(9);
    expect(moveTime(10, 4, 'End', [12, 20])).toBe(9);
  });

  it("say the shown series' values at a time, a candle's in full, and mark the first's", () => {
    const data = {
      candles: [{ name: 'SIM', data: [[DAY, 1, 4, 0.5, 3], [2 * DAY, 3, 5, 2, 4]] }],
      lines: [
        { name: 'sma', data: [[DAY, 2]] },
        { name: 'ema', data: [[DAY, 2.5], [2 * DAY, 3.5]] },
      ],
    };
    const at = (ms: number, hidden: string[] = []) =>
      valuesAt(data, secondOf(ms), secondOf, new Set(hidden)).map(
        ({ name, price, text }) => [name, price, text]
      );
    expect(at(DAY)).toEqual([
      ['SIM', 3, 'SIM: open 1, high 4, low 0.5, close 3'],
      ['sma', 2, 'sma: 2'],
      ['ema', 2.5, 'ema: 2.5'],
    ]);
    // A line without a point at the time, and a hidden series, say nothing
    expect(at(2 * DAY, ['SIM'])).toEqual([['ema', 3.5, 'ema: 3.5']]);

    expect(spokenAt(DAY, false, valuesAt(data, secondOf(DAY), secondOf, new Set(['SIM', 'ema'])))).toBe(
      `${writeTime(DAY, true)}. sma: 2`
    );
    expect(spokenAt(DAY + 3_600_000, true, [])).toBe(writeTime(DAY + 3_600_000, false));
  });
});
