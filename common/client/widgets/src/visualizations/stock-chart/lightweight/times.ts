// The Stock Chart's times on Lightweight Charts' time scale, which takes them in seconds, once a
// time and in order, and shows them in UTC: its series' points at times moved to show in the
// chosen time zone, and the points of its time scale.
import {
  fromZoneTime,
  zoneTime,
} from '@microquant/model/core/utils/date-utils';
import type {
  CandlestickData,
  LineData,
  UTCTimestamp,
} from 'lightweight-charts';

import type { StockData } from '../stock-data.ts';

/** A timestamp in milliseconds as Lightweight Charts' time, in seconds. */
export const secondsOf = (ms: number) => Math.round(ms / 1000) as UTCTimestamp;

const asIs = (ms: number) => ms;

/**
 * How the chart moves its times, which Lightweight Charts shows in UTC, to show them in the chosen
 * time zone, and back: by its offset there (zoneTime), for data within a day. Days, at
 * midnight UTC, stay the days they are, as a table's dates do, and so does every time where the
 * time zone is "Automatic", as the chart showed them before there was a choice.
 */
export function timeShift(withTimes: boolean): {
  to: (ms: number) => number;
  from: (ms: number) => number;
} {
  return withTimes
    ? { to: zoneTime, from: fromZoneTime }
    : { to: asIs, from: asIs };
}

/** Points for Lightweight Charts, which takes them once a time and in order. */
export function inOrder<T extends { time: UTCTimestamp }>(points: T[]): T[] {
  const sorted = [...points].sort((a, b) => a.time - b.time);
  return sorted.filter(
    (point, i) => i == 0 || point.time != sorted[i - 1]!.time
  );
}

/**
 * Candles of timestamp, open, high, low and close, as Lightweight Charts' candlestick data, at
 * their times moved by `shift`.
 */
export function candlesOf(
  data: readonly (readonly number[])[],
  shift: (ms: number) => number = asIs
): CandlestickData<UTCTimestamp>[] {
  return inOrder(
    data.map(([timestamp, open, high, low, close]) => ({
      time: secondsOf(shift(timestamp!)),
      open: open!,
      high: high!,
      low: low!,
      close: close!,
    }))
  );
}

/**
 * Points of timestamp and value, as Lightweight Charts' line data, at their times moved by
 * `shift`.
 */
export function pointsOf(
  data: readonly (readonly number[])[],
  shift: (ms: number) => number = asIs
): LineData<UTCTimestamp>[] {
  return inOrder(
    data.map(([timestamp, value]) => ({
      time: secondsOf(shift(timestamp!)),
      value: value!,
    }))
  );
}

/**
 * Whether the candles are data within a day, which the time scale shows with their times: any
 * timestamp off midnight UTC, where days are.
 */
export function hasTimes(candles: StockData['candles']): boolean {
  return candles.some(({ data }) =>
    data.some(([timestamp]) => timestamp! % 86_400_000 != 0)
  );
}

/**
 * The time of each of the time scale's points: every series' times, moved by `shift`, in order,
 * once each.
 */
export function timeScaleOf(
  candles: StockData['candles'],
  lines: StockData['lines'],
  shift: (ms: number) => number
): UTCTimestamp[] {
  return [
    ...new Set(
      [
        ...candles.map(({ data }) => candlesOf(data, shift)),
        ...lines.map(({ data }) => pointsOf(data, shift)),
      ]
        .flat()
        .map(({ time }) => time)
    ),
  ].sort((a, b) => a - b);
}
