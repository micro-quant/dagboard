// The Table Creator's shapes: its columns, its rows, and the options that say what its user may
// change in it
import type { ScalarType } from '@microquant/model/dashboards/types/LatestWidgetConfig';

export interface TableCreatorState {
  data: TableDataState[];
  columns: ColumnState[];
}

/** A preset of column options, for the kind of value the table holds */
export type TableVariant = 'default' | 'series' | 'data-frame' | 'time-series';

/** The options a column may set for itself, over the table's */
interface IndividualTableCreatorColumnOptions {
  enableRemoveColumn?: boolean;
  enableChangeColumnName?: boolean;
  enableChangeColumnIsIndex?: boolean;
  enableColumnDnD?: boolean;
}

/** The options only the table sets */
export interface GlobalTableCreatorColumnOptions {
  enableAddColumn?: boolean;
  requireUniqueIndexes?: boolean;
  enableChangeIndexColumnDataType?: boolean;
  enableChangeValueColumnDataType?: boolean;
  enableColumnResizing?: boolean;
  maxIndexColumns?: number;
  minIndexColumns?: number;
  maxValueColumns?: number;
  minValueColumns?: number;
  firstValueColForcedDataType?: ColumnState['dataType'];
  showTableHeaderIcons?: boolean;
}

export interface TableCreatorColumnOptions
  extends
    IndividualTableCreatorColumnOptions,
    GlobalTableCreatorColumnOptions {}

export type ColumnState = {
  name: string;
  dataType: ScalarType;
  isIndex?: boolean;
  id: string;
  options?: IndividualTableCreatorColumnOptions;
};

export type TableCellValueType =
  string | number | Date | null | undefined | boolean;

export type TableDataState = Record<string, TableCellValueType>;
