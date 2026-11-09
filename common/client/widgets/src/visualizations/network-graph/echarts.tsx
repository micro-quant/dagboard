// The Network Graph on Apache ECharts, in the appearance's theme. It takes the same
// slots and settings as the Highcharts widget (in @microquant/widgets-highcharts), and draws the
// same graph with a force layout: the Arcs' links, each as wide as its weight, and the Nodes'
// nodes, each as large as its size and in its color, or else in the series' color, with its name
// above it. A node that only an arc names is drawn too. A click on a node sends its id as the
// Selected Node, and names it in bold, as the Highcharts widget does. Each node is a button over
// the chart too, for the keyboard and screen readers, as Highcharts' points are.
import { t } from '@microquant/model/core/i18n/locale';
import { useMemo, type CSSProperties } from 'react';
import { GraphChart } from 'echarts/charts';
import {
  AriaComponent,
  GridComponent,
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
import EChart from '../../shared/custom/EChart.tsx';
import { formatChartValue } from '../../shared/utils/chart-utils.ts';
import { baseOption } from '../../shared/utils/echarts-option.ts';
import {
  tableTypeArcsToNetworkGraphData,
  tableTypeNodesToNetworkGraphData,
} from '../../shared/utils/table-converter.ts';
import {
  OUTPUT_SLOT_0_SELECTED_NODE,
  type NetworkGraphVizWidgetProps,
} from './config.ts';

use([
  GraphChart,
  AriaComponent,
  GridComponent,
  TooltipComponent,
  CanvasRenderer,
  SVGRenderer,
]);

/** A node's radius where it has none, as Highcharts' marker has. */
const RADIUS = 4;
/** A link's color where it has none, as Highcharts draws it. */
const LINK = '#a5a5a5';

/** A node: its id, its radius, its color and its value, if the Nodes give them. */
interface GraphNode {
  id: string;
  radius: number;
  color?: string;
  value?: unknown;
}

/** A link: the ids of its ends, its width and its color, if the Arcs give one. */
interface GraphLink {
  from: string;
  to: string;
  width: number;
  color?: string;
}

/** The graph's nodes and links. */
interface GraphData {
  nodes: GraphNode[];
  links: GraphLink[];
}

const colorOf = (value: unknown): string | undefined =>
  typeof value == 'string' && value !== '' ? value : undefined;

/**
 * The graph from the converters' nodes and arcs: the nodes, then a node for each end of an arc
 * that none of them is, in the arcs' order.
 */
export function graphData(
  nodes: ReturnType<typeof tableTypeNodesToNetworkGraphData>,
  arcs: ReturnType<typeof tableTypeArcsToNetworkGraphData>
): GraphData {
  const byId = new Map<string, GraphNode>();
  for (const node of nodes ?? []) {
    const id = `${node.id}`;
    if (byId.has(id)) continue;
    byId.set(id, {
      id,
      radius: node.marker.radius,
      color: colorOf(node.color),
      value: node.custom.value,
    });
  }
  const links = (arcs ?? []).map((arc) => {
    const link = {
      from: `${arc.from}`,
      to: `${arc.to}`,
      // A missing weight gives no width, which Highcharts draws as its default
      width: Number.isFinite(arc.width) ? arc.width : 1,
      color: colorOf(arc.color),
    };
    for (const id of [link.from, link.to])
      if (!byId.has(id)) byId.set(id, { id, radius: RADIUS });
    return link;
  });
  return { nodes: [...byId.values()], links };
}

/**
 * The frame the layout fills, wider than it's tall, as most cards are: the bounds of the hidden
 * axes that place the nodes, which stretch it to the chart each way.
 */
const FRAME = { width: 800, height: 500 };

/**
 * Where each node goes, by Fruchterman and Reingold's force layout: the nodes push each other
 * away, the links pull their ends together, and a little gravity keeps the parts of a graph near
 * the middle. Then the layout is stretched to fill the frame, as Highcharts' fills the plot. The
 * nodes start on a circle, so a graph is laid out the same way each time it's drawn, in a report
 * too, and ECharts fits the frame to the chart.
 */
export function forceLayout(
  count: number,
  links: readonly [number, number][]
): [number, number][] {
  const { width, height } = FRAME;
  const k = Math.sqrt((width * height) / Math.max(count, 1));
  const positions: [number, number][] = Array.from(
    { length: count },
    (_, index) => {
      const angle = (2 * Math.PI * index) / Math.max(count, 1);
      return [(width / 2) * Math.cos(angle), (height / 2) * Math.sin(angle)];
    }
  );
  // Fewer steps for a large graph, as each step compares every pair of nodes
  const steps = count > 200 ? 60 : 300;
  for (let step = 0; step < steps; step++) {
    const moves = positions.map((): [number, number] => [0, 0]);
    for (let a = 0; a < count; a++) {
      for (let b = a + 1; b < count; b++) {
        const dx = positions[a]![0] - positions[b]![0];
        const dy = positions[a]![1] - positions[b]![1];
        const squared = Math.max(dx * dx + dy * dy, 1e-6);
        const push = (k * k) / squared;
        moves[a]![0] += dx * push;
        moves[a]![1] += dy * push;
        moves[b]![0] -= dx * push;
        moves[b]![1] -= dy * push;
      }
    }
    for (const [a, b] of links) {
      if (a == b) continue;
      const dx = positions[a]![0] - positions[b]![0];
      const dy = positions[a]![1] - positions[b]![1];
      const pull = Math.hypot(dx, dy) / k;
      moves[a]![0] -= dx * pull;
      moves[a]![1] -= dy * pull;
      moves[b]![0] += dx * pull;
      moves[b]![1] += dy * pull;
    }
    // The steps shrink as the layout settles
    const limit = (0.1 * width * (steps - step)) / steps;
    positions.forEach((position, index) => {
      const move = moves[index]!;
      move[0] -= 0.05 * position[0];
      move[1] -= 0.05 * position[1];
      const length = Math.max(Math.hypot(move[0], move[1]), 1e-9);
      const scale = Math.min(length, limit) / length;
      position[0] += move[0] * scale;
      position[1] += move[1] * scale;
    });
  }
  // Stretched to the frame, each way
  const fit = (axis: 0 | 1, size: number) => {
    const values = positions.map((position) => position[axis]);
    const low = Math.min(...values);
    const span = Math.max(...values) - low;
    for (const position of positions)
      position[axis] =
        span > 1e-9 ? ((position[axis] - low) / span - 0.5) * size : 0;
  };
  fit(0, width);
  fit(1, height);
  return positions;
}

/** Where each of the graph's nodes goes in the frame, by forceLayout. */
function graphLayout({ nodes, links }: GraphData): [number, number][] {
  const index = new Map(nodes.map((node, place) => [node.id, place]));
  return forceLayout(
    nodes.length,
    links.map((link): [number, number] => [
      index.get(link.from)!,
      index.get(link.to)!,
    ])
  );
}

/** The plot in the chart, which the frame fills: the chart less room for the names. */
const GRID = { left: 32, right: 32, top: 36, bottom: 24 };

/**
 * Where the chart draws a node at `position` in the frame, as the CSS that places an element of
 * its size there over the chart.
 */
export function nodeSpot(
  [x, y]: [number, number],
  radius: number
): CSSProperties {
  const share = (value: number, size: number) => value / size + 0.5;
  return {
    left: `calc(${GRID.left}px + (100% - ${GRID.left + GRID.right}px) * ${share(x, FRAME.width)})`,
    top: `calc(${GRID.top}px + (100% - ${GRID.top + GRID.bottom}px) * ${share(y, FRAME.height)})`,
    width: radius * 2,
    height: radius * 2,
    transform: 'translate(-50%, -50%)',
  };
}

/**
 * The chart's option: the graph, laid out by force, with each node's name above it, and the
 * selected node's in bold.
 */
export function networkGraphOption(
  data: GraphData,
  look: ChartLook,
  selected = '',
  positions = graphLayout(data)
): EChartsCoreOption {
  const { nodes, links } = data;
  const { legend: _legend, ...base } = baseOption();
  // Hidden axes over the frame place the nodes, so that the graph fills the chart as Highcharts'
  // fills the plot, and its nodes stay round, which a stretched view of the graph doesn't keep
  const axis = (size: number) => ({
    type: 'value',
    show: false,
    min: -size / 2,
    max: size / 2,
  });
  return {
    ...base,
    // Its size, since ECharts' description would list the nodes' places, which mean nothing to a
    // reader: the buttons over the chart name the nodes
    aria: {
      enabled: true,
      label: {
        description: t(
          'Network graph with {nodes, plural, one {# node} other {# nodes}} and {links, plural, one {# link} other {# links}}.',
          { nodes: nodes.length, links: links.length }
        ),
      },
    },
    grid: GRID,
    xAxis: axis(FRAME.width),
    // Downwards, as the layout's y
    yAxis: { ...axis(FRAME.height), inverse: true },
    tooltip: {
      trigger: 'item',
      // The tooltip is HTML, and the names are the data's
      formatter: ({
        dataType,
        dataIndex,
      }: {
        dataType?: string;
        dataIndex: number;
      }) => {
        const node = dataType == 'node' ? nodes[dataIndex] : undefined;
        return node
          ? `${format.encodeHTML(node.id)}<br/><b>${format.encodeHTML(formatChartValue(node.value))}</b>`
          : '';
      },
    },
    series: [
      {
        type: 'graph',
        // Placed by forceLayout
        layout: 'none',
        coordinateSystem: 'cartesian2d',
        // Highcharts' graph isn't draggable, and doesn't zoom
        draggable: false,
        roam: false,
        label: {
          show: true,
          position: 'top',
          distance: 2,
          color: look.text,
          fontFamily: look.fontFamily,
          fontSize: 10,
        },
        itemStyle: { color: look.colors[0] },
        lineStyle: { color: LINK, opacity: 1, curveness: 0 },
        emphasis: { scale: false, focus: 'adjacency' },
        data: nodes.map((node, place) => ({
          name: node.id,
          value: positions[place],
          symbolSize: node.radius * 2,
          ...(node.color && { itemStyle: { color: node.color } }),
          ...(selected !== '' &&
            node.id === selected && { label: { fontWeight: 'bold' } }),
        })),
        links: links.map((link) => ({
          source: link.from,
          target: link.to,
          lineStyle: {
            width: link.width,
            ...(link.color && { color: link.color }),
          },
        })),
      },
    ],
  };
}

export default function NetworkGraphWidget({
  inputs: { Arcs: arcs, Nodes: nodes },
  outputs,
  settings: { 'Node Size Scale Factor': nodeSizeScaleFactor },
  onWidgetUpdate,
}: NetworkGraphVizWidgetProps) {
  const selected = outputs?.[OUTPUT_SLOT_0_SELECTED_NODE] || '';
  const look = useChartLook();
  const data = useMemo(
    () =>
      graphData(
        nodes
          ? tableTypeNodesToNetworkGraphData(nodes, nodeSizeScaleFactor!)
          : [],
        arcs ? tableTypeArcsToNetworkGraphData(arcs) : []
      ),
    [arcs, nodes, nodeSizeScaleFactor]
  );
  const positions = useMemo(() => graphLayout(data), [data]);
  const option = useMemo(
    () => networkGraphOption(data, look, selected, positions),
    [data, look, selected, positions]
  );

  // A click on a node sends its id, and a click on the selected node clears it; a click on a link
  // sends nothing
  const select = (node: GraphNode | undefined) => {
    if (!node) return;
    onWidgetUpdate?.({
      ...outputs,
      [OUTPUT_SLOT_0_SELECTED_NODE]: node.id === selected ? '' : node.id,
    });
  };

  return (
    <div style={{ position: 'relative', height: '100%', width: '100%' }}>
      <EChart
        option={option}
        look={look}
        // Its nodes' buttons take the keyboard
        pointKeys={false}
        onPointClick={({ dataType, dataIndex }: ECElementEvent) =>
          select(dataType == 'node' ? data.nodes[dataIndex] : undefined)
        }
      />
      {/* The pointer goes through the buttons to the chart, which shows the tooltips */}
      <div
        role="group"
        aria-label={t('Nodes')}
        style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
      >
        {data.nodes.map((node, place) => (
          <button
            key={node.id}
            type="button"
            aria-label={node.id}
            aria-pressed={node.id === selected}
            onClick={() => select(node)}
            style={{
              position: 'absolute',
              padding: 0,
              border: 'none',
              borderRadius: '50%',
              background: 'none',
              pointerEvents: 'none',
              ...nodeSpot(positions[place]!, node.radius),
            }}
          />
        ))}
      </div>
    </div>
  );
}
