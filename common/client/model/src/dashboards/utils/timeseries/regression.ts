import type { TableType } from '../../types/LatestWidgetConfig.ts';
import { isMissingNumber, timeseriesColumns } from './table.ts';

/** A Regression Chart's series: a symbol's points, named "independent/dependent". */
type RegressionSeries = { name: string; data: number[][] };

/**
 * A timeseries' values by symbol, then by timestamp in milliseconds, without the NaN and missing
 * values and the rows with no id or timestamp.
 */
function valuesByTimestampBySymbol(timeseries: TableType): Record<string, Record<number, number>> {
  const columns = timeseriesColumns(timeseries);
  if (columns === undefined) {
    throw new Error(
      'Series is not a valid timeseries.  A timeseries should have columns named timestamp, id, and an unnamed column for values'
    );
  }
  const { timestamps, ids, values } = columns;
  const bySymbol: Record<string, Record<number, number>> = {};
  values.forEach((value, row) => {
    const symbol = ids[row] as string | null;
    const timestamp = timestamps[row] as Date | null;
    if (isMissingNumber(value) || symbol == null || timestamp == null) {
      return;
    }
    const time = timestamp.getTime();
    bySymbol[symbol] = bySymbol[symbol] || {};
    bySymbol[symbol][time] = value as number;
  });
  return bySymbol;
}

/**
 * A Regression Chart's scatters, one for each of the independent series' symbols: at each time
 * where both have a value, [independent value, dependent value], in the independent value's
 * order. The dependent series has one symbol. A series with no values, such as one with no rows
 * yet or whose values are all missing, gives no scatters, which the chart draws as empty.
 */
export function seriesToRegressionData(
  dependantTimeseries: TableType,
  independantTimeseries: TableType
): RegressionSeries[] {
  const dependantValueByTimestampBySymbol = valuesByTimestampBySymbol(dependantTimeseries);
  if (Object.keys(dependantValueByTimestampBySymbol).length > 1) {
    throw new Error(`Dependant Timeseries must have exactly one symbol`);
  }
  const independantValueByTimestampBySymbol = valuesByTimestampBySymbol(independantTimeseries);
  if (
    Object.keys(dependantValueByTimestampBySymbol).length == 0 ||
    Object.keys(independantValueByTimestampBySymbol).length == 0
  ) {
    return [];
  }
  const [dependantSymbol, dependantValuesByTimestamp] = Object.entries(
    dependantValueByTimestampBySymbol
  )[0]!;

  return Object.entries(independantValueByTimestampBySymbol).map(
    ([independantSymbol, independantValuesByTimestamp]) => {
      const points = Object.entries(independantValuesByTimestamp)
        .map(([timestamp, independantValue]) => [
          independantValue,
          dependantValuesByTimestamp[parseInt(timestamp)],
        ])
        .filter((point) => point[1] != undefined) as number[][];
      points.sort((a, b) => a[0]! - b[0]!);
      return { name: `${independantSymbol}/${dependantSymbol}`, data: points };
    }
  );
}

/**
 * The error bars of a regression, for each of the independent series' symbols: at each time
 * where the X value, the estimate and the observed value are all there, [X, estimate, observed],
 * in X's order. They're paired by time, so a time with no observed value, or no estimate, has no
 * bar and leaves the others where they are.
 */
export function seriesToErrorBars(
  dependantTimeseries: TableType,
  estimatedTimeseries: TableType,
  independantTimeseries: TableType
): RegressionSeries[] {
  const [dependantSymbol, observedByTimestamp = {}] =
    Object.entries(valuesByTimestampBySymbol(dependantTimeseries))[0] ?? [];
  const [, estimateByTimestamp = {}] =
    Object.entries(valuesByTimestampBySymbol(estimatedTimeseries))[0] ?? [];

  return Object.entries(valuesByTimestampBySymbol(independantTimeseries)).map(
    ([independantSymbol, independantValuesByTimestamp]) => {
      const bars = Object.entries(independantValuesByTimestamp)
        .map(([timestamp, independantValue]) => [
          independantValue,
          estimateByTimestamp[parseInt(timestamp)],
          observedByTimestamp[parseInt(timestamp)],
        ])
        .filter((bar) => bar[1] != undefined && bar[2] != undefined) as number[][];
      bars.sort((a, b) => a[0]! - b[0]!);
      return { name: `${independantSymbol}/${dependantSymbol}`, data: bars };
    }
  );
}
