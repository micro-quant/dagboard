import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { describe, expect, it } from 'vitest';
import { rowSelectionOptions, selectedRowIds, tableRows } from './rows.ts';

const TABLE: TableType = [
  { type: 'str', name: 'name', values: ['a', 'b'] },
  { type: 'int', name: 'name', values: [1, 2] },
];

describe("the grid's rows", () => {
  it("hold each cell by its column's index, and their own index as the id", () => {
    expect(tableRows(TABLE)).toEqual([
      { __rowIdx: '0', 0: 'a', 1: 1 },
      { __rowIdx: '1', 0: 'b', 1: 2 },
    ]);
  });

  it('are none for a table with no columns', () => {
    expect(tableRows([])).toEqual([]);
  });
});

describe("the grid's row selection", () => {
  it('selects several rows only in Multiple Rows', () => {
    expect(rowSelectionOptions('multiple-rows')).toEqual({ mode: 'multiRow' });
    expect(rowSelectionOptions('single-row')).toEqual({ mode: 'singleRow' });
  });
});

describe('the rows a saved selection selects', () => {
  it('are the ranges that span one row', () => {
    const coordinates: TableType = [
      { type: 'int', name: 'Start Row', values: [0, 2, 5] },
      { type: 'int', name: 'Start Col', values: [0, 0, 0] },
      { type: 'int', name: 'End Row', values: [0, 3, 5] },
      { type: 'int', name: 'End Col', values: [1, 1, 1] },
    ];
    expect(selectedRowIds({ 'Selected Coordinates': coordinates })).toEqual([
      '0',
      '5',
    ]);
  });

  it('are none with no saved selection', () => {
    expect(selectedRowIds(undefined)).toEqual([]);
  });
});
