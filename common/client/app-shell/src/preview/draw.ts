// What every picture is drawn with: its size and margins, the app's chart colours, how much of
// the values it shows, and where a value lands on it.

/** What a picture shows. */
export type PreviewChart = 'lines' | 'candles' | 'bars' | 'heatmap' | 'rings' | 'points';

export interface Drawn {
  chart: PreviewChart;
  /** The SVG's elements. */
  body: string;
}

/** The size the pictures are drawn at, and their margins. */
export const PREVIEW_WIDTH = 240;
export const PREVIEW_HEIGHT = 100;
export const PAD_X = 8;
export const PAD_Y = 10;

export const LINE_COLORS = ['#2F8F94', '#D9822B', '#5D7CC4'];
export const RING_COLORS = ['#1F7A7F', '#5FB3B7', '#E5A04A'];
export const UP = '#2F8F94';
export const DOWN = '#D9822B';
export const CELL = '#1F7A7F';

export const MAX_LINES = 3;
export const MAX_POINTS = 60;
export const MAX_CANDLES = 30;
export const MAX_BARS = 16;
export const HISTOGRAM_BINS = 12;
export const MAX_CELLS = { columns: 12, rows: 6 };
export const MAX_DOTS = 80;

export const coordinate = (n: number) => String(Math.round(n * 10) / 10 || 0);

/** Where `value` is, from the bottom margin at `min` to the top one at `max`, or the middle when they're the same. */
export function y(value: number, [min, max]: [number, number]): number {
  return max === min ? PREVIEW_HEIGHT / 2 : PREVIEW_HEIGHT - PAD_Y - ((value - min) / (max - min)) * (PREVIEW_HEIGHT - 2 * PAD_Y);
}

/** The middle of the `i`th of `count` equal slots across the picture. */
export const slot = (i: number, count: number) => PAD_X + ((i + 0.5) * (PREVIEW_WIDTH - 2 * PAD_X)) / count;
