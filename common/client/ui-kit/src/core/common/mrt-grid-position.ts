// Where a mantine-react-table's rows and cells sit in the whole table, for assistive technology.
// A table that draws only the rows, or the columns, in view would otherwise read as only those:
// a screen reader would count the drawn rows as the table's, and number them by their place on
// screen. mantine-react-table sets none of these itself.
import type {
  MRT_Column,
  MRT_RowData,
  MRT_TableInstance,
} from 'mantine-react-table-open';

/**
 * The table's size: the rows it shows with its header's, and its visible columns. A table with no
 * rows shows one, which says so
 */
export function mrtTableSize<TData extends MRT_RowData>(
  table: MRT_TableInstance<TData>
) {
  return {
    'aria-rowcount':
      table.getHeaderGroups().length +
      Math.max(table.getRowModel().rows.length, 1),
    'aria-colcount': table.getVisibleLeafColumns().length,
  };
}

/** A header row's place, counted from 1: the header's rows come first */
export function mrtHeadRowIndex(headerIndex: number) {
  return { 'aria-rowindex': headerIndex + 1 };
}

/**
 * A body row's place, counted from 1, from its index among the rows the table shows, which
 * mantine-react-table hands its row props as `renderedRowIndex`, also when it draws only some
 */
export function mrtBodyRowIndex<TData extends MRT_RowData>(
  table: MRT_TableInstance<TData>,
  renderedRowIndex: number | undefined
) {
  return {
    'aria-rowindex':
      table.getHeaderGroups().length + (renderedRowIndex ?? 0) + 1,
  };
}

/** A header's or a cell's column, counted from 1 among the visible columns */
export function mrtColIndex<TData extends MRT_RowData>(
  column: MRT_Column<TData>
) {
  const index = column.getIndex();
  return index < 0 ? {} : { 'aria-colindex': index + 1 };
}
