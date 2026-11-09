// The Stock Chart's keys, as the Highcharts chart it replaced had them: the arrows move along the
// chart's times, Home and End to the first and last shown, and Enter selects the time, as a click
// on it does. Each time shows the crosshair there, and a screen reader hears the shown series'
// values at it, which Lightweight Charts' canvases don't say.
import { t } from '@microquant/model/core/i18n/locale';
import type { UTCTimestamp } from 'lightweight-charts';

import {
  valueWritten,
  writeTime,
} from '../../../shared/utils/chart-description.ts';
import type { StockData } from '../stock-data.ts';

// The keys that move the keyboard's time
const MOVES = { ArrowRight: 1, ArrowLeft: 1, Home: 1, End: 1 };

/**
 * Where a key moves the keyboard's time, by its place on the time scale of `count` times, or
 * undefined where it doesn't move: the left and right arrows to the time before and after, Home
 * and End to the first and last. They stay within `visible`, the places a zoom shows, so a time
 * outside them, or none yet, starts at the first shown. An empty key gives that start, or the time
 * it's on.
 */
export function moveTime(
  count: number,
  from: number | undefined,
  key: string,
  visible?: readonly [number, number]
): number | undefined {
  if (count <= 0) return undefined;
  let [first, last] = [0, count - 1];
  if (visible) {
    const [from, to] = [Math.max(first, visible[0]), Math.min(last, visible[1])];
    if (from <= to) [first, last] = [from, to];
  }
  const at = from !== undefined && from >= first && from <= last ? from : undefined;
  if (at === undefined) return key == '' || key in MOVES ? first : undefined;
  switch (key) {
    case '':
      return at;
    case 'ArrowRight':
      return Math.min(at + 1, last);
    case 'ArrowLeft':
      return Math.max(at - 1, first);
    case 'Home':
      return first;
    case 'End':
      return last;
    default:
      return undefined;
  }
}

/** A shown series' value at a time: its name, its price, which the crosshair marks, and its text. */
export interface ValueAt {
  name: string;
  price: number;
  text: string;
}

/**
 * The values of the series the legend shows at `second`, a time on the time scale, which
 * `secondOf` gives a point's timestamp: a candle's open, high, low and close, at its close, and a
 * line's value.
 */
export function valuesAt(
  { candles, lines }: Pick<StockData, 'candles' | 'lines'>,
  second: UTCTimestamp,
  secondOf: (ms: number) => UTCTimestamp,
  hidden: ReadonlySet<string>
): ValueAt[] {
  const at = (data: readonly (readonly number[])[]) =>
    data.find(([timestamp]) => secondOf(timestamp!) == second);
  const values: ValueAt[] = [];
  candles.forEach(({ name, data }) => {
    const [, open, high, low, close] = at(data) ?? [];
    if (hidden.has(name) || !Number.isFinite(close)) return;
    values.push({
      name,
      price: close!,
      text: t('{name}: open {open}, high {high}, low {low}, close {close}', {
        name,
        open: valueWritten(open!),
        high: valueWritten(high!),
        low: valueWritten(low!),
        close: valueWritten(close!),
      }),
    });
  });
  lines.forEach(({ name, data }) => {
    const [, value] = at(data) ?? [];
    if (hidden.has(name) || !Number.isFinite(value)) return;
    values.push({
      name,
      price: value!,
      text: t('{name}: {value}', { name, value: valueWritten(value!) }),
    });
  });
  return values;
}

/**
 * What a screen reader hears of a time: the time, at `instant` in milliseconds, written as a day
 * where the chart shows days, and the values there.
 */
export function spokenAt(
  instant: number,
  withTimes: boolean,
  values: readonly ValueAt[]
): string {
  return [writeTime(instant, !withTimes), ...values.map(({ text }) => text)].join(
    '. '
  );
}
