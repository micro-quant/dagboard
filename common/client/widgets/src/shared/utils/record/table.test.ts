import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { describe, expect, it } from 'vitest';

import { recordTable, rowCount, tableRow } from './table.ts';

describe("a record's one-row table", () => {
  it("counts a table's rows by its longest column", () => {
    const table: TableType = [
      { name: 'a', type: 'int', values: [1] },
      { name: 'b', type: 'int', values: [1, 2, 3] },
    ];
    expect(rowCount(table)).toBe(3);
    expect(rowCount(null)).toBe(0);
    expect(tableRow(table, 2)).toEqual([
      { name: 'a', type: 'int', values: [null] },
      { name: 'b', type: 'int', values: [3] },
    ]);
  });

  it('writes a number that is not finite as a null', () => {
    expect(
      recordTable([{ name: 'n', type: 'number' }], { n: Infinity })
    ).toEqual([{ name: 'n', type: 'float', values: [null] }]);
  });
});
