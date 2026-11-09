// A widget's values as the pictures read them: columns of numbers, with null for each that's
// missing, and the reductions that fit a long series into a small picture.

import type { ArrayJson, DataFrameJson, DimensionJson, SeriesJson, ValueJson } from '@microquant/contracts/shared/wire_types';

export interface Column {
  name: string;
  values: (number | null)[];
  /** Whether it holds floats, rather than ints. */
  floats: boolean;
}

/** An array's numbers, with null for each that's missing: masked, NaN or infinite. Undefined for an array of anything else. */
export function numbers(array: ArrayJson | undefined): (number | null)[] | undefined {
  const items: (number | string)[] | undefined = array?.doubles?.items ?? array?.floats?.items ?? array?.ints?.items;
  if (items === undefined) {
    return undefined;
  }
  const masked = array!.masked ?? {};
  return items.map((item, i) => {
    const n = Number(item);
    return i in masked || !Number.isFinite(n) ? null : n;
  });
}

export const sizeOf = (dimension: DimensionJson): number => {
  const values = dimension.values;
  const items: unknown[] = values?.strings?.items ?? values?.timestamps?.items ?? values?.ints?.items ?? values?.doubles?.items ?? values?.floats?.items ?? [];
  return dimension.size || items.length;
};

/** A value's columns: a series', or a dataframe's. */
export function columnsOf(value: ValueJson): Column[] {
  return value.series ? seriesColumns(value.series) : value.dataframe ? frameColumns(value.dataframe) : [];
}

/**
 * A series' columns: its values, or one column for each label of its last dimension when it has
 * two or more, since the values run through the last dimension fastest. None for a sparse series.
 */
export function seriesColumns(series: SeriesJson): Column[] {
  const values = numbers(series.values);
  if (values === undefined || (series.sparse ?? []).length > 0) {
    return [];
  }
  const floats = series.values?.ints === undefined;
  const dimensions = series.index?.dimensions ?? [];
  const last = dimensions.length > 1 ? dimensions[dimensions.length - 1]! : undefined;
  const width = last === undefined ? 1 : sizeOf(last);
  if (width <= 1 || values.length % width !== 0) {
    return [{ name: '', values, floats }];
  }
  const names = last?.values?.strings?.items ?? [];
  return Array.from({ length: width }, (_, j) => ({ name: names[j] ?? '', values: values.filter((_, i) => i % width === j), floats }));
}

/** A dataframe's columns of numbers, by name. None for a sparse one. */
export function frameColumns(frame: DataFrameJson): Column[] {
  if ((frame.sparse ?? []).some(({ items = [] }) => items.length > 0)) {
    return [];
  }
  const names = frame.colsIndex?.dimensions?.[0]?.values?.strings?.items ?? [];
  return (frame.arrays ?? []).flatMap((array, i) => {
    const values = numbers(array);
    return values === undefined ? [] : [{ name: names[i] ?? '', values, floats: array.ints === undefined }];
  });
}

export const present = (values: (number | null)[]): number[] => values.filter((value): value is number => value !== null);

export const mean = (values: number[]): number | null => (values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length);

/** The `i`th of `count` runs of `items` that follow each other, of about the same length. */
export const run = <T>(items: T[], i: number, count: number): T[] => items.slice(Math.floor((i * items.length) / count), Math.floor(((i + 1) * items.length) / count));

/** `values` in at most `max` buckets of consecutive values, each with what `reduce` makes of its numbers. */
export function buckets<T>(values: T[], max: number, reduce: (bucket: T[]) => number | null): (number | null)[] {
  const count = Math.min(max, values.length);
  return Array.from({ length: count }, (_, b) => reduce(run(values, b, count)));
}

export const means = (values: (number | null)[], max: number) => buckets(values, max, (bucket) => mean(present(bucket)));

/**
 * The lowest and the highest of `values`, or undefined when it has none.
 * A loop, as Math.min(...values) overflows the stack on a long series.
 */
export function extent(values: (number | null)[]): [number, number] | undefined {
  let range: [number, number] | undefined;
  for (const value of present(values)) {
    if (range === undefined) {
      range = [value, value];
    } else if (value < range[0]) {
      range[0] = value;
    } else if (value > range[1]) {
      range[1] = value;
    }
  }
  return range;
}
