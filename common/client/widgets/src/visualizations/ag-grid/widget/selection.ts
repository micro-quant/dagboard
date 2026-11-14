import type {
  AnyColumnType,
  TableType,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';

import type { CoordinateRange } from '../../../shared/custom/CustomTableWidget.tsx';
import {
  coordinatesOf,
  selectedValuesOf,
} from '../../../shared/utils/table-selection.ts';
import type { TableVizWidgetProps } from '../config.ts';

/** The outputs a selection sends: its values, and its ranges as a table of coordinates */
export interface SelectionOutputs {
  'Selected Coordinates': TableType;
  'Selected Values': TableType;
}

/** The range over the whole of the row that a grid's row id names: its data row's index */
function wholeRow(table: TableType, rowId: string): CoordinateRange {
  const rowIndex = Number(rowId);
  return {
    startRow: rowIndex,
    endRow: rowIndex,
    startCol: 0,
    endCol: table.length - 1,
  };
}

/**
 * What the grid's selected rows send, as `selectionMode` reads them: each row is a range over the
 * whole row, the Selected Coordinates hold the ranges, and the Selected Values the table's cells
 * they cover, as the other table widgets send them (`selectedValuesOf`).
 *
 * With no row selected, a row mode's Selected Values are the table's columns with no rows, rather
 * than no columns.
 */
export function rowSelectionOutputs(
  table: TableType,
  selectionMode: TableVizWidgetProps['settings']['Selection Mode'],
  selectedIds: string[]
): SelectionOutputs {
  const ranges = selectedIds.map((rowId) => wholeRow(table, rowId));
  const noRows =
    ranges.length === 0 &&
    (selectionMode === 'single-row' || selectionMode === 'multiple-rows');
  return {
    'Selected Coordinates': coordinatesOf(ranges),
    'Selected Values': noRows
      ? table.map((col) => ({ ...col, values: [] }) as AnyColumnType)
      : selectedValuesOf(table, selectionMode, ranges),
  };
}
