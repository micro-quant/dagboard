// What the user may change in a table: each variant's column options, and those options resolved
// for a table's columns, with what the counts of index and value columns still allow
import { merge } from 'lodash-es';

import type {
  ColumnState,
  GlobalTableCreatorColumnOptions,
  TableCreatorColumnOptions,
  TableVariant,
} from './table-types.ts';

type VariantColumnOptions = Omit<
  Required<TableCreatorColumnOptions>,
  'firstValueColForcedDataType'
>;

const DEFAULT_COLUMN_OPTIONS: VariantColumnOptions = {
  enableAddColumn: true,
  enableRemoveColumn: true,
  enableChangeIndexColumnDataType: true,
  enableChangeValueColumnDataType: true,
  enableChangeColumnName: true,
  enableChangeColumnIsIndex: true,
  enableColumnDnD: true,
  enableColumnResizing: true,
  requireUniqueIndexes: false,
  maxIndexColumns: Infinity,
  minIndexColumns: 0,
  maxValueColumns: Infinity,
  minValueColumns: 0,
  showTableHeaderIcons: true,
};

const VARIANT_COLUMN_OPTIONS: Record<TableVariant, VariantColumnOptions> = {
  default: {
    ...DEFAULT_COLUMN_OPTIONS,
  },
  series: {
    ...DEFAULT_COLUMN_OPTIONS,
    enableChangeValueColumnDataType: false,
    requireUniqueIndexes: true,
    maxValueColumns: 1,
    minValueColumns: 1,
    showTableHeaderIcons: false,
  },
  'data-frame': {
    ...DEFAULT_COLUMN_OPTIONS,
    requireUniqueIndexes: true,
    minValueColumns: 1,
  },
  'time-series': {
    ...DEFAULT_COLUMN_OPTIONS,
    enableChangeValueColumnDataType: false,
    requireUniqueIndexes: true,
    maxValueColumns: 1,
    minValueColumns: 1,
    enableAddColumn: false,
    enableRemoveColumn: false,
    enableChangeIndexColumnDataType: false,
    enableChangeColumnName: false,
    enableChangeColumnIsIndex: false,
    enableColumnDnD: false,
    enableColumnResizing: false,
    maxIndexColumns: 2,
    minIndexColumns: 2,
    showTableHeaderIcons: false,
  },
};

/** The table's own options, each set: the variant's, under those the table was given */
type TableOptions = Omit<
  Required<GlobalTableCreatorColumnOptions>,
  'firstValueColForcedDataType'
> &
  Pick<GlobalTableCreatorColumnOptions, 'firstValueColForcedDataType'>;

/** What the counts of index and value columns allow, within their minimums and maximums */
export interface ColumnLimits {
  canAddIndexColumn: boolean;
  canRemoveIndexColumn: boolean;
  canAddValueColumn: boolean;
  canRemoveValueColumn: boolean;
}

interface ResolvedColumnOptions {
  /** Each column's options, by its id: the variant's, then the table's, then the column's own */
  byColumn: Record<string, TableCreatorColumnOptions | undefined>;
  table: TableOptions;
  limits: ColumnLimits;
  /** Whether Add Column shows: it's enabled, and an index or a value column may be added */
  canAddColumn: boolean;
}

export function resolveColumnOptions(
  columns: ColumnState[],
  variant: TableVariant,
  columnOptions: TableCreatorColumnOptions | undefined
): ResolvedColumnOptions {
  const byColumn = columns.reduce(
    (acc, col) => {
      acc[col.id] = merge(
        {},
        VARIANT_COLUMN_OPTIONS[variant],
        columnOptions,
        col.options
      );
      return acc;
    },
    {} as Record<string, TableCreatorColumnOptions | undefined>
  );

  const table: TableOptions = merge(
    {},
    VARIANT_COLUMN_OPTIONS[variant],
    columnOptions
  );

  const numIndexColumns = columns.filter((col) => col.isIndex).length;
  const numValueColumns = columns.filter((col) => !col.isIndex).length;
  const limits: ColumnLimits = {
    canAddIndexColumn: numIndexColumns < table.maxIndexColumns,
    canRemoveIndexColumn: numIndexColumns > table.minIndexColumns,
    canAddValueColumn: numValueColumns < table.maxValueColumns,
    canRemoveValueColumn: numValueColumns > table.minValueColumns,
  };

  return {
    byColumn,
    table,
    limits,
    canAddColumn:
      (limits.canAddIndexColumn || limits.canAddValueColumn) &&
      table.enableAddColumn,
  };
}
