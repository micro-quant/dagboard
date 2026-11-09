import { describe, expect, it } from 'vitest';

import type { ChartLook } from '../../shared/chart-theme.ts';
import { brighten, type FlatNode } from '../../shared/utils/echarts-tree.ts';
import { sunburstOption } from './echarts.tsx';

const LOOK: ChartLook = {
  colors: ['#2f8f94', '#d9822b', '#5d7cc4', '#5fb3b7'],
  colorAxis: ['#ffffff', '#000000'],
  candles: { up: 'green', upLine: 'green', down: 'red', downLine: 'red' },
  background: '#ffffff',
  text: '#2e2e2e',
  lines: '#dee2e6',
  tooltip: { background: '#ffffff', border: '#dee2e6' },
  fontFamily: 'Geist',
  fontSize: 16,
  animation: true,
  renderer: 'canvas',
};

const custom = { valueColName: 'market_value' };
const DATA: FlatNode[] = [
  { id: 'Alice', parent: '', name: 'Alice', custom },
  { id: 'Alice|Growth', parent: 'Alice', name: 'Growth', custom },
  {
    id: 'Alice|Growth|AAPL',
    parent: 'Alice|Growth',
    name: 'AAPL',
    value: 120,
    custom: { ...custom, colorValueColName: 'pnl', colorValue: 14 },
  },
  {
    id: 'Alice|Growth|MSFT',
    parent: 'Alice|Growth',
    name: 'MSFT',
    value: 90,
    custom,
  },
];

type Item = {
  id: string;
  name: string;
  value?: number;
  itemStyle: { color: string };
  children: Item[];
};
type Option = {
  tooltip: {
    formatter: (p: { data?: { id?: string }; value?: unknown }) => string;
  };
  series: {
    type: string;
    sort: unknown;
    nodeClick: string;
    data: Item[];
  }[];
};

describe('sunburstOption', () => {
  it('describes its items and its top ones to a screen reader', () => {
    const option = sunburstOption(DATA, LOOK) as unknown as {
      aria: { label: { description: string } };
    };
    expect(option.aria.label.description).toBe(
      'Sunburst chart with 4 items in 3 levels. At the top: Alice: 210.'
    );
  });

  const option = sunburstOption(DATA, LOOK) as unknown as Option;
  const [series] = option.series;

  it('nests the nodes in rings, in the data order, and drills down on a click', () => {
    expect(series!.type).toBe('sunburst');
    expect(series!.sort).toBeNull();
    expect(series!.nodeClick).toBe('rootToNode');
    const [alice] = series!.data;
    expect(alice!.name).toBe('Alice');
    expect(alice!.value).toBeUndefined();
    const [growth] = alice!.children;
    expect(growth!.children.map((leaf) => [leaf.name, leaf.value])).toEqual([
      ['AAPL', 120],
      ['MSFT', 90],
    ]);
  });

  it("colors the rings as the Highcharts widget's levels do", () => {
    const [alice] = series!.data;
    const [growth] = alice!.children;
    // The inner ring in the series' color, the second by its place in the data
    expect(alice!.itemStyle.color).toBe(LOOK.colors[0]);
    expect(growth!.itemStyle.color).toBe(LOOK.colors[1]);
    // The third in its parent's, brighter for each sibling after the first
    expect(growth!.children.map((leaf) => leaf.itemStyle.color)).toEqual([
      LOOK.colors[1],
      brighten(LOOK.colors[1]!, 0.25),
    ]);
  });

  it("gives a node's name, value and color value in its tooltip", () => {
    const aapl = series!.data[0]!.children[0]!.children[0]!;
    expect(option.tooltip.formatter({ data: aapl, value: 120 })).toBe(
      '<b>AAPL</b><br/><b>market_value:</b> 120<br/><b>pnl:</b> 14'
    );
    // A parent's value is its children's sum
    expect(
      option.tooltip.formatter({ data: series!.data[0]!, value: 210 })
    ).toBe('<b>Alice</b><br/><b>market_value:</b> 210');
  });

  it('colors a single ring by point, and describes its sizes', () => {
    const ring: FlatNode[] = [
      { id: 'Tech', parent: '', name: 'Tech', value: 42, custom },
      { id: 'Energy', parent: '', name: 'Energy', value: 17, custom },
    ];
    const one = sunburstOption(ring, LOOK) as unknown as Option & {
      aria: { label: { description: string } };
    };
    expect(one.series[0]!.data.map((item) => item.itemStyle.color)).toEqual([
      LOOK.colors[0],
      LOOK.colors[1],
    ]);
    expect(one.aria.label.description).toBe(
      'Sunburst chart with 2 items in 1 level. At the top: Tech: 42; Energy: 17.'
    );
  });
});
