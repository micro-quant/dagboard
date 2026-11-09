import { t } from '@microquant/model/core/i18n/locale';
import type {
  AnyColumnType,
  ScalarType,
} from '@microquant/model/dashboards/types/LatestWidgetConfig';

import { formatChartNumber } from '../../shared/utils/chart-utils.ts';
import {
  formatColumnValue,
  formatNumber,
} from '../../shared/utils/col-utils.ts';

/** How a group's aggregate shows. */
export interface AggregateOption {
  /** Writes a count. */
  displayFn?: (v: number) => string;
  /**
   * The aggregate is in the column's units, so the column's format shows it, and without one, it
   * shows as the column's cells or, for a number, as `unitsText` writes it.
   */
  inUnits?: boolean;
}

/** The aggregates the Column Aggregations setting can name, by their names. */
export const AGGREGATE_OPTIONS: Record<string, AggregateOption> = {
  sum: { inUnits: true },
  mean: { inUnits: true },
  median: { inUnits: true },
  // A group's smallest and biggest values, each as min and max are
  extent: { inUnits: true },
  count: {
    displayFn: (v: number) => formatNumber(v, '0'),
  },
  min: { inUnits: true },
  max: { inUnits: true },
  uniqueCount: {
    displayFn: (v: number) => formatNumber(v, '0'),
  },
};

/**
 * An aggregate in a column with no format: a number in groups with two decimals, or, where that
 * would read 0.00, as the charts write a small number, such as 0.0012 for a mean of returns; a
 * date, a time or text, from min, max or extent, as the column's cells show it.
 */
function unitsText(col: AnyColumnType, value: unknown): string {
  if (typeof value !== 'number')
    return String(formatColumnValue(col, value, undefined));
  const text = formatNumber(value, '0,0.00');
  return Number.isFinite(value) && value !== 0 && !/[1-9]/.test(text)
    ? formatChartNumber(value)
    : text;
}

/** A cell's value, as min and max compare them */
type Compared = number | string | boolean | Date;

/** A row of a group, as an aggregation function reads it. */
export interface LeafRow {
  getValue: (columnId: string) => unknown;
}

/**
 * A cell as min, max and extent compare it: null for a missing one or NaN, which they skip as
 * pandas does, and a number column's infinities as numbers. A float column holds NaN and the
 * infinities as the text protobuf JSON writes them, 'NaN', 'Infinity' and '-Infinity'
 */
function comparedValue(type: ScalarType, value: unknown): Compared | null {
  if (value === null || value === undefined) return null;
  if (type !== 'int' && type !== 'float') return value as Compared;
  const number = Number(value);
  return Number.isNaN(number) ? null : number;
}

/**
 * A group's smallest and biggest values in a column, or undefined when it has none but missing
 * ones and NaN. TanStack's own keep a first NaN, which no value then replaces, so that the
 * result would depend on where a NaN is in the group
 */
export function groupExtent(
  type: ScalarType,
  leafRows: LeafRow[],
  columnId: string
): [Compared, Compared] | undefined {
  let min: Compared | undefined;
  let max: Compared | undefined;
  for (const row of leafRows) {
    const value = comparedValue(type, row.getValue(columnId));
    if (value === null) continue;
    if (min === undefined || value < min) min = value;
    if (max === undefined || value > max) max = value;
  }
  return min === undefined ? undefined : [min, max!];
}

/**
 * A group's median in a number column, skipping its missing cells and NaN, as pandas does, or
 * undefined when it has none but those. TanStack's own gives none for a group with any value that
 * isn't a number, such as one missing cell or a float column's 'NaN', and sorts a NaN number out of
 * place. Another column has no median
 */
export function groupMedian(
  type: ScalarType,
  leafRows: LeafRow[],
  columnId: string
): number | undefined {
  if (type !== 'int' && type !== 'float') return undefined;
  const numbers: number[] = [];
  for (const row of leafRows) {
    const value = comparedValue(type, row.getValue(columnId));
    if (value !== null) numbers.push(value as number);
  }
  if (numbers.length === 0) return undefined;
  numbers.sort((a, b) => a - b);
  const mid = Math.floor(numbers.length / 2);
  return numbers.length % 2 ? numbers[mid] : (numbers[mid - 1]! + numbers[mid]!) / 2;
}

/** The aggregation functions that skip NaN, in place of TanStack's of the same names */
const EXTENT_AGGREGATIONS: Record<
  string,
  (extent: [Compared, Compared] | undefined) => unknown
> = {
  min: (extent) => extent?.[0],
  max: (extent) => extent?.[1],
  extent: (extent) => extent,
};

/**
 * The aggregation function of a column of `type` for the aggregate `agg`: the table's own, by its
 * name, or, for min, max, extent and median, one that skips NaN.
 */
export function aggregationFn(
  type: ScalarType,
  agg: string
): string | ((columnId: string, leafRows: LeafRow[]) => unknown) {
  if (agg === 'median')
    return (columnId: string, leafRows: LeafRow[]) =>
      groupMedian(type, leafRows, columnId);
  const fromExtent = EXTENT_AGGREGATIONS[agg];
  return fromExtent
    ? (columnId: string, leafRows: LeafRow[]) =>
        fromExtent(groupExtent(type, leafRows, columnId))
    : agg;
}

// A group's aggregate as its cell shows it: in the column's format, when it has one and the
// aggregate is in its units
export function aggregateText(
  col: AnyColumnType,
  agg: string,
  value: unknown,
  format: string | undefined
): string {
  const option = AGGREGATE_OPTIONS[agg]!;
  if (!option.inUnits) {
    return option.displayFn!(value as number);
  }
  const text = (one: unknown) =>
    format ? String(formatColumnValue(col, one, format)) : unitsText(col, one);
  if (agg === 'extent') {
    const [min, max] = value as [unknown, unknown];
    return t('{min} – {max}', { min: text(min), max: text(max) });
  }
  return text(value);
}
