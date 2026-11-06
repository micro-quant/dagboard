// The Stock Chart on TradingView Lightweight Charts, its default drawing, in the colors and
// fonts of the ECharts widgets' theme. It takes the same slots and settings as the
// Highcharts widget (in @microquant/widgets-highcharts), and sends the same outputs: a click sends
// its time, and a drag across the plot selects a range, which the chart zooms to, until its Reset
// zoom button goes back to the whole range and sends an empty one, as Highcharts' `zoomType: 'x'`
// does. Lightweight Charts' own scrolling and scaling are off, as Highcharts' chart had neither,
// and its plot is marked with `data-chart-plot`, as EChart's is. Its legend is the ECharts widgets'
// (ChartLegend.tsx), whose buttons show and hide each series, as Highcharts' legend does.
// Lightweight Charts draws only on a canvas, which would print as a picture, so in a report and
// while a dagboard prints the chart draws with ECharts' candlestick as SVG (echarts.tsx), which
// prints as vectors. Its licence asks for TradingView's notice and a link on a page users
// reach: where the edition's Licences page shows them, as the app's does, the chart's own
// attribution logo is off, and elsewhere, as in studio, the chart shows the logo, which links to
// TradingView (chart-credits.ts).
//
// Its parts are in lightweight/ beside it: the series' times (times.ts), prices (price-format.ts),
// the chart's options (chart-options.ts) and series (series.ts), what a screen reader says
// (describe.ts), the legend's items (legend.ts), the plot (plot.ts), the drag (drag.ts), the rows
// it sends (selection.ts), the drawing and what it holds (useLightweightChart.ts), and the views
// over the chart: its image, the plot's marker, the drag's span and Reset zoom.
import { useMemo } from 'react';

import { useChartLogoShown } from '../../shared/chart-credits.ts';
import { useChartLook } from '../../shared/chart-theme.ts';
import ChartLegend from '../../shared/custom/ChartLegend.tsx';
import { useInReport } from '../../shared/report-layout.ts';
import type { StockChartVizWidgetProps } from './config.ts';
import PrintedStockChart from './echarts.tsx';
import { ChartImage } from './lightweight/ChartImage.tsx';
import { describeStock } from './lightweight/describe.ts';
import { DragBrush } from './lightweight/DragBrush.tsx';
import { legendOf } from './lightweight/legend.ts';
import { PlotMarker } from './lightweight/PlotMarker.tsx';
import { ResetZoom } from './lightweight/ResetZoom.tsx';
import { useLightweightChart } from './lightweight/useLightweightChart.ts';
import { useStockData } from './stock-data.ts';

export { chartLocale, chartOptions } from './lightweight/chart-options.ts';
export { describeStock } from './lightweight/describe.ts';
export { priceDecimals, priceFormatOf } from './lightweight/price-format.ts';
export {
  candlesOf,
  inOrder,
  pointsOf,
  timeShift,
} from './lightweight/times.ts';

/** The Stock Chart: on Lightweight Charts on screen, and on ECharts' candlestick for print. */
export default function StockChartWidget(props: StockChartVizWidgetProps) {
  return useInReport() ? (
    <PrintedStockChart {...props} />
  ) : (
    <LightweightStockChart {...props} />
  );
}

function LightweightStockChart(props: StockChartVizWidgetProps) {
  const look = useChartLook();
  const logo = useChartLogoShown();
  const data = useStockData(props);
  const { candles, lines } = data;
  const { element, hidden, toggle, zoomed, plot, brush, resetZoom, locale } =
    useLightweightChart(props, data, look, logo);
  const { timeZone, formats, language } = locale;

  // What a screen reader says of the chart, in the chosen language, formats and time zone
  const description = useMemo(
    () => describeStock(candles, lines),
    [candles, lines, timeZone, formats, language]
  );

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        width: '100%',
      }}
    >
      <div style={{ position: 'relative', flex: 1, minHeight: 0 }}>
        <ChartImage element={element} description={description} />
        {plot && <PlotMarker plot={plot} />}
        {brush && plot && <DragBrush brush={brush} plot={plot} look={look} />}
        {zoomed && (
          <ResetZoom
            plot={plot}
            look={look}
            onReset={() => resetZoom.current()}
          />
        )}
      </div>
      <ChartLegend
        items={legendOf(candles, lines, look, hidden)}
        look={look}
        onToggle={toggle}
      />
    </div>
  );
}
