// Heatmaps' pictures.

import { CELL, coordinate, type Drawn, MAX_CELLS, PAD_X, PAD_Y, PREVIEW_HEIGHT, PREVIEW_WIDTH } from './draw.ts';
import { type Column, extent, mean, present, run } from './values.ts';

/** A heatmap's cells, its columns across and its rows down, at most 12 by 6, each the mean of what it covers, darker for more. */
export function heatmap(columns: Column[]): Drawn | undefined {
  const across = Math.min(MAX_CELLS.columns, columns.length);
  const down = Math.min(MAX_CELLS.rows, Math.max(0, ...columns.map(({ values }) => values.length)));
  const grid = Array.from({ length: across }, (_, c) => Array.from({ length: down }, (_, r) =>
    mean(run(columns, c, across).flatMap(({ values }) => present(run(values, r, down))))));
  const range = extent(grid.flat());
  if (range === undefined) {
    return undefined;
  }
  const [min, max] = range;
  const gap = 3;
  const width = (PREVIEW_WIDTH - 2 * PAD_X + gap) / across - gap;
  const height = (PREVIEW_HEIGHT - 2 * PAD_Y + gap) / down - gap;
  const body = grid.flatMap((cells, c) => cells.map((value, r) => value === null
    ? ''
    : `<rect x="${coordinate(PAD_X + c * (width + gap))}" y="${coordinate(PAD_Y + r * (height + gap))}" width="${coordinate(width)}" height="${coordinate(height)}" `
      + `rx="2" fill="${CELL}" fill-opacity="${coordinate(0.15 + (max === min ? 0.5 : (value - min) / (max - min)) * 0.75)}"/>`));
  return { chart: 'heatmap', body: body.join('') };
}
