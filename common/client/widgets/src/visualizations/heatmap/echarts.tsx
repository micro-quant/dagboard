// The Heatmap on Apache ECharts, in the appearance's theme and color axis.
// It takes the same slots and settings as the Highcharts widget (in
// @microquant/widgets-highcharts), and reads the Config's color axis, its bounds and stops, and its
// data labels, which it draws as the Highcharts widget does.
import { useLocaleChoice } from '@microquant/ui-kit/core/i18n/useT.ts';
import { useMemo } from 'react';
import { HeatmapChart } from 'echarts/charts';
import {
  AriaComponent,
  GridComponent,
  TooltipComponent,
  VisualMapComponent,
} from 'echarts/components';
import {
  color,
  format,
  graphic,
  use,
  type EChartsCoreOption,
} from 'echarts/core';
import { LabelLayout } from 'echarts/features';
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers';

import {
  neutralOn,
  useChartLook,
  type ChartLook,
} from '../../shared/chart-theme.ts';
import EChart from '../../shared/custom/EChart.tsx';
import {
  colorBarBound,
  formatChartNumber,
  formatChartValue,
} from '../../shared/utils/chart-utils.ts';
import { formatColumnValue } from '../../shared/utils/col-utils.ts';
import { describeHeatmap } from '../../shared/utils/chart-description.ts';
import { baseOption } from '../../shared/utils/echarts-option.ts';
import {
  CELL_LABEL_CONTOUR,
  CELL_LABEL_SIZES,
  cellLabelColors,
  cellLabelFont,
  cellLabelSize,
} from '../../shared/utils/heatmap-utils.ts';
import {
  colorAxisOf,
  dataLabelsOf,
  formatValue,
} from '../../shared/utils/highcharts-config.ts';
import { scalarMapToMap } from '../../shared/utils/map-utils.ts';
import type { HeatmapVizWidgetProps } from './config.ts';

use([
  HeatmapChart,
  AriaComponent,
  GridComponent,
  TooltipComponent,
  VisualMapComponent,
  LabelLayout,
  CanvasRenderer,
  SVGRenderer,
]);

/** The heatmap's cells: each column's name, each row's, and each cell's column, row and value. */
interface HeatmapData {
  columns: string[];
  rows: string[];
  cells: [number, number, unknown][];
}

const valueOf = (value: unknown): number | undefined =>
  typeof value == 'number' && Number.isFinite(value) ? value : undefined;

/**
 * A color axis's colors at even places from its low end, as ECharts' visual map spreads them: its
 * stops' own when they're evenly placed, else eleven between them, as Highcharts blends them.
 */
export function evenColors(stops: readonly [number, string][]): string[] {
  const last = stops.length - 1;
  if (stops.every(([at], index) => Math.abs(at - index / last) < 1e-9))
    return stops.map(([, stop]) => stop);
  return Array.from({ length: 11 }, (_, index) => {
    const at = index / 10;
    const next = stops.findIndex(([place]) => place >= at);
    // Past the first stop or the last, the color is that stop's
    if (next <= 0) return stops[next == 0 ? 0 : last]![1];
    const [from, low] = stops[next - 1]!;
    const [to, high] = stops[next]!;
    return color.lerp((at - from) / (to - from), [low, high]) as string;
  });
}

/**
 * The labels' layout: each at the size the cells have room for, given the widest label's width at
 * the usual size (`cellLabelSize`). ECharts gives the callback its label's cell as `rect`. Its label
 * layout can resize a label but not hide it, so where the cells have no room, a label is drawn at no
 * size, and the cell's tooltip still gives its value.
 */
export function fitCellLabels(widest: number) {
  return ({ rect }: { rect: { width: number; height: number } }) => ({
    fontSize: cellLabelSize(rect, widest) ?? 0,
  });
}

/** A text's width, in pixels, in `font`, as ECharts draws it. */
const textWidth = (font: string) => (text: string) =>
  new graphic.Text({ style: { text, font } }).getBoundingRect().width;

/**
 * The widest of `texts`, as `width` measures each different one. A loop, not
 * Math.max(...widths), which runs out of stack on a large heatmap's labels, such as a 400 by 400
 * matrix's.
 */
export function widestOf(
  texts: readonly string[],
  width: (text: string) => number
): number {
  let widest = 0;
  for (const text of new Set(texts)) widest = Math.max(widest, width(text));
  return widest;
}

/** The columns past which the x axis's labels slant, so that it can show them all. */
const SLANT_PAST = 6;

type Option = Record<string, unknown>;

/** The color bar's length on a chart tall enough for it, in pixels. */
const COLOR_BAR = 200;
/** What the color bar's bounds take above and below it, with their gaps, in pixels. */
const COLOR_BAR_BOUNDS = 70;
/** The steps of the chart's height in which the color bar shortens, in pixels. */
const COLOR_BAR_STEP = 30;

/**
 * ECharts' media queries that shorten the color bar on a chart too short for it, so that the bar
 * and both its bounds stay on the chart: the visual map takes a length in pixels only. The shorter
 * the chart, the later its query, so that the shortest that matches applies last. The one without
 * a query, ECharts' default, gives the bar its whole length back when the chart grows past them.
 */
export function colorBarMedia(): { query?: Option; option: Option }[] {
  const steps: { query?: Option; option: Option }[] = [
    { option: { visualMap: [{ itemHeight: COLOR_BAR }] } },
  ];
  for (
    let height = COLOR_BAR + COLOR_BAR_BOUNDS - 1;
    height - COLOR_BAR_STEP - COLOR_BAR_BOUNDS > 0;
    height -= COLOR_BAR_STEP
  )
    steps.push({
      query: { maxHeight: height },
      // The length that fits the shortest chart of the step
      option: {
        visualMap: [
          { itemHeight: height - COLOR_BAR_STEP - COLOR_BAR_BOUNDS + 1 },
        ],
      },
    });
  return steps;
}

/**
 * Whether a heatmap shows its color bar: when it has values to scale, or the Config gives both its
 * bounds. With neither, its bounds would be 0 and 1, a range the data doesn't have.
 */
export const showsColorBar = (
  values: readonly number[],
  { min, max }: { min?: number; max?: number }
): boolean => values.length > 0 || (min !== undefined && max !== undefined);

/**
 * The chart's option: the cells, colored on the Config's color axis or else the theme's, within the
 * Config's bounds, with a white on it as the card's grey (`neutralOn`). A cell without a value is
 * hatched, so that it reads apart from a weak one on the card's color.
 */
export function heatmapOption(
  { columns, rows, cells }: HeatmapData,
  config: unknown,
  look: ChartLook
): EChartsCoreOption {
  const bounds = colorAxisOf(config);
  const values = cells.flatMap(([, , value]) => valueOf(value) ?? []);
  // Not Math.min(...values), which runs out of stack on a long series
  const min =
    bounds.min ??
    (values.length ? values.reduce((least, v) => Math.min(least, v)) : 0);
  const max =
    bounds.max ??
    (values.length ? values.reduce((most, v) => Math.max(most, v)) : 1);
  const labels = dataLabelsOf(config);
  const labelOf = (value: number) =>
    labels.format === undefined
      ? formatChartNumber(value)
      : formatValue(labels.format, value, { localized: true });
  const fontWeight =
    labels.fontWeight ?? cellLabelFont(look.fontFamily).fontWeight;
  // A cell's color, as the visual map gives it: the axis's colors spread evenly over the bounds
  const colors = bounds.stops
    ? neutralOn(evenColors(bounds.stops), look.background)
    : look.colorAxis;
  const fillOf = (value: number) =>
    color.lerp(
      Math.min(1, Math.max(0, (value - min) / (max - min || 1))),
      colors
    ) as string;
  const { legend: _legend, ...base } = baseOption();
  return {
    ...base,
    // Not ECharts' own, which reads each cell as its column's name and its indexes
    aria: {
      enabled: true,
      label: {
        description: describeHeatmap({
          rows,
          columns,
          values: cells.map(([, , value]) => valueOf(value)),
        }),
      },
    },
    grid: { left: 8, right: 72, top: 8, bottom: 8 },
    tooltip: {
      // The tooltip is HTML, and the names are the data's
      formatter: ({ value }: { value: [number, number, unknown] }) =>
        `${format.encodeHTML(`${rows[value[1]]}, ${columns[value[0]]}`)}: <b>${format.encodeHTML(formatChartValue(value[2]))}</b>`,
    },
    // Every column's name, slanted past a few, rather than those ECharts finds room for, less
    // those that would overlap the one before when the columns are too many for their names
    xAxis: {
      type: 'category',
      data: columns,
      axisLabel: {
        interval: 0,
        rotate: columns.length > SLANT_PAST ? 45 : 0,
        hideOverlap: true,
      },
    },
    yAxis: { type: 'category', data: rows, inverse: true },
    visualMap: [
      {
        type: 'continuous',
        // The cells with values, not the blanks
        seriesIndex: 0,
        // Not without values, where its bounds would be made up, unless the Config gives them
        show: showsColorBar(values, bounds),
        min,
        max,
        // As a color bar reads, the high end on top, with the bounds at its ends
        text: [max, min].map(colorBarBound),
        calculable: false,
        orient: 'vertical',
        right: 0,
        top: 'top',
        itemHeight: COLOR_BAR,
        precision: 2,
        ...(bounds.stops && { inRange: { color: colors } }),
      },
      // The blanks' own, which ECharts' heatmap needs: the card's color, under the hatching
      {
        type: 'piecewise',
        show: false,
        seriesIndex: 1,
        pieces: [{ value: 0 }],
        inRange: { color: [look.background] },
      },
    ],
    // A shorter color bar on a short chart
    media: colorBarMedia(),
    series: [
      {
        type: 'heatmap',
        data: cells.map(([column, row, value]) => {
          const cell = valueOf(value);
          const point = [column, row, cell ?? '-'];
          if (!labels.enabled || cell === undefined || labels.color)
            return point;
          // The scheme's dark text or white, whichever stands out on the cell, white with a contour
          const { color: text, contour } = cellLabelColors(fillOf(cell), look);
          return {
            value: point,
            label: {
              color: text,
              // The contour is a stroke on the letters' edge, under them
              ...(contour && {
                textBorderColor: contour,
                textBorderWidth: 2 * CELL_LABEL_CONTOUR,
              }),
            },
          };
        }),
        // In the app's font, unless the Config gives its own color, size or weight. Canvas has no
        // tabular figures, so they're the font's own
        label: {
          show: labels.enabled,
          formatter: ({ value }: { value: [number, number, number] }) =>
            labelOf(value[2]),
          fontFamily: look.fontFamily,
          fontSize: labels.fontSize ?? CELL_LABEL_SIZES[0],
          fontWeight,
          ...(labels.color && { color: labels.color }),
        },
        // The labels at the size the cells have room for, unless the Config gives its own
        ...(labels.enabled &&
          labels.fontSize === undefined && {
            labelLayout: fitCellLabels(
              widestOf(
                values.map(labelOf),
                textWidth(
                  `${fontWeight} ${CELL_LABEL_SIZES[0]}px ${look.fontFamily}`
                )
              )
            ),
          }),
        emphasis: { itemStyle: { borderColor: look.text, borderWidth: 1 } },
      },
      {
        type: 'heatmap',
        name: 'blank',
        data: cells.flatMap(([column, row, value]) =>
          valueOf(value) === undefined ? [[column, row, 0]] : []
        ),
        // Hatched in the lines' color on the card's, with no tooltip
        itemStyle: {
          decal: {
            symbol: 'rect',
            color: look.lines,
            backgroundColor: look.background,
            dashArrayX: [1, 0],
            dashArrayY: [2, 4],
            rotation: Math.PI / 4,
          },
        },
        silent: true,
      },
    ],
  };
}

/**
 * The heatmap's columns, its rows' labels and its cells, from a table whose index columns name the
 * rows: their values joined by commas, each as the tables show it, a date as its day.
 */
export function heatmapData(
  dataframe: HeatmapVizWidgetProps['inputs'][''] | undefined,
  serializedColumnFormats: HeatmapVizWidgetProps['settings']['Column Formats']
): HeatmapData {
  const columnFormats = scalarMapToMap(serializedColumnFormats) as Record<
    string,
    string
  >;
  const valueColumns = (dataframe || []).filter((col) => !col.isIndex);
  const rows = (dataframe || [])
    .filter((col) => col.isIndex)
    .reduce((a: string[], col) => {
      if (a.length == 0) {
        a.push(
          ...col.values.map(
            (v) => `${formatColumnValue(col, v, columnFormats[col.name])}`
          )
        );
      } else {
        a = a.map(
          (val, idx) =>
            val +
            ',' +
            formatColumnValue(col, col.values[idx], columnFormats[col.name])
        );
      }
      return a;
    }, []);
  return {
    columns: valueColumns.map((col) => col.name),
    rows,
    cells: valueColumns.flatMap((col, colIdx) =>
      col.values.map((val, valIdx): [number, number, unknown] => [
        colIdx,
        valIdx,
        val,
      ])
    ),
  };
}

export default function HeatmapWidget({
  inputs: { '': dataframe },
  settings: { Config: configStr, 'Column Formats': serializedColumnFormats },
}: HeatmapVizWidgetProps) {
  const look = useChartLook();
  // Its color bar's bounds are in the chosen formats
  const { formats, language, timeZone } = useLocaleChoice();
  const config = useMemo(() => {
    try {
      return JSON.parse(configStr!);
    } catch {
      console.error(`Invalid JSON for: Config`);
      return {};
    }
  }, [configStr]);
  // Its rows' labels are in the chosen time zone
  const data = useMemo(
    () => heatmapData(dataframe, serializedColumnFormats),
    [dataframe, serializedColumnFormats, timeZone]
  );
  const option = useMemo(
    () => heatmapOption(data, config, look),
    // heatmapOption reads the formats itself
    [data, config, look, formats, language]
  );

  return <EChart option={option} look={look} />;
}
