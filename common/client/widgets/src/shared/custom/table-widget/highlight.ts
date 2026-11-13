import type {
  AnyColumnType,
  TableType,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';

import type { TableClasses } from './table-styles.ts';
import type {
  Cell,
  CoordinateRange,
  Hover,
  SelectionType,
} from './table-types.ts';

/** How a hovered cell lights up: as a header does, or as a body cell does */
export type CellHighlight = 'title' | 'cell';

/** Whether a cell is in any of the ranges */
export function inAnyRange(
  ranges: CoordinateRange[] | undefined,
  rowIdx: number,
  colIdx: number
): boolean {
  return !!ranges?.some(
    (coord) =>
      rowIdx >= coord.startRow &&
      rowIdx <= coord.endRow &&
      colIdx >= coord.startCol &&
      colIdx <= coord.endCol
  );
}

/**
 * Whether a header is selected, which it is where its whole column is, as a click on it
 * selects; undefined in the modes where a header selects nothing, or with no ranges
 */
export function headerSelected(
  selectionType: SelectionType,
  ranges: CoordinateRange[] | undefined,
  colIdx: number,
  rowCount: number
): boolean | undefined {
  if (selectionType !== 'default' && selectionType !== 'column') {
    return undefined;
  }
  return ranges?.some(
    (coord) =>
      coord.startRow <= 0 &&
      coord.endRow >= rowCount - 1 &&
      colIdx >= coord.startCol &&
      colIdx <= coord.endCol
  );
}

/** Whether a header lights up for what the pointer is on, for the Selection Mode */
export function headerHovered(
  hover: Hover | null,
  selectionType: SelectionType,
  table: TableType,
  col: AnyColumnType,
  colIdx: number
): boolean {
  if (hover === null || hover.colIdx === null) return false;
  switch (selectionType) {
    case 'default':
      // Its own column's header or, on an index column, every header
      return (
        (hover.colIdx === colIdx && hover.rowIdx === null) ||
        !!table[hover.colIdx]?.isIndex
      );
    case 'column':
      // Any cell of its column, unless it's an index column
      return hover.colIdx === colIdx && !col.isIndex;
    // In the cell, range and row modes, a header doesn't light up
    default:
      return false;
  }
}

/**
 * How a body cell lights up for what the pointer is on, for the Selection Mode, or undefined
 * when it doesn't. In the range mode, a pressed cell spans the range to the hovered one.
 */
export function cellHovered(
  hover: Hover | null,
  selectionType: SelectionType,
  table: TableType,
  col: AnyColumnType,
  cell: Cell,
  pressed: Cell | null
): CellHighlight | undefined {
  if (hover === null) return undefined;
  const { rowIdx, colIdx } = cell;
  // An index cell lights up as a header does
  const asColumn: CellHighlight = col.isIndex ? 'title' : 'cell';
  switch (selectionType) {
    case 'default':
      if (
        // The cell itself
        (hover.colIdx === colIdx && hover.rowIdx === rowIdx) ||
        // Its row's index
        (hover.colIdx === null && hover.rowIdx === rowIdx) ||
        // Its column's header
        (hover.colIdx === colIdx && hover.rowIdx === null) ||
        // An index column's header
        (hover.rowIdx === null &&
          hover.colIdx !== null &&
          table[hover.colIdx]?.isIndex)
      ) {
        return asColumn;
      }
      return undefined;
    case 'cell':
      return hover.colIdx === colIdx && hover.rowIdx === rowIdx
        ? 'cell'
        : undefined;
    case 'range': {
      if (hover.colIdx === null) return undefined;
      let startRow = hover.rowIdx!;
      let endRow = hover.rowIdx!;
      let startCol = hover.colIdx;
      let endCol = hover.colIdx;
      if (pressed != null) {
        startRow = Math.min(startRow, pressed.rowIdx);
        endRow = Math.max(endRow, pressed.rowIdx);
        startCol = Math.min(startCol, pressed.colIdx);
        endCol = Math.max(endCol, pressed.colIdx);
      }
      return rowIdx >= startRow &&
        rowIdx <= endRow &&
        colIdx >= startCol &&
        colIdx <= endCol
        ? 'cell'
        : undefined;
    }
    case 'column':
      // Any cell of its column, unless it's an index column
      return hover.colIdx === colIdx && !col.isIndex ? 'cell' : undefined;
    case 'row':
      // Any cell of its row
      return hover.rowIdx === rowIdx ? asColumn : undefined;
  }
}

/** The classes of a selected cell, for the Selection Mode: a column's marks its ends too */
export function selectedClasses(
  classes: Pick<
    TableClasses,
    'selectedCell' | 'selectedColumnCell' | 'selectedRowCell'
  >,
  selectionType: SelectionType,
  rowIdx: number,
  rowCount: number
): string[] {
  switch (selectionType) {
    case 'cell':
    case 'default':
    case 'range':
      return [classes.selectedCell];
    case 'column':
      if (rowIdx === 0) return [classes.selectedColumnCell, 'first-cell'];
      if (rowIdx === rowCount - 1) {
        return [classes.selectedColumnCell, 'last-cell'];
      }
      return [classes.selectedColumnCell];
    case 'row':
      return [classes.selectedRowCell];
  }
}
