import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { describe, expect, it } from 'vitest';
import { rowSelectionOutputs } from './selection.ts';

const TABLE: TableType = [
  { type: 'str', name: 'index', values: ['x', 'y', 'z'], isIndex: true },
  { type: 'int', name: 'n', values: [1, 2, 3] },
];

describe('what a row selection sends', () => {
  it("sends the rows' values in the table's order, and a range over each whole row", () => {
    const outputs = rowSelectionOutputs(TABLE, 'multiple-rows', ['2', '0']);
    expect(outputs['Selected Values']).toEqual([
      { type: 'str', name: 'index', values: ['x', 'z'], isIndex: true },
      { type: 'int', name: 'n', values: [1, 3] },
    ]);
    expect(outputs['Selected Coordinates']).toEqual([
      { type: 'int', name: 'Start Row', values: [2, 0] },
      { type: 'int', name: 'Start Col', values: [0, 0] },
      { type: 'int', name: 'End Row', values: [2, 0] },
      { type: 'int', name: 'End Col', values: [1, 1] },
    ]);
  });

  it('sends empty tables of its columns when no row is selected', () => {
    const outputs = rowSelectionOutputs(TABLE, 'single-row', []);
    expect(outputs['Selected Values']).toEqual([
      { type: 'str', name: 'index', values: [], isIndex: true },
      { type: 'int', name: 'n', values: [] },
    ]);
    expect(
      outputs['Selected Coordinates'].map((column) => column.values)
    ).toEqual([[], [], [], []]);
  });
});
