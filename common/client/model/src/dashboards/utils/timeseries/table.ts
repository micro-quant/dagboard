import { t } from '../../../core/i18n/locale.ts';
import type { AnyColumnType, TableType } from '../../types/LatestWidgetConfig.ts';
import { RenderingError } from '../../types/RenderingError.ts';

// A timeseries is a table with two indexes, `timestamp` (dates) and `id` (each row's series, such
// as "AAPL.close"), and an unnamed column of values

/** The values of a timeseries' columns, row by row. */
export type TimeseriesColumns = {
  timestamps: readonly unknown[];
  ids: readonly unknown[];
  values: readonly unknown[];
};

/** The first column of a table with this name, if there is one. */
export function columnNamed(table: TableType, name: string): AnyColumnType | undefined {
  return table.find((column) => column.name == name);
}

/** A timeseries' `timestamp`, `id` and unnamed columns, or undefined when it lacks one of them. */
export function timeseriesColumns(series: TableType): TimeseriesColumns | undefined {
  const timestamps = columnNamed(series, 'timestamp');
  const ids = columnNamed(series, 'id');
  const values = columnNamed(series, '');
  if (timestamps === undefined || ids === undefined || values === undefined) {
    return undefined;
  }
  return { timestamps: timestamps.values, ids: ids.values, values: values.values };
}

/** The error of a chart given a table that isn't a timeseries. */
export const notATimeseries = () =>
  new RenderingError(
    t('The series needs the indexes timestamp and id, and an unnamed column of values')
  );

/**
 * Whether a chart leaves a value out: it's missing, not a number, or infinite, which no axis or
 * color scale can place, so one such value would leave the chart's scale without a range. NaN and
 * the infinities arrive as the strings 'NaN', 'Infinity' and '-Infinity', as protobuf JSON sends
 * them, so this needs the global isFinite, which reads a string as a number.
 */
export function isMissingNumber(value: unknown): boolean {
  return value == null || !isFinite(value as number);
}

/**
 * A record's values by timestamp, in time order. An object lists the keys that are array indexes
 * first, whatever the order they were added in, so a timestamp from 0 to 2³² - 2, as 1970-01-01's,
 * would come before earlier ones, and a line would go back to it.
 */
export function inTimeOrder<T>(byTimestamp: Record<number, T>): [number, T][] {
  return Object.entries(byTimestamp)
    .map(([timestamp, value]): [number, T] => [Number(timestamp), value])
    .sort(([a], [b]) => a - b);
}

/** A table whose columns of unknown type, other than its indexes, are read as floats. */
export const cleanSeriesData = (table: TableType): TableType =>
  table.map((column) =>
    !column.isIndex && column.type === 'unknown'
      ? ({ ...column, type: 'float' } as unknown as AnyColumnType)
      : column
  );
