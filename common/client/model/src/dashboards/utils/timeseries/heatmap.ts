import { t } from '../../../core/i18n/locale.ts';
import type { TableType } from '../../types/LatestWidgetConfig.ts';
import { RenderingError } from '../../types/RenderingError.ts';
import { symbolAndField } from './settings.ts';
import { timeseriesColumns } from './table.ts';

/** Where a time falls: the start of its day, and its time of day, such as "18:30". */
export type DayAndTime = (timestamp: Date) => { day: number; time: string };

// In the browser's time zone
const browserDayAndTime: DayAndTime = (timestamp) => ({
  day: new Date(timestamp.toDateString()).getTime(),
  time: timestamp.toTimeString().substring(0, 5),
});

/** NaN and the infinities, as a float column holds them. */
const NOT_FINITE = new Set(['NaN', 'Infinity', '-Infinity']);

/** A row's timestamp, or a `RenderingError` when it isn't a date. */
function dateOf(timestamp: unknown): Date {
  if (!(timestamp instanceof Date)) {
    throw new RenderingError(t('Invalid timestamp: expected a date and time'));
  }
  return timestamp;
}

/**
 * A Timeseries Heatmap's cells: each at the start of its day, with its time of day's row, and the
 * times of day. `at` places a time, in the browser's time zone unless it says another, as the
 * widget's does in the chosen one. `symbol` is the first symbol that `idRegex` finds in the cells'
 * ids, other than an empty one.
 */
export function timeSeriesToLargeHeatmapData(
  series: TableType,
  idRegex: string,
  at: DayAndTime = browserDayAndTime
) {
  const columns = timeseriesColumns(series);
  if (columns === undefined) {
    throw new RenderingError(t('The series needs the indexes timestamp and id'));
  }
  const { timestamps, ids, values } = columns;

  // A row with a missing id, timestamp or value has no cell, nor does one whose value is NaN or
  // infinite, which the color scale can't place. A float column holds those as the strings
  // protobuf JSON writes, as String writes the numbers; another value that isn't a number is an
  // error, below
  const present = (row: number) =>
    values[row] != null &&
    !NOT_FINITE.has(String(values[row])) &&
    ids[row] != null &&
    timestamps[row] != null;

  // The times of day, in order, which are the rows
  const times: Set<string> = new Set();
  values.forEach((_value, row) => {
    if (present(row)) {
      times.add(at(dateOf(timestamps[row])).time);
    }
  });
  const categories = [...times].sort();

  const data: { x: number; y: number | string; value: number }[] = [];
  let symbol = '';
  values.forEach((cellValue, row) => {
    if (!present(row)) {
      return;
    }
    const { symbol: rowSymbol } = symbolAndField(ids[row] as string, idRegex, 'Id Regex');
    // The start of its day, and its time of day's row
    const { day: x, time } = at(dateOf(timestamps[row]));
    const y = categories.indexOf(time);
    const value = parseFloat(cellValue as string);
    if (isNaN(value)) {
      throw new RenderingError(t('Invalid value: expected a number'));
    }
    if (!symbol) symbol = rowSymbol;
    data.push({ x, y, value });
  });

  return { data, symbol, categories };
}
