// The Box Plot on Apache ECharts, in the appearance's theme. It takes the same slot
// and settings as the Highcharts widget (in @microquant/widgets-highcharts): a multimap whose
// `<name>-quantiles` give each box's low, quartiles, median and high, and whose `<name>-outliers`
// give its outliers, and the Config's y axis.
import { useMemo } from 'react';
import { t } from '@microquant/model/core/i18n/locale';
import { BoxplotChart, ScatterChart } from 'echarts/charts';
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
import { baseOption, valueAxis } from '../../shared/utils/echarts-option.ts';
import { axisTitleOf, yAxesOf } from '../../shared/utils/highcharts-config.ts';
import type { BoxPlotVizWidgetProps } from './config.ts';
import { describeBoxPlot } from './description.ts';

use([
  BoxplotChart,
  ScatterChart,
  AriaComponent,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  CanvasRenderer,
  SVGRenderer,
]);

/** The boxes: each one's name, its five numbers, and the outliers, by the box's place. */
interface BoxPlotData {
  names: string[];
  boxes: number[][];
  outliers: [number, number][];
}

/**
 * The boxes of a multimap, as the Highcharts widget reads it: the values of each key, which may
 * repeat, in order; a box for each key that ends `-quantiles`, in the order they come, and the
 * outliers of each key that ends `-outliers`, at the place of the box of the same name.
 */
export function boxPlotData(
  multimap: readonly (readonly [string, unknown])[] | undefined
): BoxPlotData {
  const valuesByKey = new Map<string, number[]>();
  for (const [key, value] of multimap ?? [])
    valuesByKey.set(key, [...(valuesByKey.get(key) ?? []), value as number]);
  const names: string[] = [];
  const boxes: number[][] = [];
  const outliersByName = new Map<string, number[]>();
  for (const [key, values] of valuesByKey) {
    const quantiles = key.indexOf('-quantiles');
    const outliers = key.indexOf('-outliers');
    if (quantiles >= 0) {
      names.push(key.substring(0, quantiles));
      boxes.push(values);
    } else if (outliers >= 0) {
      outliersByName.set(key.substring(0, outliers), values);
    }
  }
  return {
    names,
    boxes,
    outliers: [...outliersByName].flatMap(([name, values]) =>
      values.map((value): [number, number] => [names.indexOf(name), value])
    ),
  };
}

/**
 * The option of a box plot: its boxes on a category axis, as one series, which Highcharts names
 * "Series 1", filled with the card's background and drawn in the palette's first color, and the
 * outliers as small dots in that color, which Highcharts drew as rings, so the legend shows them.
 */
export function boxPlotOption(
  { names, boxes, outliers }: BoxPlotData,
  config: unknown,
  look: ChartLook
): EChartsCoreOption {
  const [axis] = yAxesOf(config);
  const color = look.colors[0];
  return {
    ...baseOption(),
    // Its own, naming each box's numbers, as ECharts' would read them unnamed after its index
    aria: {
      enabled: true,
      label: { description: describeBoxPlot(names, boxes, outliers) },
    },
    grid: { left: 8, right: 8, top: 16, bottom: 8 },
    tooltip: { trigger: 'item' },
    xAxis: { type: 'category', data: names },
    // Titled as on a Highcharts chart
    yAxis: { ...valueAxis(axis), name: axisTitleOf(config) },
    series: [
      {
        type: 'boxplot',
        name: t('Series {number}', { number: 1 }),
        data: boxes,
        itemStyle: { color: look.background, borderColor: color },
      },
      {
        type: 'scatter',
        name: t('Outlier'),
        data: outliers,
        symbolSize: 5,
        itemStyle: { color },
      },
    ],
  };
}

export default function BoxPlotWidget({
  inputs: { '': multimap },
  settings: { Config: configStr },
}: BoxPlotVizWidgetProps) {
  const look = useChartLook();
  const config = useMemo(() => {
    try {
      return JSON.parse(configStr!);
    } catch {
      console.error(`Invalid JSON for: Config`);
      return {};
    }
  }, [configStr]);
  const data = useMemo(() => boxPlotData(multimap), [multimap]);
  const option = useMemo(
    () => boxPlotOption(data, config, look),
    [data, config, look]
  );
  return <EChart option={option} look={look} legend />;
}
