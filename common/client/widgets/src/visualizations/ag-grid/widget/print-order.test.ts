import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import chroma from 'chroma-js';
import { describe, expect, it } from 'vitest';
import { printedInOrder } from './print-order.ts';

const TABLE: TableType = [
  { type: 'str', name: 'a', values: ['p', 'q'] },
  { type: 'int', name: 'b', values: [1, 2] },
  { type: 'int', name: 'c', values: [3, 4] },
];

describe("the printed table in the grid's order", () => {
  it("takes the grid's columns and rows, and moves the heatmap colours with their columns", () => {
    const red = chroma('red');
    const printed = printedInOrder(
      TABLE,
      { 2: [red, undefined] },
      { rows: [1, 0], columns: [2, 0] }
    );
    expect(printed.table).toEqual([TABLE[2], TABLE[0]]);
    expect(printed.heatmapColors).toEqual({ 0: [red, undefined] });
    expect(printed.rows).toEqual([{ index: 1 }, { index: 0 }]);
  });
});
