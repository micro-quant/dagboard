// What a screen reader says of a chart of series over time on ECharts, after Highcharts'
// accessibility module: its kind, its series, the range of time their data covers, and each
// series' values. It is in the chosen language, with its times in the chosen formats and time
// zone, as the chart's axis and tooltips show them, and its numbers in the chosen formats.

import { dateTimeFormat, formatDate, numberFormat, t } from '@microquant/model/core/i18n/locale';

// A time as the description gives it, in the chosen formats and time zone: 03/10/2025, 20:00:00
const timeOf = (timestamp: number) => formatDate(timestamp, true);

// A day, a midnight in UTC, as the description gives it, in the chosen formats: 03/10/2025, the
// day it is in any time zone, as the chart's axis and tooltips show it
const dayOf = (timestamp: number) =>
  dateTimeFormat({ year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC' }).format(timestamp);

// A value as the description gives it, in the chosen formats: 1,234.5
const valueOf = (value: number) =>
  numberFormat({ maximumSignificantDigits: 6 }).format(value);

/** A value as a chart's description writes it, in the chosen formats: 1,234.5 */
export const valueWritten = valueOf;

/**
 * A time as a chart's description writes it: a day, a midnight in UTC, where `day`, else a time in
 * the chosen formats and time zone.
 */
export const writeTime = (timestamp: number, day: boolean) =>
  day ? dayOf(timestamp) : timeOf(timestamp);

/** The kinds of chart that describeTimeSeries names. */
type DescribedKind = 'bar' | 'fan' | 'line' | 'scatter' | 'stock';

/** A series of the chart: its name, and its points of a time and a value. */
interface DescribedSeries {
  name: string;
  data: readonly (readonly number[])[];
}

// The description's first sentence: the chart's kind, and its series, by name
function headingOf(kind: DescribedKind, count: number, names: string): string {
  switch (kind) {
    case 'bar':
      return t('Bar chart with {count, plural, one {# series} other {# series}}: {names}.', { count, names });
    case 'fan':
      return t('Fan chart with {count, plural, one {# series} other {# series}}: {names}.', { count, names });
    case 'line':
      return t('Line chart with {count, plural, one {# line} other {# lines}}: {names}.', { count, names });
    case 'scatter':
      return t('Scatter chart with {count, plural, one {# series} other {# series}}: {names}.', { count, names });
    case 'stock':
      return t('Stock chart with {count, plural, one {# series} other {# series}}: {names}.', { count, names });
  }
}

// The description of a chart with no points
function noDataOf(kind: DescribedKind): string {
  switch (kind) {
    case 'bar':
      return t('Bar chart with no data.');
    case 'fan':
      return t('Fan chart with no data.');
    case 'line':
      return t('Line chart with no data.');
    case 'scatter':
      return t('Scatter chart with no data.');
    case 'stock':
      return t('Stock chart with no data.');
  }
}

// What the description says of a series' values: how many, their range, and the last
function describeValues({ name, data }: DescribedSeries): string {
  const values = data
    .map(([, value]) => value)
    .filter((value): value is number => Number.isFinite(value));
  if (!values.length) return t('{name}: no values.', { name });
  const least = values.reduce((min, value) => Math.min(min, value));
  const most = values.reduce((max, value) => Math.max(max, value));
  return t('{name}: {count, plural, one {# value} other {# values}}, from {least} to {most}, the last {last}.', {
    name,
    count: values.length,
    least: valueOf(least),
    most: valueOf(most),
    last: valueOf(values.at(-1)!),
  });
}

/** The description of a chart of `kind`, such as a bar chart, with these series. */
export function describeTimeSeries(
  kind: DescribedKind,
  series: readonly DescribedSeries[]
): string {
  const times = series.flatMap(({ data }) => data.map(([time]) => time!));
  if (!times.length) return noDataOf(kind);
  const names = series.map(({ name }) => name).join(', ');
  const first = times.reduce((min, time) => Math.min(min, time));
  const last = times.reduce((max, time) => Math.max(max, time));
  // A chart of days, which draws them in UTC, writes them as days
  const write = times.every((time) => time % 86_400_000 == 0) ? dayOf : timeOf;
  return [
    headingOf(kind, series.length, names),
    t('Data ranges from {first} to {last}.', { first: write(first), last: write(last) }),
    ...series.map(describeValues),
  ].join(' ');
}

/** The rows and columns of a heatmap, by name, and its cells' values, undefined for a blank. */
interface DescribedHeatmap {
  rows: readonly string[];
  columns: readonly string[];
  values: readonly (number | undefined)[];
}

/**
 * The description of a heatmap: its rows and columns, by count and first and last name, the range
 * of its values, and how many of its cells are blank.
 */
export function describeHeatmap({ rows, columns, values }: DescribedHeatmap): string {
  if (!rows.length || !columns.length) return t('Heatmap with no data.');
  const numbers = values.filter((value): value is number => value !== undefined);
  const blanks = values.length - numbers.length;
  return [
    t(
      'Heatmap with {rows, plural, one {# row} other {# rows}}, from {firstRow} to {lastRow}, and {columns, plural, one {# column} other {# columns}}, from {firstColumn} to {lastColumn}.',
      {
        rows: rows.length,
        firstRow: rows[0]!,
        lastRow: rows.at(-1)!,
        columns: columns.length,
        firstColumn: columns[0]!,
        lastColumn: columns.at(-1)!,
      }
    ),
    numbers.length
      ? t('Its values range from {least} to {most}.', {
          least: valueOf(numbers.reduce((min, value) => Math.min(min, value))),
          most: valueOf(numbers.reduce((max, value) => Math.max(max, value))),
        })
      : t('It has no values.'),
    ...(blanks && numbers.length ? [t('{count, plural, one {# cell has} other {# cells have}} no value.', { count: blanks })] : []),
  ].join(' ');
}

/** A node of a tree chart, as echarts-tree.ts nests them: its name, its own value if any, and its children. */
interface DescribedNode {
  node: { name: string; value?: number };
  children: readonly DescribedNode[];
}

// The top items a tree chart's description names, the rest being counted
const TOP_ITEMS = 10;

// A node's value: its own, or, as the chart sizes it, the sum of its children's
const totalOf = (node: DescribedNode): number =>
  node.node.value ?? node.children.reduce((sum, child) => sum + totalOf(child), 0);

// How many nodes a tree has, and how many levels deep it goes
function sizeOf(nodes: readonly DescribedNode[]): { count: number; levels: number } {
  let count = 0;
  let levels = 0;
  for (const node of nodes) {
    const below = sizeOf(node.children);
    count += 1 + below.count;
    levels = Math.max(levels, 1 + below.levels);
  }
  return { count, levels };
}

/**
 * The description of a Sunburst Chart or a Tree Map: how many items it has in how many levels,
 * and its top items with their values, in the chosen number format. An unnamed lone root, the
 * whole that the data may hold, is passed over for the items under it.
 */
export function describeTree(kind: 'sunburst' | 'treemap', roots: readonly DescribedNode[]): string {
  let top = roots;
  while (top.length == 1 && !top[0]!.node.name && top[0]!.children.length) top = top[0]!.children;
  const { count, levels } = sizeOf(top);
  if (!count) return kind == 'sunburst' ? t('Sunburst chart with no data.') : t('Tree map with no data.');
  const heading =
    kind == 'sunburst'
      ? t('Sunburst chart with {count, plural, one {# item} other {# items}} in {levels, plural, one {# level} other {# levels}}.', { count, levels })
      : t('Tree map with {count, plural, one {# item} other {# items}} in {levels, plural, one {# level} other {# levels}}.', { count, levels });
  const items = top
    .slice(0, TOP_ITEMS)
    .map((node) => t('{name}: {value}', { name: node.node.name, value: valueOf(totalOf(node)) }))
    .join('; ');
  const more = top.length - TOP_ITEMS;
  return [
    heading,
    more > 0
      ? t('At the top: {items}; and {count, plural, one {# more} other {# more}}.', { items, count: more })
      : t('At the top: {items}.', { items }),
  ].join(' ');
}
