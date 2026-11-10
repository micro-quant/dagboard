// @vitest-environment jsdom
// jsdom provides the browser globals that React and ECharts' SVG renderer read.
import { act } from 'react';
import {
  getInstanceByDom,
  use,
  type ECElementEvent,
  type ECharts,
} from 'echarts/core';
import { LineChart, PieChart, ScatterChart } from 'echarts/charts';
import {
  GridComponent,
  LegendComponent,
  ToolboxComponent,
  TooltipComponent,
} from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChartLook } from '../chart-theme.ts';
import { valueAxis, zoomSelect } from '../utils/echarts-option.ts';
import { plotOf } from './echart/plot.ts';
import EChart from './EChart.tsx';

use([
  GridComponent,
  LegendComponent,
  ToolboxComponent,
  TooltipComponent,
  LineChart,
  PieChart,
  ScatterChart,
  SVGRenderer,
]);

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const LOOK: ChartLook = {
  colors: ['#111111'],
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

describe('EChart', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    // ECharts draws at its container's size, which jsdom's would leave none of, and measures text
    // on a canvas, which jsdom hasn't, so it estimates
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600);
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

  it("calls back with a click on a point, and with one on none of the chart's elements", () => {
    const onPointClick = vi.fn();
    const onBlankClick = vi.fn();
    act(() =>
      root.render(
        <EChart
          option={{}}
          look={LOOK}
          onPointClick={onPointClick}
          onBlankClick={onBlankClick}
        />
      )
    );
    const chart = getInstanceByDom(
      container.querySelector('[_echarts_instance_]') as HTMLElement
    )!;
    const point = {
      componentType: 'series',
      seriesIndex: 0,
      dataIndex: 2,
    } as ECElementEvent;
    act(() => chart.trigger('click', point));
    expect(onPointClick).toHaveBeenCalledWith(point, chart);
    act(() => chart.getZr().trigger('click', { offsetX: 5, offsetY: 6 }));
    expect(onBlankClick).toHaveBeenCalledWith(chart, [5, 6]);
    // A click on an element, such as a legend's, isn't on none
    act(() =>
      chart.getZr().trigger('click', { offsetX: 1, offsetY: 1, target: {} })
    );
    expect(onBlankClick).toHaveBeenCalledTimes(1);
  });

  it("takes the keyboard where a click selects: the arrows show each point's tooltip, and Enter selects it as a click does", () => {
    const onPlotClick = vi.fn();
    act(() =>
      root.render(
        <EChart
          option={{
            xAxis: { type: 'value', min: 0, max: 30 },
            yAxis: { type: 'value', min: 0, max: 10 },
            tooltip: { trigger: 'axis' },
            series: [
              { type: 'line', name: 'a', data: [[10, 1], [20, 2]] },
              { type: 'line', name: 'b', data: [[10, 5], [20, 6]] },
            ],
          }}
          look={LOOK}
          onPlotClick={onPlotClick}
        />
      )
    );
    const box = container.querySelector<HTMLElement>('[role="group"]')!;
    expect(box.tabIndex).toBe(0);
    expect(box.getAttribute('aria-label')).toMatch(/arrow keys/);
    const tooltip = () =>
      container.querySelector<HTMLElement>('.echarts-tooltip');
    const spoken = () => box.querySelector('[aria-live]')!.textContent;
    const press = (key: string) =>
      act(() => {
        box.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    // A focus from the keyboard shows the first point, with the ring
    act(() => box.focus());
    expect(box.querySelector('[data-chart-focus-ring]')).not.toBeNull();
    expect(tooltip()?.style.display).not.toBe('none');
    expect(spoken()).toContain('10');
    press('ArrowRight');
    expect(spoken()).toContain('20');
    // Enter selects it, as a click on it does: its x, and a pixel on its line
    press('Enter');
    expect(onPlotClick).toHaveBeenCalledOnce();
    const [chart, x, pixel] = onPlotClick.mock.calls[0]!;
    expect(x).toBeCloseTo(20);
    expect((chart as ECharts).convertFromPixel({ yAxisIndex: 0 }, pixel[1])).toBeCloseTo(2);
    // Down to the second series, at the same place
    press('ArrowDown');
    press(' ');
    const [, , below] = onPlotClick.mock.calls[1]!;
    expect((chart as ECharts).convertFromPixel({ yAxisIndex: 0 }, below[1])).toBeCloseTo(6);
    // Leaving the chart hides the tooltip and the ring
    act(() => box.blur());
    expect(box.querySelector('[data-chart-focus-ring]')).toBeNull();
  });

  it("selects a pie's slice with Enter as a click on it does, and skips the slices its legend hides", () => {
    const onPointClick = vi.fn();
    act(() =>
      root.render(
        <EChart
          option={{
            tooltip: { trigger: 'item' },
            series: [
              {
                type: 'pie',
                data: [
                  { name: 'x', value: 1 },
                  { name: 'y', value: 2 },
                  { name: 'z', value: 3 },
                ],
              },
            ],
          }}
          look={LOOK}
          legend
          onPointClick={onPointClick}
        />
      )
    );
    const box = container.querySelector<HTMLElement>('[role="group"][tabindex="0"]')!;
    const press = (key: string) =>
      act(() => {
        box.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    // The legend hides y
    act(() =>
      container.querySelector<HTMLButtonElement>('button[aria-label="Show y"]')!.click()
    );
    act(() => box.focus());
    press('ArrowRight');
    press('Enter');
    const chart = getInstanceByDom(
      container.querySelector('[_echarts_instance_]') as HTMLElement
    )!;
    expect(onPointClick).toHaveBeenCalledWith(
      expect.objectContaining({ componentType: 'series', seriesIndex: 0, dataIndex: 2, name: 'z' }),
      chart
    );
  });

  it('gives Enter to the widget in place of a click where it acts on a point itself, with its own name', () => {
    const onPointKey = vi.fn();
    act(() =>
      root.render(
        <EChart
          option={{
            tooltip: { trigger: 'item' },
            series: [{ type: 'pie', data: [{ name: 'x', value: 1 }] }],
          }}
          look={LOOK}
          onPointKey={onPointKey}
          keysLabel="Slices: Enter does something"
        />
      )
    );
    const box = container.querySelector<HTMLElement>('[role="group"]')!;
    expect(box.getAttribute('aria-label')).toBe('Slices: Enter does something');
    act(() => box.focus());
    act(() => {
      box.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
      );
    });
    expect(onPointKey).toHaveBeenCalledWith(
      { series: 0, index: 0 },
      getInstanceByDom(
        container.querySelector('[_echarts_instance_]') as HTMLElement
      )
    );
  });

  it("leaves the keyboard alone where a click selects nothing, or where the widget's own buttons take it", () => {
    act(() => root.render(<EChart option={{}} look={LOOK} />));
    expect(container.querySelector('[tabindex="0"]')).toBeNull();
    act(() =>
      root.render(
        <EChart option={{}} look={LOOK} onPointClick={vi.fn()} pointKeys={false} />
      )
    );
    expect(container.querySelector('[tabindex="0"]')).toBeNull();
  });

  it('hides its tooltip on Escape, with the pointer still over the plot', async () => {
    act(() =>
      root.render(
        <EChart
          option={{
            xAxis: { type: 'category', data: ['a', 'b', 'c'] },
            yAxis: { type: 'value' },
            tooltip: { trigger: 'axis' },
            series: [{ type: 'line', data: [1, 2, 3] }],
          }}
          look={LOOK}
        />
      )
    );
    const chart = getInstanceByDom(
      container.querySelector('[_echarts_instance_]') as HTMLElement
    )!;
    const tooltip = () =>
      container.querySelector<HTMLElement>('.echarts-tooltip');
    act(() => {
      chart.dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex: 1 });
    });
    expect(tooltip()?.style.display).not.toBe('none');
    expect(tooltip()?.textContent).toContain('b');
    expect(tooltip()?.style.visibility).not.toBe('hidden');
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    // ECharts hides it after its hide delay
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(tooltip()?.style.visibility).toBe('hidden');
  });

  it('shows the series in its legend, whose buttons hide and show them', () => {
    act(() =>
      root.render(
        <EChart
          option={{
            xAxis: { type: 'value' },
            yAxis: { type: 'value' },
            series: [
              { type: 'line', name: 'AAPL', data: [[1, 2]] },
              {
                type: 'line',
                name: 'MSFT',
                data: [[1, 3]],
                itemStyle: { color: '#ff0000' },
              },
            ],
          }}
          look={LOOK}
          legend
        />
      )
    );
    const chart = getInstanceByDom(
      container.querySelector('[_echarts_instance_]') as HTMLElement
    )!;
    const button = (name: string) =>
      container.querySelector(`button[aria-label="Show ${name}"]`)!;
    expect(button('AAPL').getAttribute('aria-pressed')).toBe('true');
    expect(button('MSFT').querySelector('line')!.getAttribute('stroke')).toBe(
      '#ff0000'
    );
    // ECharts' own legend stays hidden
    expect(chart.getOption().legend).toMatchObject([{ show: false }]);
    act(() => (button('AAPL') as HTMLButtonElement).click());
    expect(button('AAPL').getAttribute('aria-pressed')).toBe('false');
    expect(
      (chart.getOption().legend as { selected: Record<string, boolean> }[])[0]!
        .selected
    ).toMatchObject({ AAPL: false });
    act(() => (button('AAPL') as HTMLButtonElement).click());
    expect(button('AAPL').getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps its legend to half the card, scrolling past it, so that many series leave room for the plot', () => {
    act(() =>
      root.render(
        <EChart
          option={{
            xAxis: { type: 'value' },
            yAxis: { type: 'value' },
            series: Array.from({ length: 100 }, (_, i) => ({
              type: 'line',
              name: `Portfolio ${i}`,
              data: [[1, i]],
            })),
          }}
          look={LOOK}
          legend
        />
      )
    );
    const legend = container.querySelector<HTMLElement>(
      '[role="group"][aria-label="Show or hide series"]'
    )!;
    expect(legend.querySelectorAll('button')).toHaveLength(100);
    expect(legend.style).toMatchObject({
      maxHeight: '50%',
      boxSizing: 'border-box',
      overflowY: 'auto',
      flexShrink: '0',
    });
  });

  it("shows a series' marker in its legend, from its points where its line shares their name", () => {
    act(() =>
      root.render(
        <EChart
          option={{
            xAxis: { type: 'value' },
            yAxis: { type: 'value' },
            series: [
              { type: 'line', name: 'AAPL', data: [[1, 2]] },
              {
                type: 'scatter',
                name: 'AAPL',
                symbol: 'diamond',
                data: [[1, 2]],
              },
              { type: 'line', name: 'MSFT', data: [[1, 3]] },
              {
                type: 'scatter',
                name: 'MSFT',
                symbol: 'triangle',
                symbolRotate: 180,
                data: [[1, 3]],
              },
              { type: 'scatter', name: 'IBM', data: [[1, 4]] },
            ],
          }}
          look={LOOK}
          legend
        />
      )
    );
    const shapes = [...container.querySelectorAll('button')].map((button) => [
      button.getAttribute('aria-label'),
      button.querySelector('line') !== null,
      button.querySelector('path')?.getAttribute('d') ??
        button.querySelector('circle')?.tagName,
    ]);
    expect(shapes).toEqual([
      ['Show AAPL', true, 'M8 1.5 L12.5 6 L8 10.5 L3.5 6 Z'],
      ['Show MSFT', true, 'M4 2 H12 L8 10 Z'],
      // A circle where the series sets no marker
      ['Show IBM', false, 'circle'],
    ]);
  });

  it("lists a pie's slices in its legend, and marks where a grid's plot is", () => {
    act(() =>
      root.render(
        <EChart
          option={{
            series: [
              {
                type: 'pie',
                data: [
                  { name: 'A', value: 1 },
                  { name: 'B', value: 2 },
                ],
              },
            ],
          }}
          look={LOOK}
          legend
        />
      )
    );
    expect(
      [...container.querySelectorAll('button')].map((b) =>
        b.getAttribute('aria-label')
      )
    ).toEqual(['Show A', 'Show B']);
    // A pie has no grid
    expect(container.querySelector('[data-chart-plot]')).toBeNull();
    act(() =>
      root.render(
        <EChart
          option={{
            grid: { left: 50, right: 50, top: 40, bottom: 60 },
            xAxis: { type: 'value', axisLabel: { show: false } },
            yAxis: { type: 'value', axisLabel: { show: false } },
            series: [{ type: 'line', data: [[1, 2]] }],
          }}
          look={LOOK}
        />
      )
    );
    const plot = container.querySelector<HTMLElement>('[data-chart-plot]')!;
    expect([
      plot.style.left,
      plot.style.top,
      plot.style.width,
      plot.style.height,
    ]).toEqual(['50px', '40px', '500px', '300px']);
  });

  it('shows Reset zoom while a drag has zoomed, over a new option too, which goes back to the whole range', () => {
    const onRange = vi.fn();
    act(() =>
      root.render(<EChart option={{}} look={LOOK} onRange={onRange} />)
    );
    const chart = getInstanceByDom(
      container.querySelector('[_echarts_instance_]') as HTMLElement
    )!;
    const reset = () =>
      [...container.querySelectorAll('button')].find(
        (button) => button.textContent == 'Reset zoom'
      );
    expect(reset()).toBeUndefined();
    act(() =>
      chart.trigger('datazoom', { batch: [{ startValue: 10, endValue: 20 }] })
    );
    expect(onRange).toHaveBeenLastCalledWith([10, 20], chart);
    // It doesn't print
    expect(reset()!.className).toBe('report-screen-only');
    // A new option, as the widget's data computed again, keeps the zoom
    const dispatch = vi.spyOn(chart, 'dispatchAction');
    act(() =>
      root.render(<EChart option={{}} look={LOOK} onRange={onRange} />)
    );
    expect(dispatch).toHaveBeenCalledWith({
      type: 'dataZoom',
      startValue: 10,
      endValue: 20,
    });
    expect(reset()).toBeDefined();
    // It gives the widget the range again, whose rows of the new data it sends where they changed
    expect(onRange).toHaveBeenCalledTimes(2);
    expect(onRange).toHaveBeenLastCalledWith([10, 20], chart);
    act(() => reset()!.click());
    expect(onRange).toHaveBeenLastCalledWith(undefined, chart);
    expect(reset()).toBeUndefined();
  });

  it("starts zoomed to its output's range when drawn anew, as after a reload, with Reset zoom", () => {
    const onRange = vi.fn();
    const option = {
      toolbox: zoomSelect(),
      xAxis: { type: 'value', min: 0, max: 600 },
      yAxis: { type: 'value' },
      series: [{ type: 'line', data: [[0, 1], [600, 2]] }],
    };
    act(() =>
      root.render(
        <EChart option={option} look={LOOK} onRange={onRange} range={[100, 200]} />
      )
    );
    const chart = getInstanceByDom(
      container.querySelector('[_echarts_instance_]') as HTMLElement
    )!;
    // What its x axis shows
    const axis = (
      chart as unknown as {
        getModel(): {
          getComponent(
            type: string,
            index: number
          ): { axis: { scale: { getExtent(): number[] } } };
        };
      }
    )
      .getModel()
      .getComponent('xAxis', 0).axis;
    expect(axis.scale.getExtent()).toEqual([100, 200]);
    const reset = () =>
      [...container.querySelectorAll('button')].find(
        (button) => button.textContent == 'Reset zoom'
      );
    expect(reset()).toBeDefined();
    // It gives the widget the range, whose rows it sends only where they changed
    expect(onRange).toHaveBeenCalledOnce();
    expect(onRange).toHaveBeenCalledWith([100, 200], chart);
    // Pressed from the keyboard, the button goes, and its focus stays on the chart's box
    const button = reset()!;
    const box = button.parentElement!;
    button.focus();
    act(() => button.click());
    expect(onRange).toHaveBeenLastCalledWith(undefined, chart);
    expect(reset()).toBeUndefined();
    expect(document.activeElement).toBe(box);
    expect(box.tabIndex).toBe(-1);
    // With its ring over the chart, which goes as the focus does
    expect(box.querySelector('[data-chart-focus-ring]')).not.toBeNull();
    act(() => box.blur());
    expect(box.querySelector('[data-chart-focus-ring]')).toBeNull();
  });

  it('starts at its whole range without a range, or without a way to send one', () => {
    act(() => root.render(<EChart option={{}} look={LOOK} range={[1, 2]} />));
    expect(
      [...container.querySelectorAll('button')].some(
        (button) => button.textContent == 'Reset zoom'
      )
    ).toBe(false);
  });

  it("draws an option after the first in place, without the first's animation, and animates again after it", () => {
    const look = { ...LOOK, animation: true };
    const option = () => ({
      xAxis: { type: 'value' },
      yAxis: { type: 'value' },
      series: [{ type: 'line', name: 'AAPL', data: [[1, 2]] }],
    });
    act(() => root.render(<EChart option={option()} look={look} />));
    const chart = getInstanceByDom(
      container.querySelector('[_echarts_instance_]') as HTMLElement
    )!;
    const setOption = vi.spyOn(chart, 'setOption');
    // The same series, as bricks computing again give them
    act(() => root.render(<EChart option={option()} look={look} />));
    expect(setOption.mock.calls[0]).toEqual([
      { ...option(), animation: false },
      { notMerge: true },
    ]);
    expect(chart.getOption()).toMatchObject({
      animation: true,
      series: [{ name: 'AAPL', data: [[1, 2]] }],
    });
  });

  it('selects once a drag, however many options came before it', () => {
    const onRange = vi.fn();
    const option = () => ({
      grid: { left: 0, right: 0, top: 0, bottom: 0 },
      toolbox: zoomSelect(),
      xAxis: { type: 'value', min: 0, max: 600 },
      yAxis: { type: 'value' },
      series: [{ type: 'line', data: [[0, 1], [600, 2]] }],
    });
    for (let i = 0; i < 3; i++) {
      act(() =>
        root.render(<EChart option={option()} look={LOOK} onRange={onRange} />)
      );
    }
    const chart = getInstanceByDom(
      container.querySelector('[_echarts_instance_]') as HTMLElement
    )!;
    const at = (x: number) => ({
      offsetX: x,
      offsetY: 200,
      event: { preventDefault: () => {} },
    });
    act(() => {
      chart.getZr().trigger('mousedown', at(300));
      chart.getZr().trigger('mousemove', at(360));
      chart.getZr().trigger('mousemove', at(420));
      chart.getZr().trigger('mouseup', at(420));
    });
    expect(onRange).toHaveBeenCalledTimes(1);
    // The drag's range, which ECharts reads off the axis
    expect(onRange).toHaveBeenCalledWith(
      [expect.closeTo(300, -1.5), expect.closeTo(420, -1.5)],
      chart
    );
  });

  it("leaves a finger's drag to scroll the page, as Highcharts does, and selects with a mouse's", () => {
    const onRange = vi.fn();
    const option = {
      grid: { left: 0, right: 0, top: 0, bottom: 0 },
      toolbox: zoomSelect(),
      xAxis: { type: 'value', min: 0, max: 600 },
      yAxis: { type: 'value' },
      series: [{ type: 'line', data: [[0, 1], [600, 2]] }],
    };
    act(() =>
      root.render(<EChart option={option} look={LOOK} onRange={onRange} />)
    );
    const dom = container.querySelector('[_echarts_instance_]') as HTMLElement;
    const chart = getInstanceByDom(dom)!;
    const preventDefault = vi.fn();
    const at = (x: number) => ({
      offsetX: x,
      offsetY: 200,
      event: { preventDefault },
    });
    const drag = () =>
      act(() => {
        chart.getZr().trigger('mousedown', at(300));
        chart.getZr().trigger('mousemove', at(360));
        chart.getZr().trigger('mousemove', at(420));
        chart.getZr().trigger('mouseup', at(420));
      });
    // zrender hears a finger's drag as a mouse's, after the touch's own events
    const press = (pointerType: string) => {
      const event = new Event('pointerdown', { bubbles: true });
      Object.assign(event, { pointerType });
      act(() => {
        dom.dispatchEvent(event);
        if (pointerType == 'touch')
          dom.dispatchEvent(new Event('touchstart', { bubbles: true }));
      });
    };
    press('touch');
    drag();
    expect(onRange).not.toHaveBeenCalled();
    // So the browser scrolls
    expect(preventDefault).not.toHaveBeenCalled();
    // A new option, as bricks compute again, keeps it so
    act(() =>
      root.render(
        <EChart option={{ ...option }} look={LOOK} onRange={onRange} />
      )
    );
    drag();
    expect(onRange).not.toHaveBeenCalled();
    press('mouse');
    drag();
    expect(onRange).toHaveBeenCalledTimes(1);
    expect(onRange).toHaveBeenCalledWith(
      [expect.closeTo(300, -1.5), expect.closeTo(420, -1.5)],
      chart
    );
  });

  it("wraps an axis's long title to the chart's room, rather than squeezing the plot to fit it", () => {
    // A phone's card, narrower than the title on one line
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(296);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(342);
    const option = (title: string) => ({
      grid: { left: 8, right: 8, top: 32, bottom: 8 },
      xAxis: {
        ...valueAxis({ title, log: false, opposite: false, plotLines: [] }),
        position: 'bottom',
        nameGap: 32,
      },
      yAxis: valueAxis({
        title: 'Life expectancy (years)',
        log: false,
        opposite: false,
        plotLines: [],
      }),
      series: [{ type: 'scatter', data: [[3, 50], [5.5, 90]] }],
    });
    const plotWith = (title: string) => {
      act(() => root.render(<EChart option={option(title)} look={LOOK} />));
      const chart = getInstanceByDom(
        container.querySelector('[_echarts_instance_]') as HTMLElement
      )!;
      return plotOf(chart)!;
    };
    const short = plotWith('GDP');
    const long = plotWith(
      'GDP per capita, log10 of $ (3 is $1,000, 4 is $10,000)'
    );
    expect(long.width).toBeGreaterThan(short.width - 4);
    // The long title takes a second line, which the plot makes room for below it
    expect(long.height).toBeLessThan(short.height);
    expect(long.height).toBeGreaterThan(short.height - 40);
  });
});
