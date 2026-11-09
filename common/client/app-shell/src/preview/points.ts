// Regression charts' pictures.

import type { ValueJson } from '@microquant/contracts/shared/wire_types';

import { coordinate, type Drawn, LINE_COLORS, MAX_DOTS, MAX_LINES, PAD_X, PREVIEW_WIDTH, y } from './draw.ts';
import { type Column, extent, seriesColumns } from './values.ts';

/** A series' columns, each with the times of its values, which its first dimension holds. */
function timedColumns(value: ValueJson | undefined): { times: string[]; columns: Column[] } | undefined {
  const times = value?.series?.index?.dimensions?.[0]?.values?.timestamps?.items;
  return times === undefined ? undefined : { times: times.map(String), columns: seriesColumns(value!.series!) };
}

/**
 * A regression chart's points: Y against up to three of X's series, paired by their time as the
 * chart pairs them, such as a group's points each, in teal, amber and blue; at most 80, spread
 * evenly over them.
 */
export function points(xs: ValueJson | undefined, ys: ValueJson | undefined): Drawn | undefined {
  const [across, up] = [timedColumns(xs), timedColumns(ys)];
  const ups = new Map(up?.columns[0]?.values.map((value, i) => [up.times[i]!, value]));
  const dots = (across?.columns ?? []).slice(0, MAX_LINES).flatMap(({ values }, color) => values.flatMap((value, i) => {
    const other = ups.get(across!.times[i]!);
    return value === null || other === undefined || other === null ? [] : [{ x: value, y: other, color }];
  }));
  if (dots.length === 0) {
    return undefined;
  }
  const step = Math.ceil(dots.length / MAX_DOTS);
  const drawn = dots.filter((_, i) => i % step === 0);
  const [xRange, yRange] = [extent(drawn.map((dot) => dot.x))!, extent(drawn.map((dot) => dot.y))!];
  const left = ([min, max]: [number, number], value: number) =>
    max === min ? PREVIEW_WIDTH / 2 : PAD_X + ((value - min) / (max - min)) * (PREVIEW_WIDTH - 2 * PAD_X);
  const body = drawn.map((dot) =>
    `<circle cx="${coordinate(left(xRange, dot.x))}" cy="${coordinate(y(dot.y, yRange))}" r="2.6" fill="${LINE_COLORS[dot.color]}"/>`);
  return { chart: 'points', body: body.join('') };
}
