// The Single Histogram on Apache ECharts, in the appearance's theme. It takes the
// same slots and settings as the Highcharts widget (in @microquant/widgets-highcharts): an array's
// values counted in bins, the bins of each tail in the tail color, with the values' kernel density
// estimate over them, and the Config's two y axes.
import { useMemo } from 'react';
import { t } from '@microquant/model/core/i18n/locale';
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
import { describeSingleHistogram } from '../../shared/utils/histogram-description.ts';
import { binsOf, kernelDensity } from '../../shared/utils/histogram-utils.ts';
import { histogramAxes } from '../histogram/echarts.tsx';
import type { SingleHistogramVizWidgetProps } from './config.ts';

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

/** The parts of the histogram: its tails' bins and the others, by name, each bin's count or none. */
interface SingleHistogramData {
  labels: string[];
  parts: {
    name: 'Tail Min' | 'Values' | 'Tail Max';
    counts: (number | null)[];
  }[];
  /** The values' kernel density estimate. */
  density: [number, number][];
  /** The range of values the bins span, from the first's start to the last's end, if any. */
  span?: [number, number];
}

/**
 * The histogram of the values in `binCount` bins, split as the Highcharts widget splits them: from
 * the left, the bins whose running share of the values stays within `tailMinPercent` are the low
 * tail, and those that start once `tailMaxPercent` of them are left are the high tail. A part with
 * no bins is left out. A missing, NaN or infinite value is too.
 */
export function singleHistogramData(
  values: readonly (number | null)[] | undefined,
  binCount: number,
  bandwidthFactor: number,
  tailMinPercent: number | undefined,
  tailMaxPercent: number | undefined
): SingleHistogramData {
  // The global isFinite reads the strings a float array holds NaN and the infinities as, which
  // no bin can hold: one infinity would make every bin infinitely wide
  const numbers = (values ?? []).filter(
    (value): value is number => value != null && isFinite(value)
  );
  if (!numbers.length) return { labels: [], parts: [], density: [] };
  const { counts, labels, min, max, step } = binsOf(numbers, binCount);
  // A tail whose percent isn't given has no bins
  // The shares are compared as counts, not summed as fractions, so a bin that ends exactly on a
  // tail's percent is in it, on either side
  const n = numbers.length;
  const tailMin = (tailMinPercent ?? NaN) * n;
  const tailMax = (100 - (tailMaxPercent ?? NaN)) * n;
  const parts = (['Tail Min', 'Values', 'Tail Max'] as const).map((name) => ({
    name,
    counts: counts.map((): number | null => null),
  }));
  let running = 0;
  counts.forEach((count, bin) => {
    const before = running;
    running += count;
    const part = running * 100 <= tailMin ? 0 : before * 100 >= tailMax ? 2 : 1;
    parts[part]!.counts[bin] = count;
  });
  return {
    labels,
    parts: parts.filter(({ counts }) => counts.some((count) => count != null)),
    density: kernelDensity(numbers, min, max, bandwidthFactor),
    ...(step > 0 && { span: [min, max + step] as [number, number] }),
  };
}

// The parts' names as the legend and the tooltip show them, in the chosen language
const partNames = () => ({
  'Tail Min': t('Tail Min'),
  Values: t('Values'),
  'Tail Max': t('Tail Max'),
});

/**
 * The option of a single histogram: its bins on a category axis, on the second y axis, from zero,
 * the tails' in `tailColor`, each bin full width, and the kernel density estimate on an x axis of
 * its own, hidden, on the first y axis, in the palette's first color darkened. That axis spans the
 * values the bins span, so the curve lies over the bars it estimates.
 */
export function singleHistogramOption(
  { labels, parts, density, span }: SingleHistogramData,
  config: unknown,
  look: ChartLook,
  tailColor: string
): EChartsCoreOption {
  const [densityAxis, countsAxis] = histogramAxes(config);
  const color = darken(look.colors[0]!, 0.3);
  return {
    ...baseOption(),
    // Its own, of its bins and tails, as ECharts' would read each bin's index and each curve's points
    aria: {
      enabled: true,
      label: {
        description: describeSingleHistogram(
          labels,
          parts.map(({ name, counts }) => ({
            name: partNames()[name],
            counts,
            tail: name != 'Values',
          }))
        ),
      },
    },
    grid: { left: 8, right: 8, top: 16, bottom: 8 },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    xAxis: [
      { type: 'category', data: labels, axisLabel: { hideOverlap: true } },
      {
        type: 'value',
        show: false,
        min: span?.[0] ?? 'dataMin',
        max: span?.[1] ?? 'dataMax',
      },
    ],
    yAxis: [valueAxis(densityAxis), { ...valueAxis(countsAxis), scale: false }],
    series: [
      // In one stack, as each bin is in one part only
      ...parts.map(({ name, counts }) => ({
        type: 'bar',
        name: partNames()[name],
        data: counts,
        stack: 'bins',
        xAxisIndex: 0,
        yAxisIndex: 1,
        barCategoryGap: 0,
        itemStyle: { color: name == 'Values' ? look.colors[0] : tailColor },
      })),
      {
        type: 'line',
        name: t('KDE'),
        data: density,
        xAxisIndex: 1,
        yAxisIndex: 0,
        showSymbol: false,
        lineStyle: { width: 2, color },
        itemStyle: { color },
      },
    ],
  };
}

export default function SingleHistogramChartWidget({
  inputs: {
    '': values,
    'Tail Min %': tailMinPercent,
    'Tail Max %': tailMaxPercent,
  },
  settings: {
    Config: configStr,
    'Tail Color': tailColor,
    'Number of Bins': binCount,
    'Bandwidth Factor': bandwidthFactor,
  },
}: SingleHistogramVizWidgetProps) {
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
      singleHistogramData(
        values as (number | null)[] | undefined,
        binCount!,
        bandwidthFactor!,
        tailMinPercent ?? undefined,
        tailMaxPercent ?? undefined
      ),
    [values, binCount, bandwidthFactor, tailMinPercent, tailMaxPercent]
  );
  const option = useMemo(
    () => singleHistogramOption(data, config, look, tailColor!),
    [data, config, look, tailColor]
  );
  return <EChart option={option} look={look} legend />;
}
