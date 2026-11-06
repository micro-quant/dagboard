// The Stock Chart's series on Lightweight Charts: each symbol's candles, in the look's candle
// colors, and the additional lines after them in its palette, with the candles, on a scale of
// their own on the left, or in a pane below.
import {
  CandlestickSeries,
  LineSeries,
  type IChartApi,
  type ISeriesApi,
  type SeriesType,
} from 'lightweight-charts';

import type { ChartLook } from '../../../shared/chart-theme.ts';
import type { StockData } from '../stock-data.ts';
import { priceFormatOf } from './price-format.ts';
import { candlesOf, pointsOf } from './times.ts';

/** The color of the series at `index`, the candles first, in the look's palette. */
export function seriesColor(look: ChartLook, index: number): string | undefined {
  return look.colors[index % look.colors.length];
}

/**
 * Adds the candles and the additional lines to `chart`, at their times moved by `shift`, each
 * visible where `shown` says, and keeps each in `drawn`, by its name. A candle series is titled by
 * its symbol only where there are several.
 */
export function drawSeries(
  chart: IChartApi,
  { candles, lines, axes, linesOn }: StockData,
  look: ChartLook,
  shift: (ms: number) => number,
  shown: (name: string) => boolean,
  drawn: Map<string, ISeriesApi<SeriesType>>
): void {
  candles.forEach(({ name, data }) => {
    const drawing = chart.addSeries(CandlestickSeries, {
      title: candles.length > 1 ? name : '',
      priceFormat: priceFormatOf(data.flatMap((candle) => candle.slice(1))),
      visible: shown(name),
      upColor: look.candles.up,
      borderUpColor: look.candles.upLine,
      wickUpColor: look.candles.upLine,
      downColor: look.candles.down,
      borderDownColor: look.candles.downLine,
      wickDownColor: look.candles.downLine,
    });
    drawing.setData(candlesOf(data, shift));
    drawn.set(name, drawing);
  });
  lines.forEach(({ name, data }, i) => {
    const drawing = chart.addSeries(
      LineSeries,
      {
        title: name,
        visible: shown(name),
        color: seriesColor(look, candles.length + i),
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        priceFormat: priceFormatOf(data.map((point) => point[1]!)),
        priceScaleId: linesOn == 'scale' ? 'left' : 'right',
      },
      linesOn == 'pane' ? 1 : 0
    );
    drawing.setData(pointsOf(data, shift));
    drawn.set(name, drawing);
  });
  if (linesOn == 'scale')
    chart.applyOptions({ leftPriceScale: { visible: true } });
  if (linesOn == 'pane') {
    chart
      .panes()
      .forEach((pane, i) => pane.setStretchFactor(axes[i]?.height ?? 50));
  }
}
