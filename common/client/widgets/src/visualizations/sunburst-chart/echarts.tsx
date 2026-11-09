// The Sunburst Chart on Apache ECharts, in the appearance's theme. It takes the
// same slots and settings as the Highcharts widget (in @microquant/widgets-highcharts), and colors
// its rings as the Highcharts widget's levels do: the inner ring in the series' color, the second
// each in the palette's next, and the third in its parent's, brighter for each sibling. A click on
// a node shows it and its children alone, and a click in the middle goes back, as Highcharts'
// `allowDrillToNode` does. The keyboard does the same: the arrow keys move between the nodes it
// shows, and Enter drills to one, or, on the middle one, back up (EChart.tsx).
import { t } from '@microquant/model/core/i18n/locale';
import { useMemo } from 'react';
import { SunburstChart } from 'echarts/charts';
import { AriaComponent, TooltipComponent } from 'echarts/components';
import {
  format,
  use,
  type ECharts,
  type EChartsCoreOption,
} from 'echarts/core';
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers';

import { useChartLook, type ChartLook } from '../../shared/chart-theme.ts';
import { ChartGuidance } from '../../shared/custom/ChartGuidance.tsx';
import EChart from '../../shared/custom/EChart.tsx';
import type { KeyPoint } from '../../shared/custom/echart/point-keys.ts';
import { chartFormatGuidance } from '../../shared/utils/chart-format.ts';
import { describeTree } from '../../shared/utils/chart-description.ts';
import { baseOption } from '../../shared/utils/echarts-option.ts';
import {
  contrastOf,
  nodeTooltip,
  treeOf,
  type FlatNode,
  type TreeNode,
} from '../../shared/utils/echarts-tree.ts';
import { cellLabel } from '../../shared/utils/cell-label.ts';
import { tableTypeToSunburstDataAndLevels } from '../../shared/utils/table-converter.ts';
import type { SunburstVizWidgetProps } from './config.ts';

use([
  SunburstChart,
  AriaComponent,
  TooltipComponent,
  CanvasRenderer,
  SVGRenderer,
]);

// As the Highcharts widget's levels: the second ring colors by point, and the third brightens its
// parent's
const COLORING = {
  byPoint: (level: number) => level == 2,
  brightness: (level: number) => (level == 3 ? 0.5 : undefined),
};

/** The chart's option: the nodes in their rings, in the data's order, from the top, clockwise. */
export function sunburstOption(
  data: readonly FlatNode[],
  look: ChartLook
): EChartsCoreOption {
  // A sunburst of one ring, from a table with one index column, colors its slices by point, as a
  // pie chart does, rather than all in the series' color
  const oneRing = data.every((node) => !node.parent);
  const tree = treeOf(data, {
    palette: look.colors,
    ...COLORING,
    byPoint: (level) => COLORING.byPoint(level) || oneRing,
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
  const { legend: _legend, ...base } = baseOption();
  return {
    ...base,
    aria: { enabled: true, label: { description: describeTree('sunburst', tree) } },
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
        type: 'sunburst',
        data: items,
        // In the data's order, as Highcharts draws them
        sort: null,
        radius: [0, '95%'],
        nodeClick: 'rootToNode',
        itemStyle: { borderColor: look.background, borderWidth: 1 },
        label: {
          fontFamily: look.fontFamily,
          fontSize: 11,
          fontWeight: 'bold',
          textBorderWidth: 2,
          // Only on the nodes wide enough for their names, as Highcharts' filter keeps them
          minAngle: 8,
        },
        emphasis: { focus: 'ancestor' },
      },
    ],
  };
}

// A node of the tree that ECharts' sunburst holds, and the series that holds it, which draws
// from its view root, the node it drilled to
interface DrawnNode {
  dataIndex: number;
  /** 0 for the tree's root, which holds the top nodes and has no node of its own. */
  depth: number;
  parentNode: DrawnNode | null;
  eachNode(visit: (node: DrawnNode) => void): void;
}
interface SunburstSeries {
  getViewRoot(): DrawnNode;
  getData(): {
    tree: { getNodeByDataIndex(index: number): DrawnNode | undefined };
  };
}
const seriesOf = (chart: ECharts) =>
  (
    chart as unknown as {
      getModel(): { getSeriesByIndex(index: number): SunburstSeries | null };
    }
  )
    .getModel()
    .getSeriesByIndex(0) ?? undefined;

/**
 * The nodes the keys move through: those the chart shows, from the node it drilled to, which
 * sits in its middle, outwards, each before its children. The tree's root, which holds the top
 * nodes, has no node of its own.
 */
export function sunburstKeyPoints(chart: ECharts): number[][] {
  const series = seriesOf(chart);
  const indexes: number[] = [];
  series?.getViewRoot().eachNode(({ dataIndex, depth }) => {
    if (depth > 0 && dataIndex >= 0) indexes.push(dataIndex);
  });
  return [indexes];
}

/**
 * Enter on a node, as a click on it: it drills to the node, or, on the node in the middle, back
 * up to its parent.
 */
export function sunburstDrill({ index }: KeyPoint, chart: ECharts) {
  const series = seriesOf(chart);
  if (!series) return;
  const root = series.getViewRoot();
  const node = series.getData().tree.getNodeByDataIndex(index);
  const target = node === root ? root.parentNode : node;
  if (target)
    chart.dispatchAction({ type: 'sunburstRootToNode', targetNode: target });
}

export default function SunburstWidget({
  inputs: { '': dataframe },
  settings: {
    'Value Column Name': valueColName,
    'Color Value Column Name': colorValueColName,
  },
}: SunburstVizWidgetProps) {
  const look = useChartLook();
  // A table it can't draw gets a note on what it needs
  const guidance = useMemo(
    () => chartFormatGuidance('sunburst', dataframe, valueColName!),
    [dataframe, valueColName]
  );
  const data = useMemo(
    () =>
      guidance !== null
        ? []
        : (tableTypeToSunburstDataAndLevels(
            dataframe,
            {
              valueColName: valueColName!,
              colorValueColName: colorValueColName!,
            },
            cellLabel
          ).data as FlatNode[]),
    [guidance, dataframe, valueColName, colorValueColName]
  );
  const option = useMemo(() => sunburstOption(data, look), [data, look]);

  if (guidance !== null) return <ChartGuidance message={guidance} />;
  return (
    <EChart
      option={option}
      look={look}
      keyPointsOf={sunburstKeyPoints}
      onPointKey={sunburstDrill}
      keysLabel={t(
        'Nodes: the arrow keys move between them, and Enter shows one with its children alone, or, in the middle, goes back'
      )}
    />
  );
}
