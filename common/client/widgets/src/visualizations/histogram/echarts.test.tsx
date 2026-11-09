// @vitest-environment jsdom
// jsdom provides the browser globals that React, Mantine and ECharts' SVG renderer read.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { init } from 'echarts/core';
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChartLook } from '../../shared/chart-theme.ts';
import { ReportLayoutProvider } from '../../shared/report-layout.ts';
import { darken } from '../../shared/utils/colors-util.ts';
import { DENSITY_STEPS } from '../../shared/utils/histogram-utils.ts';
import type { HistogramVizWidgetProps } from './config.ts';
import HistogramChartWidget, {
  histogramAxes,
  histogramData,
  histogramOption,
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

// A's values are 0 to 3, and B's 10 to 40; a row with no number is left out
const SERIES: TableType = [
  {
    name: 'timestamp',
    type: 'datetime',
    isIndex: true,
    values: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((t) => new Date(t * 1000)),
  },
  {
    name: 'id',
    type: 'str',
    isIndex: true,
    values: ['A', 'A', 'A', 'A', 'B', 'B', 'B', 'B', 'B'],
  },
  {
    name: '',
    type: 'float',
    values: [0, 1, 1, 3, 10, 20, 30, 40, null],
  },
] as TableType;

type Option = {
  xAxis: Record<string, unknown>[];
  yAxis: Record<string, unknown>[];
  series: Record<string, unknown>[];
};

describe('histogramData', () => {
  it("counts each id's values in bins, labelled where each id's start, with its curves as the settings show them", () => {
    const data = histogramData(SERIES, 4, 1, true, false);
    expect(data.labels).toEqual([
      '0.00/10.00',
      '1.00/20.00',
      '2.00/30.00',
      '3.00/40.00',
    ]);
    expect(data.bars).toEqual([
      { name: 'A', labels: ['0.00', '1.00', '2.00', '3.00'], counts: [1, 2, 0, 1] },
      { name: 'B', labels: ['10.00', '20.00', '30.00', '40.00'], counts: [1, 1, 1, 1] },
    ]);
    expect(data.densities.map(({ name, data }) => [name, data.length])).toEqual(
      [
        ['A', DENSITY_STEPS],
        ['B', DENSITY_STEPS],
      ]
    );
    expect(data.normals).toEqual([]);
    expect(histogramData(SERIES, 4, 1, false, true).normals).toHaveLength(2);
  });

  it('has empty bins for a series with none of its columns', () => {
    expect(histogramData(undefined, 3, 1, true, true)).toEqual({
      labels: ['', '', ''],
      bars: [],
      densities: [],
      normals: [],
    });
  });
});

describe('histogramOption', () => {
  it("draws each id's bars side by side, with no gap, from zero, and its curves on hidden axes, darkened", () => {
    const option = histogramOption(
      histogramData(SERIES, 4, 1, true, true),
      { yAxis: [{ opposite: true }, { title: { text: 'Histogram' } }] },
      LOOK
    ) as unknown as Option;
    expect(option.xAxis[0]).toMatchObject({ type: 'category' });
    // Each curve's axis spans its series' bins: A's 4 of 1 from 0, and B's 4 of 10 from 10
    expect(option.xAxis.slice(1)).toEqual(
      [
        [0, 4],
        [10, 50],
        [0, 4],
        [10, 50],
      ].map(([min, max]) => ({ type: 'value', show: false, min, max }))
    );
    // The first titled as on a Highcharts chart, where the Config titles it none
    expect(option.yAxis).toMatchObject([
      { position: 'right', scale: true, name: 'Values' },
      { name: 'Histogram', scale: false },
    ]);
    const [a, b, ...curves] = option.series;
    expect(a).toMatchObject({
      type: 'bar',
      name: 'A',
      yAxisIndex: 1,
      barGap: 0,
      barCategoryGap: 0,
    });
    expect(b).toMatchObject({ name: 'B' });
    expect(
      curves.map((s) => [
        s.name,
        s.xAxisIndex,
        s.yAxisIndex,
        (s.lineStyle as { color: string }).color,
      ])
    ).toEqual([
      ['A', 1, 0, darken('#2caffe', 0.3)],
      ['B', 2, 0, darken('#544fc5', 0.3)],
      ['A', 3, 0, darken('#2caffe', 0.3)],
      ['B', 4, 0, darken('#544fc5', 0.3)],
    ]);
  });

  it("describes each id's bins to screen readers, without ECharts' indexes or the curves' points", () => {
    const option = histogramOption(
      histogramData(SERIES, 4, 1, true, true),
      {},
      LOOK
    ) as unknown as { aria: { enabled: boolean; label: { description: string } } };
    expect(option.aria.enabled).toBe(true);
    expect(option.aria.label.description).toBe(
      'Histogram with 2 series: A, B. ' +
        'A: 4 values in 4 bins, at 0.00 to 3.00; the fullest, at 1.00, has 2 values. ' +
        'B: 4 values in 4 bins, at 10.00 to 40.00; the fullest, at 10.00, has 1 value.'
    );
    expect(
      (histogramOption(histogramData(undefined, 4, 1, true, true), {}, LOOK) as unknown as {
        aria: { label: { description: string } };
      }).aria.label.description
    ).toBe('Histogram with no data.');
  });

  it("draws each series' curves on the scale of its bars, from its first bin to the end of its last", () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const chart = init(null, null, {
      renderer: 'svg',
      ssr: true,
      width: 800,
      height: 400,
    });
    chart.setOption(
      histogramOption(histogramData(SERIES, 4, 1, true, true), {}, LOOK)
    );
    const center = (bin: number) =>
      chart.convertToPixel({ xAxisIndex: 0 }, bin) as number;
    const band = center(1) - center(0);
    const at = (axis: number, value: number) =>
      chart.convertToPixel({ xAxisIndex: axis }, value) as number;
    // A's KDE and normal curve on axes 1 and 3, B's on 2 and 4: each series' least value at the
    // first bin's left edge, and its greatest at the last bin's
    for (const [axis, min, max] of [
      [1, 0, 3],
      [2, 10, 40],
      [3, 0, 3],
      [4, 10, 40],
    ] as const) {
      expect(at(axis, min)).toBeCloseTo(center(0) - band / 2, 0);
      expect(at(axis, max)).toBeCloseTo(center(3) - band / 2, 0);
    }
    chart.dispose();
    vi.restoreAllMocks();
  });

  it("gives both y axes the Config's one, when it has one, and Highcharts' title where it has none", () => {
    expect(
      histogramAxes({ yAxis: { title: { text: 'Count' } } }).map(
        (axis) => axis.title
      )
    ).toEqual(['Count', 'Count']);
    expect(histogramAxes({}).map((axis) => axis.title)).toEqual([
      'Values',
      'Values',
    ]);
  });
});

describe('the Histogram on ECharts', () => {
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

  it('draws its bins as SVG in a report, with a button for each id in its legend', () => {
    act(() =>
      root.render(
        <MantineProvider>
          <ReportLayoutProvider value>
            <HistogramChartWidget
              label=""
              disabled={false}
              required={false}
              inputs={{ '': SERIES }}
              settings={
                {
                  Config: '{}',
                  CSS: '',
                  'Bandwidth Factor': 1,
                  'Number of Bins': 4,
                  'Show KDE': true,
                  'Show Normal Distribution': false,
                } as HistogramVizWidgetProps['settings']
              }
              outputs={{} as HistogramVizWidgetProps['outputs']}
              onWidgetUpdate={() => {}}
            />
          </ReportLayoutProvider>
        </MantineProvider>
      )
    );
    const bars = (fill: string) =>
      [...container.querySelectorAll('[_echarts_instance_] svg path')].filter(
        (path) => path.getAttribute('fill') == fill
      ).length;
    // In Highcharts' palette, where the appearance sets none: a bar for each id in each bin, an
    // empty bin's flat
    expect([bars('#2caffe'), bars('#544fc5')]).toEqual([4, 4]);
    // Each id's bars and estimate share a name, and a button
    expect(
      [...container.querySelectorAll('button')].map((button) =>
        button.getAttribute('aria-label')
      )
    ).toEqual(['Show A', 'Show B']);
  });
});
