import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import type { GridApi } from 'ag-grid-community';
import type { Color } from 'chroma-js';

/** What the grid shows: its rows after its filter and sort, and its displayed columns, in order. */
export interface GridOrder {
  /** The table's row of each row shown */
  rows: number[];
  /** The table's column of each column shown */
  columns: number[];
}

/** The rows and columns `api`'s grid shows, as the table's indexes. */
export function gridOrder(api: GridApi): GridOrder {
  const rows: number[] = [];
  api.forEachNodeAfterFilterAndSort((node) => {
    if (node.data) rows.push(Number(node.data.__rowIdx));
  });
  const columns = api
    .getAllDisplayedColumns()
    .map((column) => column.getColDef().context as number)
    .filter((colIdx) => colIdx !== undefined);
  return { rows, columns };
}

/**
 * The table as a print shows it in the grid's `order`: its columns in the grid's order, with their
 * heatmap colours, and its rows in the grid's, as PrintTable takes them.
 */
export function printedInOrder(
  table: TableType,
  heatmapColors: Record<number, (Color | undefined)[]>,
  order: GridOrder
) {
  return {
    table: order.columns.map((colIdx) => table[colIdx]!),
    heatmapColors: Object.fromEntries(
      order.columns.flatMap((colIdx, i) =>
        heatmapColors[colIdx] ? [[i, heatmapColors[colIdx]]] : []
      )
    ),
    rows: order.rows.map((index) => ({ index })),
  };
}
