import type { ECharts, EChartsCoreOption } from 'echarts/core';

/** A point of the chart that the keyboard is on: its series, and its place in the series' data. */
export interface KeyPoint {
  series: number;
  index: number;
}

type Series = { type?: string; name?: unknown; data?: unknown[] };

const seriesOf = (option: EChartsCoreOption) =>
  [option.series ?? []].flat() as Series[];

// A datum's value: the datum itself, or the value of one given as an object
const valueOf = (datum: unknown) =>
  datum !== null && typeof datum == 'object' && !Array.isArray(datum)
    ? (datum as { value?: unknown }).value
    : datum;

// Whether a datum draws a point: a gap in a line, or a time without a value, draws none
const drawn = (datum: unknown) => {
  const value = valueOf(datum);
  if (Array.isArray(value))
    return value.length > 1 && value.every((part) => part !== null && part !== undefined);
  return value !== null && value !== undefined && value !== '-';
};

/**
 * The points that the arrow keys move through, as each series' data places: those it draws, less
 * the series, or the pie's slices, that the legend hides.
 */
export function keyPoints(
  option: EChartsCoreOption,
  hidden: ReadonlySet<string>
): number[][] {
  return seriesOf(option).map(({ type, name, data = [] }) => {
    if (type != 'pie' && typeof name == 'string' && hidden.has(name)) return [];
    return data.flatMap((datum, index) => {
      if (!drawn(datum)) return [];
      const slice = type == 'pie' ? (datum as { name?: unknown })?.name : undefined;
      return typeof slice == 'string' && hidden.has(slice) ? [] : [index];
    });
  });
}

/**
 * Where a key moves from a point, or undefined where it doesn't move: the left and right arrows to
 * the series' point before and after, Home and End to its first and last, and the up and down
 * arrows to the same place in the series before and after that has points. With no point yet, it
 * starts at the first series' first point.
 */
export function movePoint(
  points: readonly (readonly number[])[],
  from: KeyPoint | undefined,
  key: string
): KeyPoint | undefined {
  const withPoints = points.flatMap((indexes, series) =>
    indexes.length ? [series] : []
  );
  if (!withPoints.length) return undefined;
  const at =
    from && points[from.series]?.includes(from.index) ? from : undefined;
  if (!at) {
    const series = withPoints[0]!;
    return { series, index: points[series]![0]! };
  }
  const indexes = points[at.series]!;
  const place = indexes.indexOf(at.index);
  const inSeries = (to: number) => ({
    series: at.series,
    index: indexes[Math.max(0, Math.min(indexes.length - 1, to))]!,
  });
  switch (key) {
    case 'ArrowRight':
      return inSeries(place + 1);
    case 'ArrowLeft':
      return inSeries(place - 1);
    case 'Home':
      return inSeries(0);
    case 'End':
      return inSeries(indexes.length - 1);
    case 'ArrowDown':
    case 'ArrowUp': {
      const step = key == 'ArrowDown' ? 1 : -1;
      const series =
        withPoints[withPoints.indexOf(at.series) + step] ?? at.series;
      const other = points[series]!;
      return { series, index: other[Math.min(place, other.length - 1)]! };
    }
    default:
      return undefined;
  }
}

/**
 * Where a point is drawn, in pixels, on a chart of axes, or undefined on one without, such as a
 * pie. A point of several values, such as a candle's, is placed at its first two: its time and
 * the first of its prices.
 */
export function pixelOf(
  chart: ECharts,
  option: EChartsCoreOption,
  { series, index }: KeyPoint
): [number, number] | undefined {
  const value = valueOf(seriesOf(option)[series]?.data?.[index]);
  if (!Array.isArray(value)) return undefined;
  try {
    const pixel = chart.convertToPixel({ seriesIndex: series }, value.slice(0, 2));
    return Array.isArray(pixel) && pixel.length == 2 && pixel.every(Number.isFinite)
      ? (pixel as [number, number])
      : undefined;
  } catch {
    return undefined;
  }
}
