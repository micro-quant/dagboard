// @vitest-environment jsdom
// jsdom provides the browser globals that React and ECharts' SVG renderer read.
import { act } from 'react';
import { getInstanceByDom } from 'echarts/core';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChartLook } from '../../shared/chart-theme.ts';
import EChart from '../../shared/custom/EChart.tsx';
import type { FlatNode } from '../../shared/utils/echarts-tree.ts';
import {
  sunburstDrill,
  sunburstKeyPoints,
  sunburstOption,
} from './echarts.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const LOOK: ChartLook = {
  colors: ['#2f8f94', '#d9822b'],
  colorAxis: ['#ffffff', '#000000'],
  candles: { up: 'green', upLine: 'green', down: 'red', downLine: 'red' },
  background: '#ffffff',
  text: '#2e2e2e',
  lines: '#dee2e6',
  tooltip: { background: '#ffffff', border: '#dee2e6' },
  fontFamily: 'Geist',
  fontSize: 16,
  animation: false,
  renderer: 'svg',
};

const custom = { valueColName: 'market_value' };
// Two managers, the first with two stocks
const DATA: FlatNode[] = [
  { id: 'Alice', parent: '', name: 'Alice', custom },
  { id: 'Alice|AAPL', parent: 'Alice', name: 'AAPL', value: 120, custom },
  { id: 'Alice|MSFT', parent: 'Alice', name: 'MSFT', value: 90, custom },
  { id: 'Bob', parent: '', name: 'Bob', value: 50, custom },
];

describe('the Sunburst Chart by keyboard', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    // ECharts draws at its container's size, which jsdom's would leave none of, and measures text
    // on a canvas, which jsdom hasn't, so it estimates
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it('moves between the nodes it shows, drills to one with Enter, and back up from the middle', () => {
    act(() =>
      root.render(
        <EChart
          option={sunburstOption(DATA, LOOK)}
          look={LOOK}
          keyPointsOf={sunburstKeyPoints}
          onPointKey={sunburstDrill}
        />
      )
    );
    const chart = getInstanceByDom(
      container.querySelector('[_echarts_instance_]') as HTMLElement
    )!;
    const box = container.querySelector<HTMLElement>('[role="group"]')!;
    expect(box.tabIndex).toBe(0);
    const spoken = () => box.querySelector('[aria-live]')!.textContent;
    const press = (key: string) =>
      act(() => {
        box.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    // Every node, each before its children
    expect(sunburstKeyPoints(chart)[0]).toHaveLength(4);
    act(() => box.focus());
    expect(spoken()).toContain('Alice');
    press('ArrowRight');
    expect(spoken()).toContain('AAPL');
    press('End');
    expect(spoken()).toContain('Bob');
    // Drilled to Alice, it shows her and her stocks alone, with her in the middle
    press('Home');
    press('Enter');
    expect(sunburstKeyPoints(chart)[0]).toHaveLength(3);
    expect(spoken()).toContain('Alice');
    press('End');
    expect(spoken()).toContain('MSFT');
    // Enter in the middle goes back up to every node
    press('Home');
    press(' ');
    expect(sunburstKeyPoints(chart)[0]).toHaveLength(4);
  });
});
