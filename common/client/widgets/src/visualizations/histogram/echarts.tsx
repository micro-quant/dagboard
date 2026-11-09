// The Histogram on Apache ECharts, in the appearance's theme. It takes the same
// slots and settings as the Highcharts widget (in @microquant/widgets-highcharts): each series'
// values counted in bins, side by side, with its kernel density estimate and normal distribution
// over them, if the settings show them, and the Config's two y axes.
import { useMemo } from 'react';
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { BarChart, LineChart } from 'echarts/charts';
import {
  AriaComponent,
  GridComponent,
  LegendComponent,
  TooltipComponent,
} from 'echarts/components';
import { use, type EChartsCoreOption } from 'echarts/core';
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers';

import { useChartLook, type ChartLook } from '../../shared/chart-theme.ts';
import EChart from '../../shared/custom/EChart.tsx';
import { darken } from '../../shared/utils/colors-util.ts';
import { baseOption, valueAxis } from '../../shared/utils/echarts-option.ts';
import { describeHistogram } from '../../shared/utils/histogram-description.ts';
import {
  axisTitleOf,
  yAxesOf,
  type YAxisConfig,
} from '../../shared/utils/highcharts-config.ts';
import {
  binsOf,
  kernelDensity,
  normalDensity,
  normalized,
} from '../../shared/utils/histogram-utils.ts';
import type { HistogramVizWidgetProps } from './config.ts';

use([
  BarChart,
  LineChart,
  AriaComponent,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  CanvasRenderer,
  SVGRenderer,
]);

/** A curve over the bins: the series it's of, and its points. */
export interface Curve {
  name: string;
  data: [number, number][];
  /** The range of values its series' bins span, from the first's start to the last's end. */
  span?: [number, number];
}

/** The histogram's bins and curves. */
interface HistogramData {
  /** Each bin's label: where it starts in each series, joined by a slash. */
  labels: string[];
  /** Each series' count of values in each bin. */
  bars: { name: string; labels: string[]; counts: number[] }[];
  /** Each series' kernel density estimate, scaled to add up to 1. */
  densities: Curve[];
  /** Each series' normal distribution. */
  normals: Curve[];
}

/**
 * The histogram of a series' values, by id: each id's values in `binCount` bins, and its curves,
 * as the settings show them. A row with no id or timestamp, or no number, is left out.
 */
export function histogramData(
  series: TableType | undefined,
  binCount: number,
  bandwidthFactor: number,
  showDensity: boolean,
  showNormal: boolean
): HistogramData {
  const data: HistogramData = {
    labels: new Array<string>(Math.max(binCount, 1)).fill(''),
    bars: [],
    densities: [],
    normals: [],
  };
  const column = (name: string) => series?.find((col) => col.name == name);
  const [ids, timestamps, values] = ['id', 'timestamp', ''].map(column);
  if (!ids || !timestamps || !values) return data;
  const valuesById: Record<string, number[]> = {};
  values.values.forEach((value, row) => {
    const id = ids.values[row] as string | null;
    if (
      typeof value != 'number' ||
      isNaN(value) ||
      id == null ||
      timestamps.values[row] == null
    )
      return;
    (valuesById[id] ??= []).push(value);
  });
  for (const [name, idValues] of Object.entries(valuesById)) {
    const { counts, labels, min, max, step } = binsOf(idValues, binCount);
    // Its curves lie over its bars, on the scale they span
    const span =
      step > 0 ? { span: [min, max + step] as [number, number] } : {};
    labels.forEach((label, bin) => {
      data.labels[bin] = data.labels[bin]
        ? `${data.labels[bin]}/${label}`
        : label;
    });
    data.bars.push({ name, labels, counts });
    if (showDensity)
      data.densities.push({
        name,
        data: normalized(kernelDensity(idValues, min, max, bandwidthFactor)),
        ...span,
      });
    if (showNormal)
      data.normals.push({
        name,
        data: normalDensity(idValues, min, max),
        ...span,
      });
  }
  return data;
}

/**
 * The y axes of a histogram's Config: its first for the curves, and its second for the counts, as
 * the Highcharts widget gives them, or its one for both, each titled as on a Highcharts chart.
 */
export function histogramAxes(config: unknown): YAxisConfig[] {
  const axes = yAxesOf(config);
  const both =
    typeof config == 'object' &&
    config !== null &&
    Array.isArray((config as { yAxis?: unknown }).yAxis);
  return [0, both ? 1 : 0].map((index) => ({
    ...(axes[index] ?? { log: false, opposite: false, plotLines: [] }),
    title: axisTitleOf(config, index),
  }));
}

/**
 * The option of a histogram: its bins on a category axis, each series' bars side by side in each,
 * with no gap, as the Highcharts widget sets Highcharts' columns, on the second y axis, from zero.
 * Each curve is on an x axis of its own, hidden, which spans the values its series' bins span, so
 * that it lies over its series' bars, on the first y axis, in its series' color darkened.
 */
export function histogramOption(
  { labels, bars, densities, normals }: HistogramData,
  config: unknown,
  look: ChartLook
): EChartsCoreOption {
  const [curvesAxis, countsAxis] = histogramAxes(config);
  // Each series' curves, in its color, darkened
  const curves = [densities, normals].flatMap((kind) =>
    kind.map((curve, index) => ({
      ...curve,
      color: darken(look.colors[index % look.colors.length]!, 0.3),
    }))
  );
  return {
    ...baseOption(),
    // Its own, of its bins, as ECharts' would read each bin's index and each curve's points
    aria: { enabled: true, label: { description: describeHistogram(bars) } },
    grid: { left: 8, right: 8, top: 16, bottom: 8 },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    xAxis: [
      { type: 'category', data: labels, axisLabel: { hideOverlap: true } },
      ...curves.map(({ span }) => ({
        type: 'value',
        show: false,
        min: span?.[0] ?? 'dataMin',
        max: span?.[1] ?? 'dataMax',
      })),
    ],
    yAxis: [valueAxis(curvesAxis), { ...valueAxis(countsAxis), scale: false }],
    series: [
      ...bars.map(({ name, counts }) => ({
        type: 'bar',
        name,
        data: counts,
        xAxisIndex: 0,
        yAxisIndex: 1,
        barGap: 0,
        barCategoryGap: 0,
      })),
      ...curves.map(({ name, data, color }, index) => ({
        type: 'line',
        name,
        data,
        xAxisIndex: index + 1,
        yAxisIndex: 0,
        showSymbol: false,
        lineStyle: { width: 2, color },
        itemStyle: { color },
      })),
    ],
  };
}

export default function HistogramChartWidget({
  inputs: { '': series },
  settings: {
    'Bandwidth Factor': bandwidthFactor,
    'Number of Bins': binCount,
    Config: configStr,
    'Show KDE': showDensity,
    'Show Normal Distribution': showNormal,
  },
}: HistogramVizWidgetProps) {
  const look = useChartLook();
  const config = useMemo(() => {
    try {
      return JSON.parse(configStr!);
    } catch {
      console.error(`Invalid JSON for: Config`);
      return {};
    }
  }, [configStr]);
  const data = useMemo(
    () =>
      histogramData(
        series,
        binCount!,
        bandwidthFactor!,
        showDensity!,
        showNormal!
      ),
    [series, binCount, bandwidthFactor, showDensity, showNormal]
  );
  const option = useMemo(
    () => histogramOption(data, config, look),
    [data, config, look]
  );
  return <EChart option={option} look={look} legend />;
}
