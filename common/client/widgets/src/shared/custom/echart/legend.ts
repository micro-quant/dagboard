import type { ECharts, EChartsCoreOption } from 'echarts/core';

import type { ChartLook } from '../../chart-theme.ts';
import type { LegendItem, LegendMarker } from '../ChartLegend.tsx';

/**
 * The series in a chart's legend, as ECharts' own legend lists them: each series by its name, or
 * each of a pie's slices, in the colors the chart gives them.
 */
export function legendOf(
  chart: ECharts,
  option: EChartsCoreOption,
  look: ChartLook
): LegendItem[] {
  const colorOf = (finder: Record<string, number>) => {
    const color = chart.getVisual(finder, 'color');
    return typeof color == 'string' ? color : look.text;
  };
  const series = [option.series ?? []].flat() as {
    type?: string;
    name?: string;
    data?: unknown[];
    symbol?: string;
    symbolRotate?: number;
  }[];
  const items = series.flatMap((entry, seriesIndex): LegendItem[] => {
    if (entry.type == 'pie')
      return (entry.data ?? []).flatMap((slice, dataIndex) => {
        const { name } = (slice ?? {}) as { name?: unknown };
        return typeof name == 'string'
          ? [
              {
                name,
                color: colorOf({ seriesIndex, dataIndex }),
                symbol: 'rect',
                shown: true,
              },
            ]
          : [];
      });
    if (typeof entry.name != 'string') return [];
    return [
      {
        name: entry.name,
        color: colorOf({ seriesIndex }),
        symbol:
          entry.type == 'line'
            ? 'line'
            : entry.type == 'scatter'
              ? 'circle'
              : 'rect',
        marker: markerOf(entry.symbol, entry.symbolRotate),
        shown: true,
      },
    ];
  });
  // ECharts' legend lists a name once, with the first marker its series set, such as a scatter's
  // points under its trend line
  const marked = (name: string) =>
    items.find((item) => item.name == name && item.marker)?.marker;
  return items
    .filter(
      (item, index) =>
        items.findIndex((other) => other.name == item.name) == index
    )
    .map((item) => ({ ...item, marker: marked(item.name) }));
}

// The Highcharts marker an ECharts symbol draws, as the widgets map them
function markerOf(
  symbol: string | undefined,
  rotate: number | undefined
): LegendMarker | undefined {
  if (symbol == 'rect') return 'square';
  if (symbol == 'triangle') return rotate == 180 ? 'triangle-down' : 'triangle';
  return symbol == 'circle' || symbol == 'diamond' ? symbol : undefined;
}
