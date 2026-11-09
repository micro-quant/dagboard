// The Regression Chart on Apache ECharts, in the appearance's theme. It takes the
// same slots and settings as the Highcharts widget (in @microquant/widgets-highcharts): the points
// of Y against each of X's series, the line of the estimated Y, and, if the settings show them,
// error bars from each estimate to its observed point. A drag across the plot zooms, as Highcharts'
// did.
import { useMemo } from 'react';
import { t } from '@microquant/model/core/i18n/locale';
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import {
  seriesToErrorBars,
  seriesToRegressionData,
} from '@microquant/model/dashboards/utils/timeseries-util';
import { CustomChart, LineChart, ScatterChart } from 'echarts/charts';
import {
  AriaComponent,
  GridComponent,
  LegendComponent,
  ToolboxComponent,
  TooltipComponent,
} from 'echarts/components';
import { use, type EChartsCoreOption } from 'echarts/core';
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers';

import { useChartLook, type ChartLook } from '../../shared/chart-theme.ts';
import EChart from '../../shared/custom/EChart.tsx';
import {
  baseOption,
  valueAxis,
  zoomSelect,
} from '../../shared/utils/echarts-option.ts';
import {
  axisTitleOf,
  markersOf,
  yAxesOf,
  type YAxisConfig,
} from '../../shared/utils/highcharts-config.ts';
import type { RegressionChartVizWidgetProps } from './config.ts';
import { describeRegression } from './description.ts';

use([
  CustomChart,
  LineChart,
  ScatterChart,
  AriaComponent,
  GridComponent,
  LegendComponent,
  ToolboxComponent,
  TooltipComponent,
  CanvasRenderer,
  SVGRenderer,
]);

/** The regression of Y on one of X's series. */
export interface Regression {
  /** X's id and Y's, which title the axes. */
  x: string;
  y: string;
  /** The observed points: each X value, and Y's at its time. */
  points: number[][];
  /** The estimated Y at each X value. */
  fit: number[][];
  /** At each time with an estimate and an observed Y: [X, estimate, observed]. */
  errorBars: number[][];
}

/** Whether a series has values: an estimated Y has none until an arc brings one. */
const hasValues = (series: TableType | undefined): series is TableType =>
  series != undefined && series.some(({ values }) => values.length > 0);

/**
 * The regressions of Y on each of X's series, by id, as the Highcharts widget draws them: each with
 * the estimated Y's points, against the first of X's series.
 */
export function regressionsOf(
  y: TableType | undefined,
  x: TableType | undefined,
  estimatedY: TableType | undefined
): Regression[] {
  if (y == undefined || x == undefined) return [];
  const fit = hasValues(estimatedY)
    ? (seriesToRegressionData(estimatedY, x)[0]?.data ?? [])
    : [];
  const errorBars = hasValues(estimatedY)
    ? seriesToErrorBars(y, estimatedY, x)
    : [];
  return seriesToRegressionData(y, x).map(({ name, data }, i) => {
    const [xId = '', yId = ''] = name.split('/');
    return {
      x: xId,
      y: yId,
      points: data,
      fit,
      errorBars: errorBars[i]?.data ?? [],
    };
  });
}

/** Half the width of an error bar's whiskers, in pixels. */
const WHISKER = 4;

/** The title the Config gives the x axis, as Highcharts' `xAxis.title.text`, or its first one's. */
export function xAxisTitleOf(config: unknown): string | undefined {
  const options = (value: unknown): Record<string, unknown> | undefined =>
    typeof value == 'object' && value != null
      ? (value as Record<string, unknown>)
      : undefined;
  const xAxis = options(config)?.xAxis;
  const title = options(
    options(Array.isArray(xAxis) ? xAxis[0] : xAxis)?.title
  )?.text;
  return typeof title == 'string' && title != '' ? title : undefined;
}

/**
 * The option of a regression chart: each regression's points, named by Y's id, or by X's when
 * there are several, as the axes' titles name the rest, its line and its error bars, which
 * go with the line in the legend, as Highcharts links them to it. Without an estimated Y, as for points colored by group,
 * there are only the points. The y axis takes the Config's options and the first regression's Y
 * id as its title, and the x axis the Config's title, or the X id when there's one regression. A
 * lone name has no legend, as its axes name it, nor ECharts' own, which would draw over the
 * x axis's title.
 */
export function regressionOption(
  regressions: readonly Regression[],
  errorBars: boolean,
  config: unknown,
  look: ChartLook
): EChartsCoreOption {
  const axis: YAxisConfig | undefined = yAxesOf(config)[0];
  const first = regressions[0];
  const several = regressions.length > 1;
  const option = {
    ...baseOption(),
    // Its own, of what is plotted against what, as ECharts' would read each point's raw X and Y
    aria: {
      enabled: true,
      label: { description: describeRegression(regressions) },
    },
    grid: { left: 8, right: 8, top: 32, bottom: 8 },
    toolbox: zoomSelect(),
    tooltip: { trigger: 'item' },
    // As Highcharts' x axes, with no grid lines
    xAxis: {
      ...valueAxis({
        title: xAxisTitleOf(config) ?? (several ? undefined : first?.x),
        log: false,
        opposite: false,
        plotLines: [],
      }),
      position: 'bottom',
      nameGap: 32,
      splitLine: { show: false },
    },
    yAxis: valueAxis({
      ...(axis ?? { log: false, opposite: false, plotLines: [] }),
      // Y's id, unless the Config titles the axis, or leaves it untitled
      title: first ? axisTitleOf(config, 0, first.y) : axisTitleOf(config),
    }),
    series: regressions.flatMap(({ x, y, points, fit, errorBars: bars }) => [
      {
        type: 'scatter',
        name: several ? x : y,
        data: points,
        symbolSize: 8,
      },
      ...(fit.length == 0
        ? []
        : [
            {
              type: 'line',
              name: t('Linear Regression'),
              data: fit,
              // As Highcharts' lines in the theme, with no markers unless the Config shows them
              showSymbol: markersOf(config) ?? false,
            },
          ]),
      ...(errorBars && fit.length > 0
        ? [
            {
              type: 'custom',
              name: t('Linear Regression'),
              // As the Highcharts widget: each estimate joined to the observed Y at its own time, so
              // an estimate with no observed point, as when a Y is NaN or missing, has no error bar
              data: bars,
              encode: { x: 0, y: [1, 2] },
              renderItem: errorBar(look.text),
            },
          ]
        : []),
    ]),
  };
  const names = new Set(option.series.map(({ name }) => name));
  return names.size > 1 ? option : { ...option, legend: { show: false } };
}

type Api = {
  value(dimension: number): number;
  coord(point: number[]): number[];
};

// Draws an error bar, from a point's estimate to its observed value, with whiskers at each end
const errorBar = (color: string) => (_params: unknown, api: Api) => {
  const [x, low] = api.coord([api.value(0), api.value(1)]) as [number, number];
  const [, high] = api.coord([api.value(0), api.value(2)]) as [number, number];
  const style = { stroke: color, lineWidth: 1 };
  const line = (x1: number, y1: number, x2: number, y2: number) => ({
    type: 'line',
    shape: { x1, y1, x2, y2 },
    style,
  });
  return {
    type: 'group',
    children: [
      line(x, low, x, high),
      line(x - WHISKER, low, x + WHISKER, low),
      line(x - WHISKER, high, x + WHISKER, high),
    ],
  };
};

export default function RegressionChartWidget({
  inputs: { Y: y, X: x, 'Estimated Y': estimatedY },
  settings: { Config: configStr, 'Display Errorbars': errorBars },
}: RegressionChartVizWidgetProps) {
  const look = useChartLook();
  const config = useMemo(() => {
    try {
      return JSON.parse(configStr!);
    } catch {
      console.error(`Invalid JSON for: Config`);
      return {};
    }
  }, [configStr]);
  const regressions = useMemo(
    () => regressionsOf(y, x, estimatedY),
    [y, x, estimatedY]
  );
  const option = useMemo(
    () => regressionOption(regressions, errorBars ?? false, config, look),
    [regressions, errorBars, config, look]
  );
  // A legend only for more than one name: a lone series' axes already name it
  const legend = (option.legend as { show?: boolean }).show !== false;
  // A drag zooms in, and Reset zoom out, with no output
  return (
    <EChart
      option={option}
      look={look}
      legend={legend}
      onRange={() => undefined}
    />
  );
}
