// Line and stock charts' pictures.

import { coordinate, type Drawn, DOWN, LINE_COLORS, MAX_CANDLES, MAX_LINES, MAX_POINTS, PAD_X, PREVIEW_WIDTH, slot, UP, y } from './draw.ts';
import { buckets, type Column, extent, means, present } from './values.ts';

/**
 * Up to three lines, in teal, amber and blue, each a polyline for every run without a gap. Lines of
 * like size, within ten times of each other, such as two measures of one thing, share a scale, and
 * each has its own otherwise, so that each shows its shape.
 */
export function lines(columns: Column[]): Drawn | undefined {
  const drawn = columns.map(({ values }) => means(values, MAX_POINTS)).filter((points) => extent(points)).slice(0, MAX_LINES);
  if (drawn.length === 0) {
    return undefined;
  }
  const ranges = drawn.map((points) => extent(points)!);
  const all = extent(ranges.flat())!;
  const size = ([min, max]: [number, number]) => Math.max(Math.abs(min), Math.abs(max));
  const shared = ranges.every((range) => size(range) >= size(all) / 10);
  const x = (i: number, count: number) => (count === 1 ? PREVIEW_WIDTH / 2 : PAD_X + (i * (PREVIEW_WIDTH - 2 * PAD_X)) / (count - 1));
  const body = drawn.map((points, line) => {
    const range = shared ? all : ranges[line]!;
    const runs: string[][] = [[]];
    points.forEach((value, i) => {
      if (value === null) {
        runs.push([]);
      } else {
        runs[runs.length - 1]!.push(`${coordinate(x(i, points.length))},${coordinate(y(value, range))}`);
      }
    });
    return runs.filter((run) => run.length > 0).map((run) =>
      `<polyline points="${run.join(' ')}" stroke="${LINE_COLORS[line]}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`).join('');
  });
  // The first line on top
  return { chart: 'lines', body: body.reverse().join('') };
}

/** A price's candles, from its open, high, low and close columns, or its lines when it hasn't all four. */
export function candles(columns: Column[]): Drawn | undefined {
  const field = (name: string) => columns.find((column) => new RegExp(`(^|[._ ])${name}$`, 'i').test(column.name))?.values;
  const [open, high, low, close] = ['open', 'high', 'low', 'close'].map(field);
  if (!open || !high || !low || !close) {
    return lines(columns);
  }
  const rows = Array.from({ length: close.length }, (_, i) => i);
  const count = Math.min(MAX_CANDLES, rows.length);
  const first = (values: (number | null)[]) => (bucket: number[]) => present(bucket.map((i) => values[i] ?? null))[0] ?? null;
  const last = (values: (number | null)[]) => (bucket: number[]) => present(bucket.map((i) => values[i] ?? null)).at(-1) ?? null;
  const highest = (bucket: number[]) => extent(bucket.map((i) => high[i] ?? null))?.[1] ?? null;
  const lowest = (bucket: number[]) => extent(bucket.map((i) => low[i] ?? null))?.[0] ?? null;
  const [opens, highs, lows, closes] = [first(open), highest, lowest, last(close)].map((reduce) => buckets(rows, count, reduce));
  const range = extent([...lows!, ...highs!]);
  if (range === undefined) {
    return undefined;
  }
  const width = Math.max(1, ((PREVIEW_WIDTH - 2 * PAD_X) / count) * 0.6);
  const body = opens!.map((o, b) => {
    const [h = null, l = null, c = null] = [highs![b], lows![b], closes![b]];
    if (o === null || h === null || l === null || c === null) {
      return '';
    }
    const color = c >= o ? UP : DOWN;
    const x = slot(b, count);
    const top = y(Math.max(o, c), range);
    return `<line x1="${coordinate(x)}" y1="${coordinate(y(h, range))}" x2="${coordinate(x)}" y2="${coordinate(y(l, range))}" stroke="${color}" stroke-width="1.2"/>`
      + `<rect x="${coordinate(x - width / 2)}" y="${coordinate(top)}" width="${coordinate(width)}" height="${coordinate(Math.max(1, y(Math.min(o, c), range) - top))}" fill="${color}"/>`;
  });
  return { chart: 'candles', body: body.join('') };
}
