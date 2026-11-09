import type { DimensionJson } from '@microquant/contracts/shared/wire_types';

import { timestampToNumber } from '../../date-utils.ts';
import { rangeLabels } from './from-dimensions.ts';
import { floatItems, floatsOf, unmask } from './wire-arrays.ts';

/**
 * A dimension's labels as text, of any type the wire holds them in: a pivot's years, dates or
 * bools are labels too. A level sent with its size alone is labelled 0, 1, …, as pandas labels a
 * RangeIndex. The text doesn't depend on the locale, since a widget's settings keep a column by
 * its name: a time is written as pandas writes it, in UTC, and a day at midnight as the day alone.
 */
function dimensionLabels(dimension: DimensionJson): string[] {
  const values = dimension.values;
  const text = (items: unknown[], label: (item: never) => string) =>
    unmask(values!, items).map((item) => (item === null ? '' : label(item as never)));
  if (values == undefined) {
    return rangeLabels(dimension.size ?? 0).map(String);
  } else if (values.strings != undefined) {
    return text(values.strings.items ?? [], (it: string) => it);
  } else if (values.ints != undefined) {
    return text(values.ints.items ?? [], (it: string | number) => `${it}`);
  } else if (floatsOf(values) != undefined) {
    return text(floatItems(floatsOf(values)!) ?? [], (it: number) => `${it}`);
  } else if (values.bools != undefined) {
    return text(values.bools.items ?? [], (it: boolean) => (it ? 'True' : 'False'));
  } else if (values.timestamps != undefined) {
    return text(values.timestamps.items ?? [], (it: string) => timeLabel(timestampToNumber(it)));
  }
  throw new Error(`Unsupported dimension type: ${JSON.stringify(dimension)}`);
}

function timeLabel(time: number): string {
  const day = new Date(time).toISOString().slice(0, 10);
  if (time % 86_400_000 === 0) {
    return day;
  }
  return `${day} ${new Date(time).toISOString().slice(11, 19)}`;
}

/**
 * The names of a dataframe's `count` columns, from its column dimensions: one level's labels, 0, 1,
 * … for columns sent by their size alone, or, for several levels, each column's label of every
 * level joined with spaces, such as `a sum`. The columns of several levels are their labels'
 * product, the first level outermost (wire_types.proto), as the rows of several levels are.
 */
export function columnNames(
  dimensions: DimensionJson[] | undefined,
  count: number
): string[] {
  if (dimensions === undefined || dimensions.length === 0) {
    return rangeLabels(count).map(String);
  }
  if (count === 1 && dimensions.length === 1 && dimensions[0]!.values == null) {
    // One column with no label, such as pd.DataFrame([1, 2, 3])'s or an unnamed series'
    // to_frame(), stays unnamed, as a series' values are, which the time series widgets look for
    return [''];
  }
  const levels = dimensions.map(dimensionLabels);
  return rangeLabels(count).map((column) => {
    const parts: string[] = [];
    let rest = column;
    for (let level = levels.length - 1; level >= 0; level--) {
      const labels = levels[level]!;
      if (levels.length === 1) {
        parts.unshift(labels[rest] ?? '');
      } else {
        parts.unshift(labels.length === 0 ? '' : labels[rest % labels.length]!);
        rest = labels.length === 0 ? rest : Math.floor(rest / labels.length);
      }
    }
    return parts.join(' ');
  });
}
