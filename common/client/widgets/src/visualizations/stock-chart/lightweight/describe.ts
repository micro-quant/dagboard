// What a screen reader says of the Stock Chart, which Lightweight Charts draws on canvases that
// say nothing.
import { describeTimeSeries } from '../../../shared/utils/chart-description.ts';

/**
 * What a screen reader says of the chart, as of the ECharts time charts: its series, the time
 * they cover, and each one's values, a candle's by its close.
 */
export function describeStock(
  candles: readonly { name: string; data: readonly (readonly number[])[] }[],
  lines: readonly { name: string; data: readonly (readonly number[])[] }[]
): string {
  return describeTimeSeries('stock', [
    ...candles.map(({ name, data }) => ({
      name,
      data: data.map(([timestamp, , , , close]) => [timestamp!, close!]),
    })),
    ...lines,
  ]);
}
