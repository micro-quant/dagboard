// The Tree Map on Apache ECharts, in the appearance's theme. It takes the same
// slots and settings as the Highcharts widget (in @microquant/widgets-highcharts), and colors its
// nodes as the Highcharts widget does: each in the palette's color at its place in the data when
// the table has one value column, else all in the series' color. Each parent's name heads its area,
// larger for the top ones, as Highcharts' levels label them.
import { useMemo } from 'react';
import { useMantineTheme } from '@mantine/core';
import { TreemapChart } from 'echarts/charts';
import { AriaComponent, TooltipComponent } from 'echarts/components';
import { format, use, type EChartsCoreOption } from 'echarts/core';
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers';

import {
  fontPixels,
  useChartLook,
  type ChartLook,
} from '../../shared/chart-theme.ts';
import { ChartGuidance } from '../../shared/custom/ChartGuidance.tsx';
import EChart from '../../shared/custom/EChart.tsx';
import { describeTree } from '../../shared/utils/chart-description.ts';
import { baseOption } from '../../shared/utils/echarts-option.ts';
import {
  contrastOf,
  nodeTooltip,
  treeOf,
  type FlatNode,
  type TreeNode,
} from '../../shared/utils/echarts-tree.ts';
import { chartFormatGuidance } from '../../shared/utils/chart-format.ts';
import { cellLabel } from '../../shared/utils/cell-label.ts';
import { tableTypeToTreeMapDataAndLevels } from '../../shared/utils/table-converter.ts';
import type { TreemapVizWidgetProps } from './config.ts';

use([
  TreemapChart,
  AriaComponent,
  TooltipComponent,
  CanvasRenderer,
  SVGRenderer,
]);

/** The parents' names' sizes, in pixels: the top ones' and the others'. */
interface TreeMapFonts {
  top: number;
  inner: number;
}

/**
 * The chart's option: the nodes, each leaf's area its value's share, colored by point unless the
 * table has more than one value column, with each parent's name above its children.
 */
export function treeMapOption(
  data: readonly FlatNode[],
  byPoint: boolean,
  look: ChartLook,
  fonts: TreeMapFonts
): EChartsCoreOption {
  const tree = treeOf(data, {
    palette: look.colors,
    byPoint: () => byPoint,
    brightness: () => undefined,
  });
  const nodes: TreeNode[] = [];
  const item = (node: TreeNode): Record<string, unknown> => {
    nodes.push(node);
    const text = contrastOf(node.color);
    return {
      // The node's place, which the tooltip finds it by
      id: `${nodes.length - 1}`,
      name: node.node.name,
      ...(node.node.value !== undefined && { value: node.node.value }),
      itemStyle: { color: node.color },
      label: {
        color: text,
        textBorderColor: text == '#000000' ? '#ffffff' : '#000000',
      },
      children: node.children.map(item),
    };
  };
  const items = tree.map(item);
  // A parent's name heads its area, in a band as tall as the name
  const upper = (fontSize: number) => ({
    show: true,
    height: Math.round(fontSize * 1.5),
    fontSize,
  });
  const { legend: _legend, ...base } = baseOption();
  return {
    ...base,
    aria: { enabled: true, label: { description: describeTree('treemap', tree) } },
    tooltip: {
      trigger: 'item',
      // The tooltip is HTML, and the names are the data's
      formatter: ({
        data,
        value,
      }: {
        data?: { id?: string };
        value?: unknown;
      }) => {
        const node = nodes[Number(data?.id)];
        return node
          ? nodeTooltip(
              node,
              typeof value == 'number' ? value : undefined,
              format.encodeHTML
            )
          : '';
      },
    },
    series: [
      {
        type: 'treemap',
        data: items,
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
        // As Highcharts draws it: all of it at once, without a breadcrumb, a zoom or a drill-down
        roam: false,
        nodeClick: false,
        breadcrumb: { show: false },
        label: {
          fontFamily: look.fontFamily,
          fontSize: 11,
          fontWeight: 'bold',
          textBorderWidth: 2,
        },
        // On the band above the children, in the gaps' color
        upperLabel: {
          color: look.text,
          fontFamily: look.fontFamily,
          fontWeight: 'bold',
        },
        itemStyle: {
          borderColor: look.background,
          borderWidth: 2,
          gapWidth: 2,
        },
        levels: [
          // The root, which holds the top nodes
          { itemStyle: { borderWidth: 0, gapWidth: 2 } },
          { upperLabel: upper(fonts.top) },
          { upperLabel: upper(fonts.inner) },
        ],
      },
    ],
  };
}

export default function TreeMapWidget({
  inputs: { '': dataframe },
  settings: {
    'Value Column Name': valueColName,
    'Color Value Column Name': colorValColName,
  },
}: TreemapVizWidgetProps) {
  const theme = useMantineTheme();
  const look = useChartLook();
  // One value column colors by point, as the Highcharts widget's series does
  const byPoint = dataframe.filter((col) => !col.isIndex).length <= 1;
  // A table it can't draw gets a note on what it needs
  const guidance = useMemo(
    () => chartFormatGuidance('treemap', dataframe, valueColName!),
    [dataframe, valueColName]
  );
  const data = useMemo(
    () =>
      guidance !== null
        ? []
        : (tableTypeToTreeMapDataAndLevels(
            dataframe,
            theme,
            {
              valueColName: valueColName!,
              colorValueColName: colorValColName!,
            },
            cellLabel
          ).data as FlatNode[]),
    [guidance, dataframe, theme, valueColName, colorValColName]
  );
  // The levels' names in Mantine's sizes, as the Highcharts widget's levels have them
  const fonts = useMemo(
    () => ({
      top: fontPixels(theme.fontSizes.xl, theme.scale),
      inner: fontPixels(theme.fontSizes.sm, theme.scale),
    }),
    [theme]
  );
  const option = useMemo(
    () => treeMapOption(data, byPoint, look, fonts),
    [data, byPoint, look, fonts]
  );

  if (guidance !== null) return <ChartGuidance message={guidance} />;
  return <EChart option={option} look={look} />;
}
