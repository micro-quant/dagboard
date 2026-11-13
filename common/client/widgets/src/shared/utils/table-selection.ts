import type {
  AnyColumnType,
  TableType,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { isEqual } from 'lodash-es';
import { useEffect } from 'react';

import type { CoordinateRange } from '../custom/CustomTableWidget.tsx';
import { useSelectionReset } from '../view-state.ts';

/** The outputs a table widget sends its selection as: the selected cells' values, and where they are. */
export const TABLE_SELECTION_OUTPUTS = [
  'Selected Values',
  'Selected Coordinates',
] as const;

/** A table widget's selection outputs. */
export interface TableSelection {
  'Selected Values': TableType;
  'Selected Coordinates': TableType;
}

/**
 * A table widget's outputs with nothing selected: the table's columns without rows, and no
 * coordinates.
 */
export function emptyTableSelection(table: TableType): TableSelection {
  return {
    'Selected Values': table.map(
      (col) =>
        ({
          type: col.type,
          name: col.name,
          values: [],
          isIndex: col.isIndex,
        }) as TableType[number]
    ),
    'Selected Coordinates': [
      { type: 'int', name: 'Start Row', values: [] },
      { type: 'int', name: 'Start Col', values: [] },
      { type: 'int', name: 'End Row', values: [] },
      { type: 'int', name: 'End Col', values: [] },
    ],
  };
}

/**
 * Lets the dagboard clear a table widget's selection, its values and the cells it highlights
 * together, with `clear`, so that a click on those cells afterwards selects them again.
 */
export function useTableSelectionReset(clear: () => void): void {
  useSelectionReset(clear, TABLE_SELECTION_OUTPUTS);
}

/** The ranges a table widget's Selected Coordinates hold. */
export function rangesOf(coordinates: TableType | undefined): CoordinateRange[] {
  const byName = new Map((coordinates ?? []).map((col) => [col.name, col]));
  const at = (name: string, i: number) =>
    byName.get(name)!.values[i] as number;
  if (
    !['Start Row', 'Start Col', 'End Row', 'End Col'].every((name) =>
      byName.has(name)
    )
  )
    return [];
  return byName.get('Start Row')!.values.map((_, i) => ({
    startRow: at('Start Row', i),
    startCol: at('Start Col', i),
    endRow: at('End Row', i),
    endCol: at('End Col', i),
  }));
}

/** The Selected Coordinates that hold `ranges`. */
export function coordinatesOf(ranges: CoordinateRange[]): TableType {
  return [
    { type: 'int', name: 'Start Row', values: ranges.map((r) => r.startRow) },
    { type: 'int', name: 'Start Col', values: ranges.map((r) => r.startCol) },
    { type: 'int', name: 'End Row', values: ranges.map((r) => r.endRow) },
    { type: 'int', name: 'End Col', values: ranges.map((r) => r.endCol) },
  ];
}

/**
 * The values of `table` that `ranges` select in a Selection Mode, as a table widget sends them:
 * - a cell or a range: the rows the ranges span, in the index columns and the columns they span;
 * - columns: the index columns and the columns the ranges span, whole;
 * - rows: the rows the ranges span, in every column.
 * Rows go in the table's order. No columns at all when nothing is selected.
 */
export function selectedValuesOf(
  table: TableType,
  selectionMode: string | null | undefined,
  ranges: CoordinateRange[]
): TableType {
  const rowSet = new Set<number>();
  const colSet = new Set<number>();
  ranges.forEach((range) => {
    for (let i = range.startRow; i <= range.endRow; i++) rowSet.add(i);
    for (let i = range.startCol; i <= range.endCol; i++) colSet.add(i);
  });
  const rows = [...rowSet].sort((a, b) => a - b);
  const atRows = (col: AnyColumnType) =>
    ({ ...col, values: rows.map((row) => col.values[row]) }) as AnyColumnType;
  switch (selectionMode) {
    case 'cell':
    case 'range':
      return colSet.size === 0
        ? []
        : table.flatMap((col, i) =>
            col.isIndex || colSet.has(i) ? [atRows(col)] : []
          );
    case 'single-col':
    case 'multiple-cols':
      return colSet.size === 0
        ? []
        : table.filter((col, i) => col.isIndex || colSet.has(i));
    case 'single-row':
    case 'multiple-rows':
      return rowSet.size === 0 ? [] : table.map(atRows);
    // No Selection Mode, or one that selects no values
    default:
      return [];
  }
}

/**
 * The ranges within `table`: a range past its last row or column is dropped, and one that runs past
 * them ends at them.
 */
export function rangesWithin(
  table: TableType,
  ranges: CoordinateRange[]
): CoordinateRange[] {
  const rows = table[0]?.values.length ?? 0;
  const cols = table.length;
  return ranges
    .filter((range) => range.startRow < rows && range.startCol < cols)
    .map((range) => ({
      ...range,
      endRow: Math.min(range.endRow, rows - 1),
      endCol: Math.min(range.endCol, cols - 1),
    }));
}

// Whether two selections hold the same columns and values, whatever else their columns carry, as
// a selection read back from a saved dagboard may
const sameValues = (a: TableType, b: TableType): boolean =>
  a.length === b.length &&
  a.every(
    (col, i) => col.name === b[i]!.name && isEqual(col.values, b[i]!.values)
  );

/**
 * Keeps a table widget's selection on its data: when the table it draws has other values than its
 * Selected Values were taken from, such as after a refresh or an input upstream, it sends the
 * values its highlighted cells now hold, so the bricks that read them compute from what it shows.
 * Cells the new table no longer has are dropped. It sends nothing while they are the same, so
 * drawing the same table again starts no run.
 */
export function useSelectionFollowsTable(
  table: TableType,
  selectionMode: string | null | undefined,
  outputs: Partial<TableSelection>,
  onWidgetUpdate: ((outputs: TableSelection) => void) | undefined
): void {
  useEffect(() => {
    const ranges = rangesOf(outputs['Selected Coordinates']);
    if (ranges.length === 0) return;
    const within = rangesWithin(table, ranges);
    const values = selectedValuesOf(table, selectionMode, within);
    if (
      within.length === ranges.length &&
      isEqual(within, ranges) &&
      sameValues(values, outputs['Selected Values'] ?? [])
    )
      return;
    onWidgetUpdate?.({
      ...outputs,
      'Selected Coordinates': coordinatesOf(within),
      'Selected Values':
        within.length === 0 ? emptyTableSelection(table)['Selected Values'] : values,
    });
    // It follows the table: the outputs are read as they are when the table changes, and a new
    // selection is the widget's own to send
  }, [table]);
}
