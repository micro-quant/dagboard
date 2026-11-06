// The Stock Chart's legend: a button for each series, in the colors the chart draws it in.
import type { LegendItem } from '../../../shared/custom/ChartLegend.tsx';
import type { ChartLook } from '../../../shared/chart-theme.ts';
import type { StockData } from '../stock-data.ts';
import { seriesColor } from './series.ts';

/**
 * The legend's items: each symbol's candles, in the color of a rising candle, then the additional
 * lines, in the palette after them, each shown unless `hidden` has its name.
 */
export function legendOf(
  candles: StockData['candles'],
  lines: StockData['lines'],
  look: ChartLook,
  hidden: ReadonlySet<string>
): LegendItem[] {
  return [
    ...candles.map(({ name }) => ({
      name,
      color: look.candles.up,
      symbol: 'rect' as const,
      shown: !hidden.has(name),
    })),
    ...lines.map(({ name }, i) => ({
      name,
      color: seriesColor(look, candles.length + i)!,
      symbol: 'line' as const,
      shown: !hidden.has(name),
    })),
  ];
}
