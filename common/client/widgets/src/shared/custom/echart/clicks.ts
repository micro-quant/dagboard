import { fromZoneTime } from '@microquant/model/core/utils/date-utils';
import type { ECElementEvent, ECharts, EChartsCoreOption } from 'echarts/core';

import type { KeyPoint } from './point-keys.ts';
import type { EChartProps } from './props.ts';

/**
 * Which of the option's first x and y axes are time axes, and whether the chart draws their times
 * moved into the chosen time zone.
 */
export type TimeAxis = { x: boolean; y: boolean; moved: boolean };

// A click at a pixel of the plot: its value on the x axis, the instant on a moved time axis
export function clickPlot(
  instance: ECharts,
  pixel: [number, number],
  timeAxis: TimeAxis,
  onPlotClick: EChartProps['onPlotClick']
) {
  if (!instance.containPixel({ gridIndex: 'all' }, pixel)) return;
  const x = instance.convertFromPixel({ xAxisIndex: 0 }, pixel[0]);
  if (typeof x == 'number')
    onPlotClick?.(
      instance,
      timeAxis.x && timeAxis.moved ? fromZoneTime(x) : x,
      pixel
    );
}

// A point's series' type, name and datum, as an ECharts click gives them
export function clickOf(option: EChartsCoreOption, { series, index }: KeyPoint) {
  const entry = ([option.series ?? []].flat() as {
    type?: string;
    data?: unknown[];
  }[])[series];
  const data = entry?.data?.[index];
  const { name } = (data ?? {}) as { name?: unknown };
  return {
    type: 'click',
    componentType: 'series',
    componentSubType: entry?.type,
    seriesType: entry?.type,
    seriesIndex: series,
    dataIndex: index,
    name: typeof name == 'string' ? name : '',
    data,
  } as unknown as ECElementEvent;
}
