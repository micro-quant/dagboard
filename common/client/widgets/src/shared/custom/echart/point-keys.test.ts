import { describe, expect, it } from 'vitest';

import { keyPoints, movePoint } from './point-keys.ts';

describe('keyPoints', () => {
  it("lists each series' drawn points, less a series or a slice the legend hides", () => {
    const option = {
      series: [
        { type: 'line', name: 'a', data: [[1, 2], [2, null], [3, 4]] },
        { type: 'line', name: 'b', data: [[1, 5]] },
        {
          type: 'pie',
          name: 'shares',
          data: [
            { name: 'x', value: 1 },
            { name: 'y', value: 2 },
            { name: 'z', value: null },
          ],
        },
      ],
    };
    expect(keyPoints(option, new Set())).toEqual([[0, 2], [0], [0, 1]]);
    expect(keyPoints(option, new Set(['b', 'y']))).toEqual([[0, 2], [], [0]]);
  });
});

describe('movePoint', () => {
  const points = [[0, 2, 5], [], [1, 3]];

  it("starts at the first series' first point, and again where its point is gone", () => {
    expect(movePoint(points, undefined, 'ArrowRight')).toEqual({ series: 0, index: 0 });
    expect(movePoint(points, { series: 1, index: 0 }, '')).toEqual({ series: 0, index: 0 });
    expect(movePoint([[], []], undefined, 'ArrowRight')).toBeUndefined();
  });

  it('moves along a series, stopping at its ends, and to its first and last', () => {
    const at = { series: 0, index: 2 };
    expect(movePoint(points, at, 'ArrowRight')).toEqual({ series: 0, index: 5 });
    expect(movePoint(points, at, 'ArrowLeft')).toEqual({ series: 0, index: 0 });
    expect(movePoint(points, { series: 0, index: 5 }, 'ArrowRight')).toEqual({ series: 0, index: 5 });
    expect(movePoint(points, at, 'Home')).toEqual({ series: 0, index: 0 });
    expect(movePoint(points, at, 'End')).toEqual({ series: 0, index: 5 });
  });

  it('moves between the series with points, to the same place or their last', () => {
    expect(movePoint(points, { series: 0, index: 5 }, 'ArrowDown')).toEqual({ series: 2, index: 3 });
    expect(movePoint(points, { series: 2, index: 1 }, 'ArrowUp')).toEqual({ series: 0, index: 0 });
    expect(movePoint(points, { series: 2, index: 1 }, 'ArrowDown')).toEqual({ series: 2, index: 1 });
  });

  it('leaves other keys alone', () => {
    expect(movePoint(points, { series: 0, index: 0 }, 'a')).toBeUndefined();
  });
});
