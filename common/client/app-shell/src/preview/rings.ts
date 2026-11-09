// Sunbursts' and pies' pictures.

import type { DataFrameJson } from '@microquant/contracts/shared/wire_types';

import { coordinate, type Drawn, PREVIEW_HEIGHT, PREVIEW_WIDTH, RING_COLORS } from './draw.ts';
import { frameColumns, present, sizeOf } from './values.ts';

/**
 * A sunburst's or a pie's rings: the first float column's size, by the rows' first label, and around
 * it by their second, each in its parent's colour.
 */
export function rings(frame: DataFrameJson): Drawn | undefined {
  const columns = frameColumns(frame);
  const values = (columns.find(({ floats }) => floats) ?? columns[0])?.values;
  const dimensions = frame.rowsIndex?.dimensions ?? [];
  if (values === undefined || dimensions.length === 0) {
    return undefined;
  }
  const sizes = dimensions.map(sizeOf);
  // Each row's place in the first two labels, which run slowest first
  const stride = (level: number) => sizes.slice(level + 1).reduce((product, size) => product * size, 1);
  const [inner, outer] = [0, 1].map((level) => level < sizes.length
    ? Array.from({ length: sizes.slice(0, level + 1).reduce((product, size) => product * size, 1) }, (_, group) =>
      present(values.filter((_, row) => Math.floor(row / stride(level)) === group)).reduce((sum, value) => sum + Math.abs(value), 0))
    : undefined);
  const total = inner!.reduce((sum, value) => sum + value, 0);
  if (total === 0) {
    return undefined;
  }
  const [cx, cy] = [PREVIEW_WIDTH / 2, PREVIEW_HEIGHT / 2];
  const color = (group: number) => RING_COLORS[group % RING_COLORS.length]!;
  // Each size an arc of the circle, clockwise from the top
  const ring = (sizes: number[], radius: number, strokeWidth: number, stroke: (i: number) => string) => {
    const circumference = 2 * Math.PI * radius;
    let start = 0;
    return sizes.map((size, i) => {
      const length = (size / total) * circumference;
      const arc = `<circle cx="${cx}" cy="${cy}" r="${radius}" ${stroke(i)} stroke-width="${strokeWidth}" `
        + `stroke-dasharray="${coordinate(length)} ${coordinate(circumference - length)}" stroke-dashoffset="${coordinate(circumference / 4 - start)}"/>`;
      start += length;
      return size === 0 ? '' : arc;
    }).join('');
  };
  if (outer === undefined) {
    return { chart: 'rings', body: ring(inner!, 30, 18, (i) => `stroke="${color(i)}"`) };
  }
  const children = outer.length / inner!.length;
  const body = ring(inner!, 21, 14, (i) => `stroke="${color(i)}"`)
    + ring(outer, 37, 12, (i) => `stroke="${color(Math.floor(i / children))}" stroke-opacity="${i % 2 === 0 ? '0.8' : '0.5'}"`);
  return { chart: 'rings', body };
}
