import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import type { RowSelectionOptions } from 'ag-grid-community';

import type { TableVizWidgetProps } from '../config.ts';

/**
 * The grid's rows: each holds its data row's index as `__rowIdx`, the grid's id of the row, and
 * each cell by its column's index. A table with no columns has no rows, which the grid shows as
 * such: with no rows at all, it would show that it's loading.
 */
export function tableRows(table: TableType): Record<string, unknown>[] {
  return (table[0]?.values ?? []).map((_, rowIdx) => {
    const row: Record<string, unknown> = { __rowIdx: rowIdx.toString() };
    table.forEach((col, colIdx) => {
      row[colIdx] = col.values[rowIdx];
    });
    return row;
  });
}

/** The grid's row selection for the Selection Mode setting: one row, or several */
export function rowSelectionOptions(
  selectionMode: TableVizWidgetProps['settings']['Selection Mode']
): RowSelectionOptions {
  let mode: RowSelectionOptions['mode'];

  switch (selectionMode) {
    case 'single-row':
      mode = 'singleRow';
      break;
    case 'multiple-rows':
      mode = 'multiRow';
      break;
    // The modes that select cells or columns, and none, still let the grid select one row
    default:
      mode = 'singleRow';
  }

  return {
    mode,
  };
}

/**
 * The ids of the rows the Selected Coordinates output holds, which the grid selects once it has
 * drawn its first rows: each range that spans one row.
 */
export function selectedRowIds(
  outputs: Partial<TableVizWidgetProps['outputs']> | undefined
): string[] {
  const starts = outputs?.['Selected Coordinates']?.[0]?.values as number[];
  const ends = outputs?.['Selected Coordinates']?.[2]?.values as number[];

  return (starts || [])
    .map((r, i) => (r === ends[i] ? String(r) : null))
    .filter((x): x is string => x !== null);
}
