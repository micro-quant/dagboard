// The Stock Chart on Apache ECharts' candlestick, which draws it in a report and while a dagboard
// prints (lightweight.tsx), as SVG, which prints as vectors, since Lightweight Charts draws
// only on a canvas. It's in the appearance's theme and candles, takes the same
// slots and settings as the Highcharts widget (in @microquant/widgets-highcharts), and sends the
// same outputs: a drag across the plot selects a range, and a click a time.
import { useMemo } from 'react';
import { zoneTime } from '@microquant/model/core/utils/date-utils';
import { filterTimeseries } from '@microquant/model/dashboards/utils/timeseries-util';
import { CandlestickChart, LineChart } from 'echarts/charts';
import {
  AriaComponent,
  DataZoomInsideComponent,
  GridComponent,
  LegendComponent,
  ToolboxComponent,
  TooltipComponent,
} from 'echarts/components';
import { use, type ECharts, type EChartsCoreOption } from 'echarts/core';
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers';

import { useChartLook, type ChartLook } from '../../shared/chart-theme.ts';
import EChart from '../../shared/custom/EChart.tsx';
import {
  nearestPoint,
  rangeOfSelection,
  sameValues,
} from '../../shared/utils/chart-utils.ts';
import {
  baseOption,
  movesTimes,
  timeAxis,
  valueAxis,
  zoomSelect,
} from '../../shared/utils/echarts-option.ts';
import type { StockChartVizWidgetProps } from './config.ts';
import { describeStock } from './lightweight/describe.ts';
import { useStockData, type StockData } from './stock-data.ts';

use([
  CandlestickChart,
  LineChart,
  AriaComponent,
  DataZoomInsideComponent,
  GridComponent,
  LegendComponent,
  ToolboxComponent,
  TooltipComponent,
  CanvasRenderer,
  SVGRenderer,
]);

// The lower pane's zoom, which follows the range selected in the upper one
const PANES_ZOOM = 'panes';
// The share of the chart, between the toolbox and the time axis's labels, that the panes'
// percentages divide: the legend is the widget's (EChart.tsx)
const PLOT_TOP = 10;
const PLOT_HEIGHT = 82;

/**
 * The chart's option: the candles, and the additional lines with them, on a scale of their own, or
 * in a pane below.
 */
export function stockChartOption(
  { candles, lines, axes, linesOn }: StockData,
  look: ChartLook
): EChartsCoreOption {
  const panes = linesOn == 'pane';
  const grids = panes
    ? [0, 1].map((i) => {
        const height = axes[i]?.height ?? 50;
        const top = axes[i]?.top ?? (i == 0 ? 0 : 100 - height);
        return {
          left: 8,
          right: 8,
          top: `${PLOT_TOP + (top * PLOT_HEIGHT) / 100}%`,
          height: `${(height * PLOT_HEIGHT) / 100}%`,
        };
      })
    : [{ left: 8, right: 8, top: 32, bottom: 8 }];
  const yAxis =
    linesOn == 'candles'
      ? [valueAxis(axes[0])]
      : [
          valueAxis(axes[0]),
          panes
            ? valueAxis(axes[1], 1)
            : {
                ...valueAxis(axes[1]),
                position: 'right',
                splitLine: { show: false },
              },
        ];
  return {
    ...baseOption(),
    // What a screen reader says of it: the same as of the chart on screen, rather than ECharts' own
    // description, which reads out each point's raw time
    aria: { enabled: true, label: { description: describeStock(candles, lines) } },
    grid: grids,
    toolbox: zoomSelect(),
    tooltip: { trigger: 'axis' },
    axisPointer: panes ? { link: [{ xAxisIndex: 'all' }] } : undefined,
    dataZoom: panes
      ? [
          {
            type: 'inside',
            id: PANES_ZOOM,
            xAxisIndex: [1],
            zoomOnMouseWheel: false,
            moveOnMouseMove: false,
          },
        ]
      : undefined,
    xAxis: grids.map((_, i) => timeAxis(i, i == grids.length - 1)),
    yAxis,
    series: [
      ...candles.map(({ name, data }) => ({
        type: 'candlestick',
        name,
        // ECharts' candles are open, close, low and high
        data: data.map(([timestamp, open, high, low, close]) => [
          timestamp,
          open,
          close,
          low,
          high,
        ]),
        encode: { x: 0, y: [1, 2, 3, 4] },
        large: true,
      })),
      ...lines.map(({ name, data }, i) => ({
        type: 'line',
        name,
        data,
        color: look.colors[(candles.length + i) % look.colors.length],
        xAxisIndex: panes ? 1 : 0,
        yAxisIndex: linesOn == 'candles' ? 0 : 1,
        showSymbol: false,
        sampling: 'lttb',
        lineStyle: { width: 2 },
      })),
    ],
  };
}

export default function StockChartWidget(props: StockChartVizWidgetProps) {
  const { inputs, outputs, onWidgetUpdate } = props;
  const series = inputs[''];
  const look = useChartLook();
  const data = useStockData(props);
  const option = useMemo(() => stockChartOption(data, look), [data, look]);
  const moved = movesTimes(option as Record<string, unknown>);

  const onRange = (range: [number, number] | undefined, chart: ECharts) => {
    if (data.linesOn == 'pane') {
      chart.dispatchAction({
        type: 'dataZoom',
        dataZoomId: PANES_ZOOM,
        // The range's instants, as the chart draws them in the chosen time zone, or days as they are
        ...(range
          ? {
              startValue: moved ? zoneTime(range[0]) : range[0],
              endValue: moved ? zoneTime(range[1]) : range[1],
            }
          : { start: 0, end: 100 }),
      });
    }
    // As in Highcharts, going back to the whole range sends nothing. The range's rows are sent only
    // where they changed: the chart calls this again with each new option while zoomed, so that
    // new data under the zoom reaches the bricks that read it
    if (range) {
      const selected = filterTimeseries(
        series!,
        (timestamp) => timestamp >= range[0] && timestamp <= range[1]
      )!;
      if (sameValues(selected, outputs?.['Selected Range'])) return;
      onWidgetUpdate?.({ ...outputs, 'Selected Range': selected });
    }
  };
  const onPlotClick = (chart: ECharts, x: number, pixel: [number, number]) => {
    const point = nearestPoint(data.candles, x, () => {
      const value = chart.convertFromPixel({ yAxisIndex: 0 }, pixel[1]);
      return typeof value == 'number' ? value : undefined;
    });
    if (point === undefined) return;
    onWidgetUpdate?.({
      ...outputs,
      'Selected Timestamp': new Date(point.timestamp),
      'Selection at Timestamp': filterTimeseries(
        series!,
        (timestamp) => timestamp == point.timestamp
      )!,
    });
  };

  return (
    <EChart
      option={option}
      look={look}
      legend
      onRange={onRange}
      range={rangeOfSelection(outputs?.['Selected Range'])}
      onPlotClick={onPlotClick}
    />
  );
}
