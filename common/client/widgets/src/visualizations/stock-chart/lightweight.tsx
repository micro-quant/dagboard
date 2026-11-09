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
import { t } from '@microquant/model/core/i18n/locale';
import {
  useMemo,
  useRef,
  type FocusEvent,
  type KeyboardEvent,
} from 'react';

import { useChartLogoShown } from '../../shared/chart-credits.ts';
import { useChartLook } from '../../shared/chart-theme.ts';
import {
  ChartFocusRing,
  focusChartBox,
  focusVisible,
  useChartBoxFocus,
} from '../../shared/custom/chart-focus.tsx';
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
  const {
    element,
    hidden,
    toggle,
    zoomed,
    plot,
    brush,
    resetZoom,
    keys,
    spoken,
    locale,
  } = useLightweightChart(props, data, look, logo);
  const { timeZone, formats, language } = locale;
  const box = useRef<HTMLDivElement>(null);
  const boxFocus = useChartBoxFocus();

  // What a screen reader says of the chart, in the chosen language, formats and time zone
  const description = useMemo(
    () => describeStock(candles, lines),
    [candles, lines, timeZone, formats, language]
  );

  // The plot is one Tab stop, whose keys move along the times and select one, as a click does.
  // Only the box's own keys: Enter on its Reset zoom button presses the button
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    if (event.key == 'Escape') {
      keys.current.hide();
      return;
    }
    const done =
      event.key == 'Enter' || event.key == ' '
        ? keys.current.select()
        : keys.current.move(event.key);
    if (done) event.preventDefault();
  };
  // Only a focus from the keyboard shows a time: a click shows the crosshair where it is
  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    boxFocus.onFocus(event);
    if (event.target === event.currentTarget && focusVisible(event.currentTarget))
      keys.current.show();
  };
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    boxFocus.onBlur(event);
    if (event.target === event.currentTarget) keys.current.hide();
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        width: '100%',
      }}
    >
      <div
        ref={box}
        tabIndex={0}
        role="group"
        aria-label={t(
          'Points: the arrow keys move between them, and Enter selects one'
        )}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={onBlur}
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 0,
          outline: 'none',
        }}
      >
        {boxFocus.ringed && <ChartFocusRing />}
        <ChartImage element={element} description={description} />
        {plot && <PlotMarker plot={plot} />}
        {brush && plot && <DragBrush brush={brush} plot={plot} look={look} />}
        <div aria-live="polite" style={VISUALLY_HIDDEN}>
          {spoken}
        </div>
        {zoomed && (
          <ResetZoom
            plot={plot}
            look={look}
            onReset={() => {
              focusChartBox(box.current);
              resetZoom.current();
            }}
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

// Read by a screen reader, and not drawn
const VISUALLY_HIDDEN = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
} as const;
