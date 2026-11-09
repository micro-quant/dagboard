// @vitest-environment jsdom
// jsdom provides the browser globals that React, Mantine and ECharts' SVG renderer read.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { init } from 'echarts/core';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChartLook } from '../../shared/chart-theme.ts';
import { ReportLayoutProvider } from '../../shared/report-layout.ts';
import { darken } from '../../shared/utils/colors-util.ts';
import type { SingleHistogramVizWidgetProps } from './config.ts';
import SingleHistogramChartWidget, {
  singleHistogramData,
  singleHistogramOption,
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

// 1 to 10, one in each of 10 bins, and a missing value, left out
const VALUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, null];
const _ = null;

type Option = {
  xAxis: Record<string, unknown>[];
  series: Record<string, unknown>[];
};

describe('singleHistogramData', () => {
  it("puts the bins within each tail's percent of the values in that tail, and the others in Values", () => {
    const data = singleHistogramData(VALUES, 10, 1, 25, 25);
    expect(data.labels[0]).toBe('1.00');
    expect(data.parts).toEqual([
      { name: 'Tail Min', counts: [1, 1, _, _, _, _, _, _, _, _] },
      { name: 'Values', counts: [_, _, 1, 1, 1, 1, 1, 1, _, _] },
      { name: 'Tail Max', counts: [_, _, _, _, _, _, _, _, 1, 1] },
    ]);
    expect(data.density.length).toBeGreaterThan(0);
  });

  it('leaves out a tail whose percent is missing, and has nothing for no values', () => {
    expect(
      singleHistogramData(VALUES, 10, 1, undefined, 25).parts.map(
        ({ name }) => name
      )
    ).toEqual(['Values', 'Tail Max']);
    expect(singleHistogramData([null], 10, 1, 25, 25)).toEqual({
      labels: [],
      parts: [],
      density: [],
    });
  });

  it('leaves out NaN and the infinities, as a float array holds them, as it does a missing value', () => {
    const wire = (text: string) => text as unknown as number;
    expect(
      singleHistogramData(
        [...VALUES, wire('NaN'), wire('Infinity'), wire('-Infinity'), null],
        10,
        1,
        25,
        25
      )
    ).toEqual(singleHistogramData(VALUES, 10, 1, 25, 25));
  });

  it('gives equal percents mirrored tails, a bin that ends on the percent in its tail', () => {
    const tails = (percent: number) =>
      singleHistogramData(VALUES, 10, 1, percent, percent).parts.map(
        ({ name, counts }) => [name, counts.filter((c) => c != null).length]
      );
    expect(tails(10)).toEqual([
      ['Tail Min', 1],
      ['Values', 8],
      ['Tail Max', 1],
    ]);
    expect(tails(20)).toEqual([
      ['Tail Min', 2],
      ['Values', 6],
      ['Tail Max', 2],
    ]);
    expect(tails(30)).toEqual([
      ['Tail Min', 3],
      ['Values', 4],
      ['Tail Max', 3],
    ]);
  });
});

describe('singleHistogramOption', () => {
  it('draws the parts in one stack, the tails in the tail color, and the estimate darkened on a hidden axis', () => {
    const option = singleHistogramOption(
      singleHistogramData(VALUES, 10, 1, 25, 25),
      {},
      LOOK,
      '#ff0000'
    ) as unknown as Option;
    expect(option.xAxis[1]).toMatchObject({ type: 'value', show: false });
    expect(
      option.series.map((s) => [
        s.type,
        s.name,
        s.stack,
        (s.itemStyle as { color: string }).color,
      ])
    ).toEqual([
      ['bar', 'Tail Min', 'bins', '#ff0000'],
      ['bar', 'Values', 'bins', '#2caffe'],
      ['bar', 'Tail Max', 'bins', '#ff0000'],
      ['line', 'KDE', undefined, darken('#2caffe', 0.3)],
    ]);
    expect(option.series[3]).toMatchObject({ xAxisIndex: 1, yAxisIndex: 0 });
  });

  it('describes its bins and tails to screen readers, without the empty bins of each part', () => {
    const description = (values: (number | null)[]) =>
      (
        singleHistogramOption(
          singleHistogramData(values, 10, 1, 25, 25),
          {},
          LOOK,
          '#ff0000'
        ) as unknown as { aria: { label: { description: string } } }
      ).aria.label.description;
    expect(description(VALUES)).toBe(
      'Histogram of 10 values in 10 bins, at 1.00 to 10.00; the fullest, at 1.00, has 1 value. ' +
        'Tail Min: 2 values, in the bins at 1.00 to 2.00. ' +
        'Tail Max: 2 values, in the bins at 9.00 to 10.00.'
    );
    expect(description([null])).toBe('Histogram with no data.');
  });

  it('draws the estimate on the scale of the bars, from the first bin to the end of the last', () => {
    // -3 to 3 in 8 bins of 6/7: the last bin starts at 3
    const values = Array.from({ length: 61 }, (_, i) => -3 + i / 10);
    const data = singleHistogramData(values, 8, 1, 0, 0);
    expect(data.span![0]).toBe(-3);
    expect(data.span![1]).toBeCloseTo(3 + 6 / 7);
    // ECharts measures text on a canvas, which jsdom hasn't, so it estimates
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const chart = init(null, null, {
      renderer: 'svg',
      ssr: true,
      width: 800,
      height: 400,
    });
    chart.setOption(singleHistogramOption(data, {}, LOOK, '#ff0000'));
    // The bins' bands, by their centers
    const center = (bin: number) =>
      chart.convertToPixel({ xAxisIndex: 0 }, bin) as number;
    const band = center(1) - center(0);
    const density = (value: number) =>
      chart.convertToPixel({ xAxisIndex: 1 }, value) as number;
    // The least value at the first bin's left edge, the greatest at the last's, and 0 at the
    // middle of the bin that covers it
    expect(density(-3)).toBeCloseTo(center(0) - band / 2, 0);
    expect(density(3)).toBeCloseTo(center(7) - band / 2, 0);
    expect(density(0)).toBeCloseTo(center(3), 0);
    chart.dispose();
    vi.restoreAllMocks();
  });
});

describe('the Single Histogram on ECharts', () => {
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

  it('takes its tails from both inputs, and draws them as SVG in a report, with its parts in its legend', () => {
    act(() =>
      root.render(
        <MantineProvider>
          <ReportLayoutProvider value>
            <SingleHistogramChartWidget
              label=""
              disabled={false}
              required={false}
              inputs={{
                '': VALUES as readonly number[],
                'Tail Min %': 25,
                'Tail Max %': 0,
              }}
              settings={
                {
                  Config: '{}',
                  CSS: '',
                  'Bandwidth Factor': 1,
                  'Tail Color': '#ff0000',
                  'Number of Bins': 10,
                } as SingleHistogramVizWidgetProps['settings']
              }
              outputs={{} as SingleHistogramVizWidgetProps['outputs']}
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
    // Two bins in the low tail, and none in the high one, whose percent is 0
    expect([bars('#ff0000'), bars('#2caffe')]).toEqual([2, 8]);
    expect(
      [...container.querySelectorAll('button')].map((button) =>
        button.getAttribute('aria-label')
      )
    ).toEqual(['Show Tail Min', 'Show Values', 'Show KDE']);
  });
});
