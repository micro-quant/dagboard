// The Pie Chart on Apache ECharts, in the appearance's theme. It takes the same
// slots and settings as the Highcharts widget (in @microquant/widgets-highcharts), reads the
// Config's data labels, legend and inner size, and sends the same output: a click on a slice
// selects its row, and pulls the slice out, as Highcharts' `allowPointSelect` does, and a click on
// the selected slice clears it. Its legend is EChart's, in HTML below the pie.
import { useMemo } from 'react';
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { PieChart } from 'echarts/charts';
import {
  AriaComponent,
  LegendComponent,
  TooltipComponent,
} from 'echarts/components';
import {
  format,
  use,
  type ECElementEvent,
  type EChartsCoreOption,
} from 'echarts/core';
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers';

import { useChartLook, type ChartLook } from '../../shared/chart-theme.ts';
import { ChartGuidance } from '../../shared/custom/ChartGuidance.tsx';
import EChart from '../../shared/custom/EChart.tsx';
import {
  formatChartNumber,
  formatChartValue,
} from '../../shared/utils/chart-utils.ts';
import { chartFormatGuidance } from '../../shared/utils/chart-format.ts';
import { baseOption } from '../../shared/utils/echarts-option.ts';
import {
  dataLabelsOf,
  formatValue,
  localizedNumber,
} from '../../shared/utils/highcharts-config.ts';
import { cellLabel } from '../../shared/utils/cell-label.ts';
import {
  filterTableTypeByIndexes,
  tableTypeToPieChartData,
} from '../../shared/utils/table-converter.ts';
import type { PieChartVizWidgetProps } from './config.ts';
import { describePie } from './description.ts';

use([
  PieChart,
  AriaComponent,
  LegendComponent,
  TooltipComponent,
  CanvasRenderer,
  SVGRenderer,
]);

/** A slice of the pie: its name, its value, its row in the table, and its color value, if any. */
interface PieSlice {
  name: string;
  value: number;
  row: number;
  colorValue?: number;
}

/** The pie's slices, and the names of its value column and color value column. */
interface PieData {
  slices: PieSlice[];
  valueName: string;
  colorValueName?: string;
}

type Options = Record<string, unknown>;

const isOptions = (value: unknown): value is Options =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// The pie's own options in a Config, which `plotOptions.series` gives the defaults of
const pieOptionsOf = (config: unknown): Options => {
  const plotOptions =
    isOptions(config) && isOptions(config.plotOptions)
      ? config.plotOptions
      : {};
  return {
    ...(isOptions(plotOptions.series) ? plotOptions.series : {}),
    ...(isOptions(plotOptions.pie) ? plotOptions.pie : {}),
  };
};

// Highcharts' `innerSize` as a share of the pie's radius: a percentage of the pie, or none for
// pixels, which depend on the chart's size
const innerShareOf = (value: unknown): number => {
  const percent =
    typeof value === 'string'
      ? /^\s*(\d+(?:\.\d+)?)\s*%\s*$/.exec(value)
      : null;
  return percent ? Math.min(Number(percent[1]), 100) / 100 : 0;
};

/** Whether the Config shows the pie's legend: as in Highcharts, a pie has none unless it does. */
export const showsLegend = (config: unknown): boolean =>
  pieOptionsOf(config).showInLegend === true;

/**
 * A slice's label in a Highcharts format: each `{point.name}` or `{key}`, each
 * `{point.percentage}` or `{percentage}`, with a number of decimals after `:.` and `f`, and the
 * value, as `formatValue` writes it, each number in the chosen formats. Its name without one.
 */
export function sliceLabel(
  labelFormat: string | undefined,
  slice: PieSlice,
  percentage: number
): string {
  if (labelFormat === undefined) return slice.name;
  return formatValue(
    labelFormat
      .replace(/\{(?:point\.name|key|point\.key)\}/g, slice.name)
      .replace(
        /\{(?:point\.)?percentage(?::\.(\d+)f)?\}/g,
        (_, decimals?: string) =>
          localizedNumber(
            percentage,
            decimals === undefined ? undefined : Number(decimals)
          )
      ),
    slice.value,
    { localized: true }
  );
}

// Whether two cells hold the same value, a time by its instant
const sameValue = (a: unknown, b: unknown): boolean =>
  a instanceof Date && b instanceof Date
    ? a.getTime() === b.getTime()
    : Object.is(a, b);

/**
 * The row of `table` that `selected`, a Selected Point the widget sent, holds: one row with the
 * table's columns, whose values are all that row's. None for no selection, or a row the table no
 * longer has.
 */
export function selectedRowOf(
  table: TableType,
  selected: TableType | undefined
): number | undefined {
  if (
    !selected ||
    selected.length === 0 ||
    selected.length !== table.length ||
    selected.some((col) => col.values.length !== 1)
  )
    return undefined;
  const rows = table[0]?.values.length ?? 0;
  for (let row = 0; row < rows; row++) {
    if (
      table.every((col, i) =>
        sameValue(col.values[row], selected[i]!.values[0])
      )
    )
      return row;
  }
  return undefined;
}

/**
 * The chart's option: the slices, from the top and clockwise, each in the theme's next color, with
 * the Config's data labels and inner size, and the slice of the selected row pulled out. Its legend
 * is EChart's (`showsLegend`).
 */
export function pieChartOption(
  { slices, valueName, colorValueName }: PieData,
  config: unknown,
  look: ChartLook,
  selectedRow?: number
): EChartsCoreOption {
  const pie = pieOptionsOf(config);
  const labels = dataLabelsOf(config);
  const showLabels =
    labels.enabled ||
    (isOptions(pie.dataLabels) && pie.dataLabels.enabled === true);
  const labelFormat =
    labels.format ??
    (isOptions(pie.dataLabels) && typeof pie.dataLabels.format === 'string'
      ? pie.dataLabels.format
      : undefined);
  // The pie fills the plot, less the room its labels take
  const outer = showLabels ? 80 : 90;
  const inner = outer * innerShareOf(pie.innerSize);
  // Without ECharts' own legend: EChart's lists the slices
  const { legend: _, ...base } = baseOption();
  const encode = (text: string) => format.encodeHTML(text);
  return {
    ...base,
    // Its own, with each slice's share, as ECharts' would read the raw values only
    aria: {
      enabled: true,
      label: { description: describePie(valueName, slices) },
    },
    tooltip: {
      trigger: 'item',
      // The tooltip is HTML, and the names are the data's
      formatter: ({ dataIndex }: { dataIndex: number }) => {
        const slice = slices[dataIndex];
        if (!slice) return '';
        const lines = [
          `<span style="font-size: 0.8em">${encode(slice.name)}</span>`,
          `<b>${encode(valueName)}:</b> ${encode(formatChartNumber(slice.value))}`,
        ];
        if (colorValueName !== undefined)
          lines.push(
            `<b>${encode(colorValueName)}:</b> ${encode(formatChartValue(slice.colorValue))}`
          );
        return lines.join('<br/>');
      },
    },
    series: [
      {
        type: 'pie',
        name: valueName,
        radius: [`${inner}%`, `${outer}%`],
        selectedMode: 'single',
        selectedOffset: 10,
        avoidLabelOverlap: true,
        itemStyle: { borderColor: look.background, borderWidth: 1 },
        label: {
          show: showLabels,
          formatter: ({
            dataIndex,
            percent,
          }: {
            dataIndex: number;
            percent: number;
          }) => sliceLabel(labelFormat, slices[dataIndex]!, percent),
          color: look.text,
          fontFamily: look.fontFamily,
          fontSize: 11,
          fontWeight: 'bold',
        },
        labelLine: { show: showLabels },
        emphasis: { scale: true, scaleSize: 4 },
        data: slices.map((slice) => ({
          name: slice.name,
          value: slice.value,
          // The selected slice is drawn pulled out from the output, so that each new drawing of
          // the pie, such as for new data or after a reload, shows it
          ...(slice.row === selectedRow && { selected: true }),
        })),
      },
    ],
  };
}

export default function PieChartWidget({
  inputs: { '': dataframe },
  settings: {
    Config: configStr,
    'Value Column Name': valueColName,
    'Color Value Column Name': colorValueColName,
  },
  outputs,
  onWidgetUpdate,
}: PieChartVizWidgetProps) {
  const look = useChartLook();
  const config = useMemo(() => {
    try {
      return JSON.parse(configStr!);
    } catch {
      console.error(`Invalid JSON for: Config`);
      return {};
    }
  }, [configStr]);
  // A table it can't draw gets a note on what it needs
  const guidance = useMemo(
    () => chartFormatGuidance('pie', dataframe, valueColName!),
    [dataframe, valueColName]
  );
  const data: PieData = useMemo(() => {
    const [series] =
      guidance !== null
        ? []
        : tableTypeToPieChartData(
            dataframe,
            {
              valueColName: valueColName!,
              colorValueColName: colorValueColName!,
            },
            cellLabel
          );
    return {
      slices: (series?.data ?? []).map((point) => ({
        name: `${point.name}`,
        value: point.y,
        row: point.custom.row,
        colorValue: point.custom.colorValue,
      })),
      valueName: series?.name ?? valueColName!,
      colorValueName: series?.data[0]?.custom.colorValueColName,
    };
  }, [guidance, dataframe, valueColName, colorValueColName]);
  const selectedPoint = outputs?.['Selected Point'];
  const selectedRow = useMemo(
    () => selectedRowOf(dataframe, selectedPoint),
    [dataframe, selectedPoint]
  );
  const option = useMemo(
    () => pieChartOption(data, config, look, selectedRow),
    [data, config, look, selectedRow]
  );

  // A click on a slice selects its row, and a click on the selected slice clears the selection,
  // as the pie puts the slice back
  const onPointClick = ({ dataIndex }: ECElementEvent) => {
    const slice = data.slices[dataIndex];
    if (!slice) return;
    onWidgetUpdate?.({
      ...outputs,
      'Selected Point': filterTableTypeByIndexes(
        dataframe,
        slice.row === selectedRow ? [] : [slice.row]
      ),
    });
  };

  if (guidance !== null) return <ChartGuidance message={guidance} />;
  return (
    <EChart
      option={option}
      look={look}
      legend={showsLegend(config)}
      onPointClick={onPointClick}
    />
  );
}
