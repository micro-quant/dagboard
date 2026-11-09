// The Fan Chart on Apache ECharts, in the appearance's theme. It takes the same
// slots and settings as the Highcharts widget (in @microquant/widgets-highcharts): each series'
// main line over time, and the bands between its up and down fields, with the Config's y axis, and
// its legend only if the Config shows it. It sends the same outputs: a drag across the plot selects
// a range, and a click the time of the nearest main line's point.
import { useMemo } from 'react';
import {
  filterTimeseries,
  seriesToTimeseriesWithSymbolMappedChartData,
  valueByFieldByTimestampBySymbolToMultipleSeriesData,
  type TimeSeriesIdColMapping,
} from '@microquant/model/dashboards/utils/timeseries-util';
import { LineChart } from 'echarts/charts';
import {
  AriaComponent,
  GridComponent,
  LegendComponent,
  ToolboxComponent,
  TooltipComponent,
} from 'echarts/components';
import { use, type ECharts, type EChartsCoreOption } from 'echarts/core';
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers';

import { useChartLook, type ChartLook } from '../../shared/chart-theme.ts';
import EChart from '../../shared/custom/EChart.tsx';
import { describeTimeSeries } from '../../shared/utils/chart-description.ts';
import {
  nearestPoint,
  rangeOfSelection,
  sameValues,
} from '../../shared/utils/chart-utils.ts';
import {
  baseOption,
  timeAxis,
  valueAxis,
  zoomSelect,
} from '../../shared/utils/echarts-option.ts';
import {
  legendEnabledOf,
  markersOf,
  yAxesOf,
} from '../../shared/utils/highcharts-config.ts';
import type { FanChartVizWidgetProps } from './config.ts';

use([
  LineChart,
  AriaComponent,
  GridComponent,
  LegendComponent,
  ToolboxComponent,
  TooltipComponent,
  CanvasRenderer,
  SVGRenderer,
]);

/**
 * A series of the fan, as the series' fields give it: a main line, of type `line`, whose points are
 * a time and a value, or a band, whose points are a time and its up and down values. A value or a
 * bound is null where it's missing, a gap.
 */
export interface FanSeries {
  name: string;
  data: number[][];
  type?: string;
}

/**
 * The option of a fan chart: its main lines, 4 wide and above the bands, with no markers unless the
 * Config shows them, and its bands, a third opaque with no line, each in the palette's color in its
 * place, as Highcharts colors them. A band is a line at its lower edge and its width stacked on it,
 * which neither take clicks nor tooltips, as in the Highcharts widget.
 */
export function fanChartOption(
  fans: readonly FanSeries[],
  config: unknown,
  look: ChartLook
): EChartsCoreOption {
  const [axis] = yAxesOf(config);
  const markers = markersOf(config) ?? false;
  return {
    ...baseOption(),
    // The legend is the widget's, if the Config shows it (EChart.tsx)
    legend: { show: false },
    aria: {
      enabled: true,
      label: {
        description: describeTimeSeries(
          'fan',
          fans.filter(({ type }) => type == 'line')
        ),
      },
    },
    grid: { left: 8, right: 8, top: 32, bottom: 8 },
    toolbox: zoomSelect(),
    tooltip: { trigger: 'axis' },
    // Its dates as the other charts' time axes write them, in the chosen language and time zone
    xAxis: timeAxis(),
    yAxis: valueAxis(axis),
    series: fans.flatMap(({ name, data, type }, index): object[] => {
      const color = look.colors[index % look.colors.length];
      if (type == 'line')
        return [
          {
            type: 'line',
            name,
            data,
            z: 3,
            showSymbol: markers,
            sampling: 'lttb',
            lineStyle: { width: 4, color },
            itemStyle: { color },
          },
        ];
      const band = {
        type: 'line',
        stack: `band ${index}`,
        // Its width stacks on its edge, whatever their signs
        stackStrategy: 'all',
        symbol: 'none',
        lineStyle: { width: 0 },
        silent: true,
        tooltip: { show: false },
      };
      // A time missing either bound is a gap in both, not a band to 0, where Math.min and the
      // difference would read null
      const bounded = ([, up, down]: number[]) => up != null && down != null;
      return [
        {
          ...band,
          data: data.map((point) => {
            const [at, up, down] = point;
            return [at, bounded(point) ? Math.min(up!, down!) : null];
          }),
        },
        {
          ...band,
          name,
          data: data.map((point) => {
            const [at, up, down] = point;
            return [at, bounded(point) ? Math.abs(up! - down!) : null];
          }),
          areaStyle: { color, opacity: 1 / 3 },
          itemStyle: { color },
        },
      ];
    }),
  };
}

export default function FanChartWidget({
  inputs: { '': series },
  outputs,
  settings: {
    Config: configStr,
    'Specific Series': specificSeries,
    'Additional Lines': additionalLines,
    'ID Column Regexp': groupRegExp,
    'Main Field': main,
    'Up Field': up,
    'Down Field': down,
  },
  onWidgetUpdate,
}: FanChartVizWidgetProps) {
  const look = useChartLook();
  const config = useMemo(() => {
    try {
      return JSON.parse(configStr!);
    } catch {
      console.error(`Invalid JSON for: Config`);
      return {};
    }
  }, [configStr]);
  const fans = useMemo((): FanSeries[] => {
    if (series == undefined) return [];
    const idColMapping: TimeSeriesIdColMapping = {
      additionalLines: [...additionalLines],
      groupRegExp: groupRegExp!,
      main: main!,
      up: up!,
      down: down!,
    };
    return seriesToTimeseriesWithSymbolMappedChartData(
      series,
      idColMapping,
      valueByFieldByTimestampBySymbolToMultipleSeriesData,
      [...specificSeries]
    ) as FanSeries[];
  }, [series, specificSeries, additionalLines, groupRegExp, main, up, down]);
  const option = useMemo(
    () => fanChartOption(fans, config, look),
    [fans, config, look]
  );

  // As the Line Chart does, going back to the whole range clears the range: an empty one
  // The range's rows, sent only where they changed: the chart calls it again with each new
  // option while zoomed, so that new data under the zoom reaches the bricks that read it
  const onRange = (range: [number, number] | undefined) => {
    const selected = filterTimeseries(
      series!,
      range
        ? (timestamp) => timestamp >= range[0] && timestamp <= range[1]
        : () => false
    )!;
    if (sameValues(selected, outputs?.['Selected Range'])) return;
    onWidgetUpdate?.({ ...outputs, 'Selected Range': selected });
  };
  // As Highcharts' click on a main line's point, the bands taking none: that point's time
  const onPlotClick = (chart: ECharts, x: number, pixel: [number, number]) => {
    const lines = fans.filter(({ type }) => type == 'line');
    const point = nearestPoint(lines, x, () => {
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
      legend={legendEnabledOf(config) ?? false}
      onRange={onRange}
      range={rangeOfSelection(outputs?.['Selected Range'])}
      onPlotClick={onPlotClick}
    />
  );
}
