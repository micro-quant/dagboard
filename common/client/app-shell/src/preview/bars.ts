// Bar charts' and histograms' pictures.

import { coordinate, type Drawn, DOWN, HISTOGRAM_BINS, MAX_BARS, PAD_X, PREVIEW_WIDTH, slot, UP, y } from './draw.ts';
import { extent, means, present } from './values.ts';

/** How many of `values` fall in each of equal bins between their lowest and highest. */
export function histogram(values: (number | null)[]): number[] {
  const range = extent(values);
  if (range === undefined) {
    return [];
  }
  const [min, max] = range;
  const counts = new Array<number>(max === min ? 1 : HISTOGRAM_BINS).fill(0);
  for (const value of present(values)) {
    counts[Math.min(counts.length - 1, Math.floor(((value - min) / (max - min || 1)) * counts.length))]! += 1;
  }
  return counts;
}

/** Up to 16 bars from zero, the values' means when there are more: up in teal, and down in amber. */
export function bars(values: (number | null)[]): Drawn | undefined {
  const drawn = means(values, MAX_BARS);
  const range = extent([0, ...drawn]);
  if (range === undefined || drawn.every((value) => value === null)) {
    return undefined;
  }
  const width = ((PREVIEW_WIDTH - 2 * PAD_X) / drawn.length) * 0.7;
  const zero = y(0, range);
  const body = drawn.map((value, i) => {
    if (value === null) {
      return '';
    }
    const top = Math.min(zero, y(value, range));
    return `<rect x="${coordinate(slot(i, drawn.length) - width / 2)}" y="${coordinate(top)}" width="${coordinate(width)}" height="${coordinate(Math.max(1, Math.abs(y(value, range) - zero)))}" rx="2" fill="${value < 0 ? DOWN : UP}"/>`;
  });
  return { chart: 'bars', body: body.join('') };
}
