import { useRef } from 'react';
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import {
  useMantineReactTable,
  type MRT_ExpandedState,
  type MRT_Localization,
  type MRT_Updater,
} from 'mantine-react-table-open';

import {
  mrtBodyRowIndex,
  mrtColIndex,
  mrtHeadRowIndex,
  mrtTableSize,
} from '@microquant/ui-kit/core/common/mrt-grid-position.ts';

import type { useTableSurface } from '../../shared/table-surface.ts';
import type { selectableRowProps } from './row-props.ts';
import type { DrillDownRow } from './rows.ts';
import type { useColumns } from './useColumns.tsx';
import { expandCell, GroupedByBar } from './views.tsx';

/**
 * The mantine-react-table instance that draws the rows virtually, grouped by `grouping` with the
 * `expanded` groups open, unsorted and unpaged, with a filter for each column, on the surface the
 * table widgets share.
 */
export function useDrillDownTable({
  columns,
  data,
  localization,
  rowProps,
  table,
  columnFormats,
  grouping,
  expanded,
  onExpandedChange,
  surface,
  labelledBy,
}: {
  columns: ReturnType<typeof useColumns>;
  data: DrillDownRow[];
  localization: Partial<MRT_Localization>;
  rowProps: ReturnType<typeof selectableRowProps>;
  /** The table the widget draws, whose columns' formats show a group's value. */
  table: TableType;
  columnFormats: Record<string, string>;
  grouping: string[];
  expanded: MRT_ExpandedState;
  onExpandedChange: (updater: MRT_Updater<MRT_ExpandedState>) => void;
  surface: ReturnType<typeof useTableSurface>;
  /** The id of the widget's title, which names the table */
  labelledBy: string | undefined;
}) {
  const tableContainerRef = useRef<HTMLDivElement>(null);

  return useMantineReactTable({
    columns: columns,
    data: data,
    enablePagination: false,
    enableRowVirtualization: true,
    enableDensityToggle: false,
    enableColumnOrdering: false,
    enableGrouping: true,
    enableStickyHeader: true,
    enableColumnResizing: false,
    enableColumnFilters: true,
    enableColumnActions: false,
    enableColumnDragging: false,
    enableSorting: false,
    enableHiding: false,
    enableGlobalFilter: false,
    enableFullScreenToggle: false,
    enableTopToolbar: true,
    enableBottomToolbar: false,
    localization,
    // It draws only the rows in view, so it tells assistive technology its size and where each
    // drawn row and cell sits in it
    mantineTableBodyRowProps: (args) => ({
      ...rowProps(args),
      ...mrtBodyRowIndex(args.table, args.renderedRowIndex),
    }),
    mantineTableHeadRowProps: ({ headerGroup }) =>
      mrtHeadRowIndex(headerGroup.depth),
    mantineTableBodyCellProps: ({ column }) => mrtColIndex(column),
    groupedColumnMode: 'remove',
    // A group's row shows its value as the report prints it, a date as its day, where the
    // table's own would show its key
    displayColumnDefOptions: {
      'mrt-row-expand': {
        Cell: ({ row, table: mrtTable }) =>
          expandCell(row, mrtTable, table, columnFormats),
      },
    },
    defaultColumn: {
      // the below value is needed b/c the library currently doesn't support any configuration when groupedColumnMode is 'remove'
      // see: https://github.com/KevinVandy/mantine-react-table/blob/07ee2ef02e1e2c33cd61888909574908d8554b75/packages/mantine-react-table/src/hooks/display-columns/getMRT_RowExpandColumnDef.tsx#L83
      size: 400,
    },
    initialState: {
      density: 'xs',
    },
    // The grouping is the brick's Group By setting, so the bar names it with no × on its chips,
    // whose ungrouping the table would ignore
    renderToolbarAlertBannerContent: ({ table }) => (
      <GroupedByBar table={table} />
    ),
    // The bar is a Mantine Alert, role="alert" unless told otherwise, which a screen reader says
    // at once, cutting in, as the table shows. It holds a setting that doesn't change on screen,
    // so it is plain text, read in its place before the table
    mantineToolbarAlertBannerProps: { role: 'none' },
    // The table names its expand buttons "Expand" and "Expand all" whether they open or close,
    // with no state, which only their tooltips tell on hover: each exposes whether it's open and
    // is named for what a click does. A data row's button, which expands nothing, has no state
    mantineExpandButtonProps: ({ row, table: mrtTable }) => {
      if (!row.getCanExpand()) return {};
      const open = row.getIsExpanded();
      const { collapse, expand } = mrtTable.options.localization;
      return { 'aria-expanded': open, 'aria-label': open ? collapse : expand };
    },
    mantineExpandAllButtonProps: ({ table: mrtTable }) => {
      const open = mrtTable.getIsAllRowsExpanded();
      const { collapseAll, expandAll } = mrtTable.options.localization;
      return {
        'aria-expanded': open,
        'aria-label': open ? collapseAll : expandAll,
      };
    },
    state: {
      grouping,
      expanded,
    },
    onExpandedChange,
    mantineTableContainerProps: {
      ref: tableContainerRef,
      sx: { height: '100%' },
    },
    // On the surface the table widgets share, rather than the page's colour: its rows,
    // striped as the Table's are, and its header. Selected rows draw over it
    mantinePaperProps: {
      sx: { height: '100%' },
      style: {
        '--mrt-base-background-color': surface.row,
        '--mrt-striped-row-background-color': surface.stripedRow,
        '--mrt-row-hover-background-color': surface.hoveredRow,
        '--mrt-striped-row-hover-background-color': surface.hoveredRow,
        '--table-border-color': surface.border,
      },
    },
    mantineTableProps: ({ table }) => ({
      striped: 'even',
      'aria-labelledby': labelledBy,
      ...mrtTableSize(table),
    }),
    mantineTableHeadCellProps: ({ column }) => ({
      style: { backgroundColor: surface.header },
      ...mrtColIndex(column),
    }),
  });
}
