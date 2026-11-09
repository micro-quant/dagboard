// @vitest-environment jsdom
// jsdom provides the browser globals that React, Mantine and ECharts' SVG renderer read.
import { chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { getInstanceByDom } from 'echarts/core';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ChartLook } from '../../shared/chart-theme.ts';
import { ReportLayoutProvider } from '../../shared/report-layout.ts';
import { timeAxis } from '../../shared/utils/echarts-option.ts';
import type { FanChartVizWidgetProps } from './config.ts';
import FanChartWidget, { fanChartOption, type FanSeries } from './echarts.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const LOOK: ChartLook = {
  colors: ['#111111', '#222222'],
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

const FANS: FanSeries[] = [
  {
    name: 'A',
    type: 'line',
    data: [
      [1000, 10],
      [2000, 12],
    ],
  },
  {
    name: '1σ',
    data: [
      [1000, 11, 9],
      [2000, -1, 14],
    ],
  },
];

type Option = {
  legend: unknown;
  aria: { label: { description: string } };
  xAxis: { type: string; axisLabel: { formatter: unknown } };
  series: Record<string, unknown>[];
};


// Its description's times, in US formats and UTC
beforeAll(() => chooseLocale({ ...ENGLISH, formats: 'en-US', timeZone: 'UTC' }));
afterAll(() => chooseLocale(ENGLISH));

describe('fanChartOption', () => {
  it('draws the main line 4 wide, above its band, a line at the lower edge with the width stacked on it', () => {
    const option = fanChartOption(FANS, {}, LOOK) as unknown as Option;
    // The shared time axis's labels, which write "3 Oct" in the chosen language, not US MM-DD-YY
    expect(option.xAxis).toEqual(timeAxis());
    expect(option.legend).toEqual({ show: false });
    const [line, edge, band] = option.series;
    expect(line).toMatchObject({
      type: 'line',
      name: 'A',
      z: 3,
      showSymbol: false,
      lineStyle: { width: 4, color: '#111111' },
    });
    expect(edge).toMatchObject({
      stack: 'band 1',
      stackStrategy: 'all',
      silent: true,
      data: [
        [1000, 9],
        [2000, -1],
      ],
    });
    expect(edge!.name).toBeUndefined();
    expect(band).toMatchObject({
      name: '1σ',
      stack: 'band 1',
      data: [
        [1000, 2],
        [2000, 15],
      ],
      areaStyle: { color: '#222222', opacity: 1 / 3 },
      lineStyle: { width: 0 },
      tooltip: { show: false },
    });
    // Of the main lines
    expect(option.aria.label.description).toBe(
      'Fan chart with 1 series: A. Data ranges from 1/1/1970, 12:00:01 AM to 1/1/1970, 12:00:02 AM. A: 2 values, from 10 to 12, the last 12.'
    );
  });

  it('leaves a gap in a band where either bound is missing, rather than a band to 0', () => {
    const option = fanChartOption(
      [
        {
          name: '1σ',
          data: [
            [1000, 11, 9],
            [2000, 12, null],
            [3000, null, 10],
          ] as number[][],
        },
      ],
      {},
      LOOK
    ) as unknown as Option;
    const [edge, band] = option.series;
    expect(edge!.data).toEqual([
      [1000, 9],
      [2000, null],
      [3000, null],
    ]);
    expect(band!.data).toEqual([
      [1000, 2],
      [2000, null],
      [3000, null],
    ]);
  });

  it("shows the main lines' markers where the Config does", () => {
    const option = fanChartOption(
      FANS,
      { plotOptions: { series: { marker: { enabled: true } } } },
      LOOK
    ) as unknown as Option;
    expect(option.series[0]!.showSymbol).toBe(true);
  });
});

describe('the Fan Chart on ECharts', () => {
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

  const times = [1000, 2000, 3000];
  const SERIES: TableType = [
    {
      name: 'timestamp',
      type: 'datetime',
      isIndex: true,
      values: [...times, ...times, ...times].map((time) => new Date(time)),
    },
    {
      name: 'id',
      type: 'str',
      isIndex: true,
      values: ['main', 'up1', 'down1'].flatMap((field) =>
        times.map(() => `A.${field}`)
      ),
    },
    { name: '', type: 'float', values: [10, 12, 11, 13, 15, 14, 7, 9, 8] },
  ] as TableType;

  const render = (
    config: string,
    onWidgetUpdate: FanChartVizWidgetProps['onWidgetUpdate'],
    series: TableType = SERIES
  ) =>
    act(() =>
      root.render(
        <MantineProvider>
          <ReportLayoutProvider value>
            <FanChartWidget
              label=""
              disabled={false}
              required={false}
              inputs={{ '': series }}
              settings={
                {
                  Config: config,
                  CSS: '',
                  'Specific Series': ['0'],
                  'Additional Lines': [],
                  'ID Column Regexp': '^(?<symbol>.*)\\.(?<field>.*)$',
                  'Main Field': 'main',
                  'Up Field': 'up',
                  'Down Field': 'down',
                } as unknown as FanChartVizWidgetProps['settings']
              }
              outputs={{} as FanChartVizWidgetProps['outputs']}
              onWidgetUpdate={onWidgetUpdate}
            />
          </ReportLayoutProvider>
        </MantineProvider>
      )
    );
  const chart = () =>
    getInstanceByDom(
      container.querySelector('[_echarts_instance_]') as HTMLElement
    )!;
  const timesOf = (table: TableType) =>
    table[0]!.values.map((time) => (time as Date).getTime());

  it('draws as SVG in a report, with no legend unless the Config shows it', () => {
    render('{}', () => {});
    expect(container.querySelector('[_echarts_instance_] svg')).not.toBeNull();
    expect(container.querySelectorAll('button')).toHaveLength(0);
    render('{"legend":{"enabled":true}}', () => {});
    expect(
      [...container.querySelectorAll('button')].map((button) =>
        button.getAttribute('aria-label')
      )
    ).toEqual(['Show A', 'Show 1σ']);
  });

  it('draws an empty chart, which says it has no data, for a series with no rows', () => {
    render('{}', () => {}, SERIES.map((column) => ({ ...column, values: [] })) as TableType);
    expect(container.querySelector('[_echarts_instance_] svg')).not.toBeNull();
    expect(
      container.querySelector('[_echarts_instance_]')!.getAttribute('aria-label')
    ).toBe('Fan chart with no data.');
  });

  it("sends the range a drag selects, and a click's nearest time on the main line", () => {
    const update = vi.fn();
    render('{}', update);
    act(() =>
      chart().trigger('datazoom', {
        batch: [{ startValue: 1500, endValue: 2500 }],
      })
    );
    expect(timesOf(update.mock.lastCall![0]['Selected Range'])).toEqual([
      2000, 2000, 2000,
    ]);
    act(() => chart().trigger('datazoom', { batch: [{ start: 0, end: 100 }] }));
    expect(timesOf(update.mock.lastCall![0]['Selected Range'])).toEqual([]);

    // A click in the middle of the plot is nearest the middle time
    const [x, y] = chart().convertToPixel({ gridIndex: 0 }, [2100, 12]) as [
      number,
      number,
    ];
    act(() => chart().getZr().trigger('click', { offsetX: x, offsetY: y }));
    const outputs = update.mock.lastCall![0];
    expect(outputs['Selected Timestamp']).toEqual(new Date(2000));
    expect(timesOf(outputs['Selection at Timestamp'])).toEqual([
      2000, 2000, 2000,
    ]);
  });
});
