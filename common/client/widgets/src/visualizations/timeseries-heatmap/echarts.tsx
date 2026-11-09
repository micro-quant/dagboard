// The Timeseries Heatmap on Apache ECharts, in the appearance's theme. It takes the
// same slots and settings as the Highcharts widget (in @microquant/widgets-highcharts), and draws
// the same cells: a column for each day, with every day between the first and the last, a row for
// each time of day, from the earliest at the top, colored on the Highcharts widget's blue to red
// axis, or the Config's color axis, its bounds and stops.
import { useMemo } from 'react';
import {
  localDay,
  localMoment,
  utcDay,
} from '@microquant/model/core/utils/date-utils';
import {
  timeSeriesToLargeHeatmapData,
  type DayAndTime,
} from '@microquant/model/dashboards/utils/timeseries-util';
import { useLocaleChoice } from '@microquant/ui-kit/core/i18n/useT.ts';
import { HeatmapChart } from 'echarts/charts';
import {
  AriaComponent,
  GridComponent,
  TooltipComponent,
  VisualMapComponent,
} from 'echarts/components';
import { format, use, type EChartsCoreOption } from 'echarts/core';
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers';

import { neutralOn, useChartLook } from '../../shared/chart-theme.ts';
import EChart from '../../shared/custom/EChart.tsx';
import { colorBarBound, formatChartNumber } from '../../shared/utils/chart-utils.ts';
import { describeHeatmap } from '../../shared/utils/chart-description.ts';
import { baseOption, formatTime } from '../../shared/utils/echarts-option.ts';
import { colorAxisOf } from '../../shared/utils/highcharts-config.ts';
import { evenColors, showsColorBar } from '../heatmap/echarts.tsx';
import type { TimeseriesHeatmapVizWidgetProps } from './config.ts';

use([
  HeatmapChart,
  AriaComponent,
  GridComponent,
  TooltipComponent,
  VisualMapComponent,
  CanvasRenderer,
  SVGRenderer,
]);

/** The Highcharts widget's color axis, from blue at the low end, through white, to red. */
const STOPS: [number, string][] = [
  [0, '#352de7'],
  [0.35, '#907df6'],
  [0.5, '#ffffff'],
  [0.65, '#ff78a8'],
  [1, '#e31717'],
];

/** The heatmap's cells: each at the start of its day, its time of day's row, and its value. */
interface TimeseriesHeatmapData {
  cells: { x: number; y: number; value: number }[];
  /** The times of day, such as `18:30`, in order. */
  categories: string[];
  /** The series' symbol, which heads the tooltip. */
  symbol: string;
}

/**
 * Where a time falls in the chosen time zone, or the browser's where it's "Automatic": the
 * start of its day, and its time of day, such as "18:30".
 */
export const zoneDayAndTime: DayAndTime = (timestamp) => ({
  day: localDay(utcDay(timestamp)).getTime(),
  time: localMoment(timestamp).format('HH:mm'),
});

/**
 * Each day from the first cell's to the last's, as the starts of the days, in the chosen time zone,
 * or the browser's where it's "Automatic".
 */
export function daysOf(cells: readonly { x: number }[]): number[] {
  if (!cells.length) return [];
  // Not Math.min(...xs), which runs out of stack on a long series
  const first = cells.reduce(
    (least, cell) => Math.min(least, cell.x),
    Infinity
  );
  const last = cells.reduce((most, cell) => Math.max(most, cell.x), -Infinity);
  const days: number[] = [];
  // Day by day as a date input carries them, at their starts in UTC, so a day of 23 or 25 hours
  // where the clocks change is still one day
  for (let day = utcDay(new Date(first)).getTime(); ; day += 86_400_000) {
    const start = localDay(new Date(day)).getTime();
    if (start > last) return days;
    days.push(start);
  }
}

/**
 * The chart's option: the cells on a column for each day, labelled with the month where it starts,
 * and a row for each time of day, colored within the values, or the Config's bounds, on its stops,
 * with a white one as the card's grey on a card of `background` (`neutralOn`), as the Heatmap's.
 */
export function timeseriesHeatmapOption(
  { cells, categories, symbol }: TimeseriesHeatmapData,
  config: unknown,
  background = '#ffffff'
): EChartsCoreOption {
  const days = daysOf(cells);
  const column = new Map(days.map((day, index) => [day, index]));
  const axis = colorAxisOf(config);
  const values = cells.map((cell) => cell.value);
  const min =
    axis.min ??
    (values.length ? values.reduce((least, v) => Math.min(least, v)) : 0);
  const max =
    axis.max ??
    (values.length ? values.reduce((most, v) => Math.max(most, v)) : 1);
  const { legend: _legend, ...base } = baseOption();
  const monthOf = (day: number) => localMoment(new Date(day)).month();
  // Each day and time of day with no value is a blank cell
  const blanks = Math.max(0, days.length * categories.length - cells.length);
  return {
    ...base,
    // Not ECharts' own, which reads each cell as its day's timestamp and its indexes
    aria: {
      enabled: true,
      label: {
        description: describeHeatmap({
          rows: categories,
          columns: days.map((day) => formatTime(day, '{d} {MMM}, {yyyy}')),
          values: [...values, ...Array<undefined>(blanks).fill(undefined)],
        }),
      },
    },
    grid: { left: 8, right: 16, top: 8, bottom: 56, containLabel: true },
    tooltip: {
      // The tooltip is HTML, and the symbol is the data's
      formatter: ({ value }: { value: [number, number, number] }) =>
        `${format.encodeHTML(symbol)}<br/>${formatTime(days[value[0]]!, '{d} {MMM}, {yyyy}')}<br/><b>${format.encodeHTML(formatChartNumber(value[2]))}</b>`,
    },
    xAxis: {
      type: 'category',
      data: days,
      axisTick: { show: false },
      axisLabel: {
        // The month, where it starts, as Highcharts' `{value:%b}` labels the axis
        interval: (index: number, day: string) =>
          index == 0 || monthOf(Number(day)) != monthOf(days[index - 1]!),
        formatter: (day: string) => formatTime(Number(day), '{MMM}'),
      },
    },
    yAxis: { type: 'category', data: categories, inverse: true },
    visualMap: {
      type: 'continuous',
      // Not without values, where its bounds would be made up, unless the Config gives them
      show: showsColorBar(values, axis),
      min,
      max,
      calculable: false,
      orient: 'horizontal',
      left: 'center',
      bottom: 0,
      itemWidth: 12,
      itemHeight: 200,
      text: [max, min].map(colorBarBound),
      inRange: { color: neutralOn(evenColors(axis.stops ?? STOPS), background) },
    },
    series: [
      {
        type: 'heatmap',
        data: cells.map((cell) => [column.get(cell.x), cell.y, cell.value]),
        progressive: 0,
      },
    ],
  };
}

export default function TimeseriesHeatmapWidget({
  inputs: { '': series },
  settings: { Config: configStr, 'Id Regex': idRegex },
}: TimeseriesHeatmapVizWidgetProps) {
  const look = useChartLook();
  // Its days and times of day are in the chosen time zone, its months and color bar in the chosen
  // language and formats
  const { timeZone, language, formats } = useLocaleChoice();
  const config = useMemo(() => {
    try {
      return JSON.parse(configStr!);
    } catch {
      console.error(`Invalid JSON for: Config`);
      return {};
    }
  }, [configStr]);
  const data: TimeseriesHeatmapData = useMemo(() => {
    if (series === undefined) return { cells: [], categories: [], symbol: '' };
    const { data, symbol, categories } = timeSeriesToLargeHeatmapData(
      series,
      idRegex!,
      zoneDayAndTime
    );
    return {
      cells: data.map(({ x, y, value }) => ({ x, y: Number(y), value })),
      categories,
      symbol,
    };
  }, [series, idRegex, timeZone]);
  const option = useMemo(
    () => timeseriesHeatmapOption(data, config, look.background),
    // timeseriesHeatmapOption reads the language and formats itself
    [data, config, look.background, language, formats]
  );

  return <EChart option={option} look={look} />;
}
