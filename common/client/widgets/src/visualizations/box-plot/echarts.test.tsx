// @vitest-environment jsdom
// jsdom provides the browser globals that React, Mantine and ECharts' SVG renderer read.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { createRoot, type Root } from 'react-dom/client';
import { addLanguage, chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChartLook } from '../../shared/chart-theme.ts';
import { ReportLayoutProvider } from '../../shared/report-layout.ts';
import type { BoxPlotVizWidgetProps } from './config.ts';
import BoxPlotWidget, { boxPlotData, boxPlotOption } from './echarts.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const LOOK: ChartLook = {
  colors: ['#2caffe', '#544fc5'],
  colorAxis: ['#ffffff', '#000000'],
  candles: { up: 'green', upLine: 'green', down: 'red', downLine: 'red' },
  background: '#fafafa',
  text: '#2e2e2e',
  lines: '#dee2e6',
  tooltip: { background: '#ffffff', border: '#dee2e6' },
  fontFamily: 'Geist',
  fontSize: 16,
  animation: true,
  renderer: 'canvas',
};

// Each key's values come one by one, and the outliers before their box's quantiles
const MULTIMAP = [
  ['A-outliers', 30],
  ...[1, 2, 3, 4, 5].map((value) => ['A-quantiles', value]),
  ...[2, 4, 6, 8, 10].map((value) => ['B-quantiles', value]),
  ['A-outliers', -10],
  ['B-other', 7],
] as [string, number][];

type Option = {
  xAxis: Record<string, unknown>;
  yAxis: Record<string, unknown>;
  series: Record<string, unknown>[];
};

describe('boxPlotData', () => {
  it("makes a box of each key's quantiles, with its outliers at its place", () => {
    expect(boxPlotData(MULTIMAP)).toEqual({
      names: ['A', 'B'],
      boxes: [
        [1, 2, 3, 4, 5],
        [2, 4, 6, 8, 10],
      ],
      outliers: [
        [0, 30],
        [0, -10],
      ],
    });
    expect(boxPlotData(undefined)).toEqual({
      names: [],
      boxes: [],
      outliers: [],
    });
  });
});

describe('boxPlotOption', () => {
  it("draws the boxes as one series, filled with the background, and the outliers in the palette's first color", () => {
    const option = boxPlotOption(
      boxPlotData(MULTIMAP),
      {},
      LOOK
    ) as unknown as Option;
    expect(option.xAxis).toEqual({ type: 'category', data: ['A', 'B'] });
    // Titled as on a Highcharts chart
    expect(option.yAxis).toMatchObject({ name: 'Values' });
    expect(option.series).toMatchObject([
      {
        type: 'boxplot',
        name: 'Series 1',
        itemStyle: { color: '#fafafa', borderColor: '#2caffe' },
      },
      {
        type: 'scatter',
        name: 'Outlier',
        data: [
          [0, 30],
          [0, -10],
        ],
        itemStyle: { color: '#2caffe' },
      },
    ]);
  });

  it("describes each box's numbers and outliers to screen readers, without ECharts' indexes", () => {
    const option = boxPlotOption(boxPlotData(MULTIMAP), {}, LOOK) as unknown as {
      aria: { enabled: boolean; label: { description: string } };
    };
    expect(option.aria.enabled).toBe(true);
    expect(option.aria.label.description).toBe(
      'Box plot with 2 boxes.' +
        ' A: low 1, lower quartile 2, median 3, upper quartile 4, high 5. 2 outliers: -10; 30.' +
        ' B: low 2, lower quartile 4, median 6, upper quartile 8, high 10.'
    );
  });

  it('names its series, which the legend and the tooltip show, in the chosen language', async () => {
    addLanguage('de', async () => ({ catalog: { 'Series {number}': 'Serie {number}', Outlier: 'Ausreißer' } }));
    await chooseLocale({ ...ENGLISH, language: 'de' });
    try {
      const option = boxPlotOption(boxPlotData(MULTIMAP), {}, LOOK) as unknown as Option;
      expect(option.series.map(({ name }) => name)).toEqual(['Serie 1', 'Ausreißer']);
    } finally {
      await chooseLocale(ENGLISH);
    }
  });
});

describe('the Box Plot on ECharts', () => {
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

  it('draws its boxes as SVG in a report, with the boxes and the outliers in its legend, in their color', () => {
    act(() =>
      root.render(
        <MantineProvider>
          <ReportLayoutProvider value>
            <BoxPlotWidget
              label=""
              disabled={false}
              required={false}
              inputs={{ '': MULTIMAP }}
              settings={
                { Config: '{}', CSS: '' } as BoxPlotVizWidgetProps['settings']
              }
              outputs={{} as BoxPlotVizWidgetProps['outputs']}
              onWidgetUpdate={() => {}}
            />
          </ReportLayoutProvider>
        </MantineProvider>
      )
    );
    expect(container.querySelector('[_echarts_instance_] svg')).not.toBeNull();
    expect(
      [...container.querySelectorAll('button')].map((button) => [
        button.getAttribute('aria-label'),
        button.querySelector('rect, circle')!.getAttribute('fill'),
      ])
    ).toEqual([
      // Highcharts' palette, where the appearance sets none
      ['Show Series 1', '#2caffe'],
      ['Show Outlier', '#2caffe'],
    ]);
  });
});
