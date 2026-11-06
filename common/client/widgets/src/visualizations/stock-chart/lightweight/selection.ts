// The series' rows that the Stock Chart sends: those at the time a click picked, and those within
// the range a drag selected, by their times on the chart's time scale.
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { filterTimeseries } from '@microquant/model/dashboards/utils/timeseries-util';
import type { UTCTimestamp } from 'lightweight-charts';

/** The rows of `series` at `second`, a time on the time scale, which `secondOf` gives a row's. */
export function rowsAt(
  series: TableType,
  second: UTCTimestamp,
  secondOf: (ms: number) => UTCTimestamp
): TableType {
  return filterTimeseries(series, (timestamp) => secondOf(timestamp) == second);
}

/**
 * The rows of `series` within `range`, from and to times on the time scale, which `secondOf` gives
 * a row's, or none without a range.
 */
export function rowsWithin(
  series: TableType,
  range: [UTCTimestamp, UTCTimestamp] | undefined,
  secondOf: (ms: number) => UTCTimestamp
): TableType {
  return filterTimeseries(
    series,
    range
      ? (timestamp) => {
          const second = secondOf(timestamp);
          return second >= range[0] && second <= range[1];
        }
      : () => false
  );
}
