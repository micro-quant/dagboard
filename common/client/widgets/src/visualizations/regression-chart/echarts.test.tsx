// @vitest-environment jsdom
// jsdom provides the browser globals that React, Mantine and ECharts' SVG renderer read.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { getInstanceByDom } from 'echarts/core';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChartLook } from '../../shared/chart-theme.ts';
import { ReportLayoutProvider } from '../../shared/report-layout.ts';
import type { RegressionChartVizWidgetProps } from './config.ts';
import RegressionChartWidget, {
  regressionOption,
  regressionsOf,
  xAxisTitleOf,
} from './echarts.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const LOOK: ChartLook = {
  colors: ['#2caffe', '#544fc5'],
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

// A time series of one id, at times 1 to 3 s
const series = (id: string, values: (number | null)[]): TableType =>
  [
    {
      name: 'timestamp',
      type: 'datetime',
      isIndex: true,
      values: values.map((_, i) => new Date((i + 1) * 1000)),
    },
    { name: 'id', type: 'str', isIndex: true, values: values.map(() => id) },
    { name: '', type: 'float', values },
  ] as TableType;

const X = series('sleep', [8, 6, 7]);
const Y = series('rhr', [50, 60, null]);
const ESTIMATE = series('fit', [52, 58, 55]);

type Option = {
  xAxis: Record<string, unknown>;
  yAxis: Record<string, unknown>;
  series: Record<string, unknown>[];
};

describe('regressionsOf', () => {
  it("pairs each X value with Y's at its time, in X's order, with the estimate against X", () => {
    expect(regressionsOf(Y, X, ESTIMATE)).toEqual([
      {
        x: 'sleep',
        y: 'rhr',
        points: [
          [6, 60],
          [8, 50],
        ],
        fit: [
          [6, 58],
          [7, 55],
          [8, 52],
        ],
        // Each estimate with the observed Y at its own time: none at x = 7, where Y is missing
        errorBars: [
          [6, 58, 60],
          [8, 52, 50],
        ],
      },
    ]);
    expect(regressionsOf(undefined, X, ESTIMATE)).toEqual([]);
    expect(regressionsOf(Y, X, undefined)[0]!.fit).toEqual([]);
    // The empty series that Estimated Y defaults to without an arc
    expect(
      regressionsOf(Y, X, [{ name: '', type: 'float', values: [] }])[0]!.fit
    ).toEqual([]);
  });
});

describe('regressionOption', () => {
  const regressions = regressionsOf(Y, X, ESTIMATE);

  it('draws the points and the line, on axes titled by the ids, unless the Config titles the y axis', () => {
    const option = regressionOption(
      regressions,
      false,
      {},
      LOOK
    ) as unknown as Option;
    expect(option.xAxis).toMatchObject({ type: 'value', name: 'sleep' });
    expect(option.yAxis).toMatchObject({ type: 'value', name: 'rhr' });
    expect(option.series.map((s) => [s.type, s.name])).toEqual([
      ['scatter', 'rhr'],
      ['line', 'Linear Regression'],
    ]);
    // As Highcharts' lines in the theme, with no markers
    expect(option.series[1]!.showSymbol).toBe(false);
    const titled = regressionOption(
      regressions,
      false,
      { yAxis: { title: { text: 'Resting heart rate' } } },
      LOOK
    ) as unknown as Option;
    expect(titled.yAxis.name).toBe('Resting heart rate');
    const untitled = regressionOption(
      regressions,
      false,
      {
        yAxis: { title: { text: '' } },
        plotOptions: { line: { marker: { enabled: true } } },
      },
      LOOK
    ) as unknown as Option;
    expect(untitled.yAxis.name).toBeUndefined();
    expect(untitled.series[1]!.showSymbol).toBe(true);
  });

  it("describes what it plots against what to screen readers, without ECharts' raw points", () => {
    const option = regressionOption(regressions, true, {}, LOOK) as unknown as {
      aria: { enabled: boolean; label: { description: string } };
    };
    expect(option.aria.enabled).toBe(true);
    expect(option.aria.label.description).toBe(
      'Regression chart of rhr against sleep. 2 points, sleep from 6 to 8, rhr from 50 to 60.' +
        ' The regression line runs from 58 at 6 to 52 at 8.'
    );
  });

  it('draws only the points without an estimated Y, each named by its X id when there are several', () => {
    // Points colored by group: each group's X values are a series of their own, against one Y
    const groups = [
      {
        name: 'timestamp',
        type: 'datetime',
        isIndex: true,
        values: [1, 2, 3].map((s) => new Date(s * 1000)),
      },
      {
        name: 'id',
        type: 'str',
        isIndex: true,
        values: ['Group 1', 'Group 1', 'Group 2'],
      },
      { name: '', type: 'float', values: [8, 6, 7] },
    ] as TableType;
    const pc2 = series('PC 2', [50, 60, 55]);
    const option = regressionOption(
      regressionsOf(pc2, groups, undefined),
      true,
      {},
      LOOK
    ) as unknown as Option;
    expect(option.series.map((s) => [s.type, s.name, s.data])).toEqual([
      [
        'scatter',
        'Group 1',
        [
          [6, 60],
          [8, 50],
        ],
      ],
      ['scatter', 'Group 2', [[7, 55]]],
    ]);
    expect(option.xAxis.name).toBeUndefined();
    expect(option.yAxis.name).toBe('PC 2');
    const titled = regressionOption(
      regressionsOf(pc2, groups, undefined),
      false,
      { xAxis: { title: { text: 'PC 1' } } },
      LOOK
    ) as unknown as Option;
    expect(titled.xAxis.name).toBe('PC 1');
    expect(xAxisTitleOf({ xAxis: [{ title: { text: 'k' } }] })).toBe('k');
    expect(xAxisTitleOf({ xAxis: { title: { text: '' } } })).toBeUndefined();
    expect(xAxisTitleOf(undefined)).toBeUndefined();
  });

  it('draws an error bar from each estimate to its observed point, with the line in the legend', () => {
    const option = regressionOption(
      regressions,
      true,
      {},
      LOOK
    ) as unknown as Option;
    expect(option.series[2]).toMatchObject({
      type: 'custom',
      name: 'Linear Regression',
      // The estimates with an observed point at their own time
      data: [
        [6, 58, 60],
        [8, 52, 50],
      ],
    });
  });
});

describe('the Regression Chart on ECharts', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.matchMedia = vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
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

  it('draws its points, line and error bars as SVG in a report, with the points and the line in its legend', () => {
    act(() =>
      root.render(
        <MantineProvider>
          <ReportLayoutProvider value>
            <RegressionChartWidget
              label=""
              disabled={false}
              required={false}
              inputs={{ X, Y, 'Estimated Y': ESTIMATE }}
              settings={
                {
                  Config: '{}',
                  CSS: '',
                  'Display Errorbars': true,
                } as RegressionChartVizWidgetProps['settings']
              }
              outputs={{} as RegressionChartVizWidgetProps['outputs']}
              onWidgetUpdate={() => {}}
            />
          </ReportLayoutProvider>
        </MantineProvider>
      )
    );
    const svg = container.querySelector('[_echarts_instance_] svg')!;
    // Each error bar's stem and its two whiskers, in the text's color
    const strokes = [...svg.querySelectorAll('path')].filter(
      (path) => path.getAttribute('stroke') == LOOK.text
    );
    expect(strokes.length).toBeGreaterThanOrEqual(6);
    expect(
      [...container.querySelectorAll('button')].map((button) =>
        button.getAttribute('aria-label')
      )
    ).toEqual(['Show rhr', 'Show Linear Regression']);
  });

  it('draws an empty chart, which says it has no data, for a Y with no rows or no values', () => {
    const noRows = Y.map((column) => ({ ...column, values: [] })) as TableType;
    const noValues = Y.map((column) =>
      column.isIndex ? column : { ...column, values: column.values.map(() => 'NaN') }
    ) as TableType;
    for (const y of [noRows, noValues]) {
      act(() =>
        root.render(
          <MantineProvider>
            <ReportLayoutProvider value>
              <RegressionChartWidget
                label=""
                disabled={false}
                required={false}
                inputs={{ X, Y: y, 'Estimated Y': ESTIMATE }}
                settings={
                  {
                    Config: '{}',
                    CSS: '',
                    'Display Errorbars': true,
                  } as RegressionChartVizWidgetProps['settings']
                }
                outputs={{} as RegressionChartVizWidgetProps['outputs']}
                onWidgetUpdate={() => {}}
              />
            </ReportLayoutProvider>
          </MantineProvider>
        )
      );
      expect(
        container.querySelector('[_echarts_instance_]')!.getAttribute('aria-label')
      ).toBe('Regression chart with no data.');
    }
  });

  it('has no legend for a lone series of points, which its axes name', () => {
    act(() =>
      root.render(
        <MantineProvider>
          <ReportLayoutProvider value>
            <RegressionChartWidget
              label=""
              disabled={false}
              required={false}
              inputs={{
                X,
                Y,
                'Estimated Y': [{ name: '', type: 'float', values: [] }],
              }}
              settings={
                {
                  Config: '{}',
                  CSS: '',
                  'Display Errorbars': false,
                } as RegressionChartVizWidgetProps['settings']
              }
              outputs={{} as RegressionChartVizWidgetProps['outputs']}
              onWidgetUpdate={() => {}}
            />
          </ReportLayoutProvider>
        </MantineProvider>
      )
    );
    const element = container.querySelector(
      '[_echarts_instance_]'
    ) as HTMLElement;
    expect(container.querySelectorAll('button')).toHaveLength(0);
    // Nor ECharts' own, which would draw over the x axis's title: only the y axis names rhr
    const { legend } = getInstanceByDom(element)!.getOption() as {
      legend: { show?: boolean }[];
    };
    expect(legend.map(({ show }) => show)).toEqual([false]);
    const texts = [...element.querySelectorAll('svg text')].map(
      (text) => text.textContent
    );
    expect(texts).toContain('sleep');
    expect(texts.filter((text) => text == 'rhr')).toHaveLength(1);
  });
});
