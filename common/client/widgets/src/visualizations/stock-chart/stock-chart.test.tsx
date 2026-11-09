// @vitest-environment jsdom
// jsdom provides the browser globals that React, Mantine and ECharts' SVG renderer read. Lightweight
// Charts draws on a canvas, which jsdom hasn't, so a fake stands in for its chart.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import type { TableType } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import type { BarPrice } from 'lightweight-charts';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ChartCreditsProvider,
  type ChartCredits,
} from '../../shared/chart-credits.ts';
import type { ChartLook } from '../../shared/chart-theme.ts';
import { ReportLayoutProvider } from '../../shared/report-layout.ts';
import { yAxesOf } from '../../shared/utils/highcharts-config.ts';
import type { StockChartVizWidgetProps } from './config.ts';
import { stockChartOption } from './echarts.tsx';
import StockChartWidget, {
  candlesOf,
  chartLocale,
  chartOptions,
  pointsOf,
  priceDecimals,
  priceFormatOf,
  timeShift,
} from './lightweight.tsx';
import type { StockData } from './stock-data.ts';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * A chart that the fake Lightweight Charts made: its options, its series' options, the time ranges
 * it was shown, where `fit` is all of it, and its handler of its scales' size.
 */
interface FakeChart {
  options: { layout?: { attributionLogo?: boolean } };
  series: { options: Record<string, unknown> }[];
  shown: ({ from: number; to: number } | 'fit')[];
  sized?: () => void;
  // Where the crosshair is set, at a price and a time, or null once it's cleared
  crosshair?: { price: number; time: number } | null;
}

// The fake chart's plot: right of a left scale 40 pixels wide, 500 wide and 300 high, with two
// points on its time scale, at 0 and 250 pixels in it
const PLOT = { left: 40, width: 500, height: 300 };

const charts = vi.hoisted(() => [] as FakeChart[]);

vi.mock('lightweight-charts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createChart: (_: HTMLElement, options: FakeChart['options']) => {
    const chart: FakeChart = { options, series: [], shown: [] };
    charts.push(chart);
    return {
      addSeries: (_type: unknown, options: Record<string, unknown>) => {
        const drawing = { options: { ...options } };
        chart.series.push(drawing);
        return {
          setData: () => {},
          applyOptions: (more: Record<string, unknown>) =>
            Object.assign(drawing.options, more),
        };
      },
      applyOptions: () => {},
      panes: () => [],
      priceScale: (id: string) => ({ width: () => (id == 'left' ? 40 : 0) }),
      paneSize: () => ({ width: 500, height: 300 }),
      timeScale: () => ({
        fitContent: () => chart.shown.push('fit'),
        setVisibleRange: (range: { from: number; to: number }) =>
          chart.shown.push(range),
        width: () => 500,
        coordinateToLogical: (x: number) => x / 250,
        getVisibleLogicalRange: () => null,
        subscribeSizeChange: (handler: () => void) => (chart.sized = handler),
      }),
      subscribeClick: () => {},
      setCrosshairPosition: (price: number, time: number) =>
        (chart.crosshair = { price, time }),
      clearCrosshairPosition: () => (chart.crosshair = null),
      resize: () => {},
      remove: () => {},
    };
  },
}));

const LOOK: ChartLook = {
  colors: ['#111111', '#222222', '#333333'],
  colorAxis: ['#ffffff', '#000000'],
  candles: {
    up: '#00aa00',
    upLine: '#008800',
    down: '#aa0000',
    downLine: '#880000',
  },
  background: '#ffffff',
  text: '#2e2e2e',
  lines: '#dee2e6',
  tooltip: { background: '#ffffff', border: '#dee2e6' },
  fontFamily: 'Geist',
  fontSize: 16,
  animation: true,
  renderer: 'canvas',
};

const DAY = 86_400_000;

describe('the Stock Chart on Lightweight Charts', () => {
  it('gives the candles and points in order, once a time, in seconds', () => {
    expect(
      candlesOf([
        [2 * DAY, 2, 4, 1, 3],
        [DAY, 1, 2, 0.5, 1.5],
        [2 * DAY, 9, 9, 9, 9],
      ])
    ).toEqual([
      { time: DAY / 1000, open: 1, high: 2, low: 0.5, close: 1.5 },
      { time: (2 * DAY) / 1000, open: 2, high: 4, low: 1, close: 3 },
    ]);
    expect(pointsOf([[DAY, 7]])).toEqual([{ time: DAY / 1000, value: 7 }]);
  });

  // Lightweight Charts' prices are numbers of a type of their own
  const price = (value: number) => value as BarPrice;

  it('shows prices with two decimals, or more for small ones, to five significant digits', () => {
    expect(priceDecimals([151.2, 149.8])).toBe(2);
    expect(priceDecimals([43_210.5])).toBe(2);
    expect(priceDecimals([1.08765, 1.0912])).toBe(4);
    expect(priceDecimals([0.0000123, 0.0000131])).toBe(9);
    expect(priceDecimals([-0.004, 0.002])).toBe(7);
    expect(priceDecimals([])).toBe(2);
    expect(priceDecimals([NaN, 0])).toBe(2);
    expect(priceDecimals([1e-30])).toBe(10);
  });

  it("formats a series' prices at its decimals, in the chosen formats, with a step to match", async () => {
    const coin = priceFormatOf([0.0000123, 0.0000131]);
    expect(coin.minMove).toBe(1e-9);
    expect(coin.formatter(price(0.0000123))).toBe('0.000012300');
    const rate = priceFormatOf([1.08765]);
    expect(rate.formatter(price(1.08765))).toBe('1.0877');
    expect(rate.formatter(price(-0.00001))).toBe('0.0000');
    expect(priceFormatOf([43_210.5]).formatter(price(43_210.5))).toBe(
      '43,210.50'
    );
    await chooseLocale({ ...ENGLISH, formats: 'de-DE' });
    expect(priceFormatOf([1.08765]).formatter(price(1.08765))).toBe('1,0877');
    await chooseLocale(ENGLISH);
  });

  it("takes the look's colors and fonts, with TradingView's logo only where asked", () => {
    const options = chartOptions(LOOK, false, false);
    expect(options.layout).toMatchObject({
      background: { color: '#ffffff' },
      textColor: '#2e2e2e',
      fontFamily: 'Geist',
      fontSize: 16,
      attributionLogo: false,
    });
    expect(options.grid?.horzLines?.color).toBe('#dee2e6');
    expect(options.crosshair?.vertLine?.labelBackgroundColor).toBe('#2e2e2e');
    expect(options.timeScale?.timeVisible).toBe(false);
    expect(chartOptions(LOOK, true, false).timeScale?.timeVisible).toBe(true);
    expect(chartOptions(LOOK, false, true).layout?.attributionLogo).toBe(true);
  });

  it('shows times within a day in the chosen time zone, and days as the days they are', async () => {
    // 20:30 on Oct 28 UTC: 05:30 on Oct 29 in Tokyo
    const evening = Date.UTC(2026, 9, 28, 20, 30);
    const tokyo = Date.UTC(2026, 9, 29, 5, 30);
    expect(timeShift(true).to(evening)).toBe(evening);
    try {
      await chooseLocale({ ...ENGLISH, timeZone: 'Asia/Tokyo' });
      const { to, from } = timeShift(true);
      expect(pointsOf([[evening, 7]], to)).toEqual([
        { time: tokyo / 1000, value: 7 },
      ]);
      expect(from(tokyo)).toBe(evening);
      expect(timeShift(false).to(DAY)).toBe(DAY);
    } finally {
      await chooseLocale(ENGLISH);
    }
  });

  it("formats dates in the browser's language, or in English where Intl refuses its tag", () => {
    expect(chartLocale('fr-FR')).toBe('fr-FR');
    expect(chartLocale('en-US@posix')).toBe('en-US');
  });
});

describe("the Stock Chart on ECharts' candlestick, for print", () => {
  const candles = [{ name: 'AAPL', data: [[DAY, 1, 4, 0.5, 3]] }];
  const lines = [{ name: 'MACD', data: [[DAY, 0.2]] }];
  type Option = {
    aria: { enabled: boolean; label: { description: string } };
    grid: unknown[];
    xAxis: { gridIndex: number }[];
    yAxis: { gridIndex: number; position: string }[];
    series: Record<string, unknown>[];
  };
  const option = (data: Omit<StockData, 'candles' | 'lines'>) =>
    stockChartOption({ candles, lines, ...data }, LOOK) as unknown as Option;

  it('gives ECharts its candles as open, close, low and high, and the lines after them in the palette', () => {
    const { series } = option({ axes: [], linesOn: 'candles' });
    expect(series[0]).toMatchObject({
      type: 'candlestick',
      data: [[DAY, 1, 3, 0.5, 4]],
    });
    // The theme colors the candles (chart-theme.ts)
    expect(series[0]!.itemStyle).toBeUndefined();
    expect(series[1]).toMatchObject({
      type: 'line',
      xAxisIndex: 0,
      yAxisIndex: 0,
      color: '#222222',
    });
  });

  it('describes its series to a screen reader as the chart on screen does', () => {
    expect(option({ axes: [], linesOn: 'candles' }).aria).toEqual({
      enabled: true,
      label: {
        description:
          'Stock chart with 2 series: AAPL, MACD. Data ranges from 1/2/1970 to 1/2/1970. ' +
          'AAPL: 1 value, from 3 to 3, the last 3. MACD: 1 value, from 0.2 to 0.2, the last 0.2.',
      },
    });
    const empty = stockChartOption(
      { candles: [], lines: [], axes: [], linesOn: 'candles' },
      LOOK
    ) as unknown as Option;
    expect(empty.aria.label.description).toBe('Stock chart with no data.');
  });

  it('draws the additional lines in a pane below for stacked axes, and on a scale of their own for others', () => {
    const panes = option({
      axes: yAxesOf({
        yAxis: [{ height: '64%' }, { top: '70%', height: '30%' }],
      }),
      linesOn: 'pane',
    });
    expect(panes.grid).toHaveLength(2);
    expect(panes.xAxis.map((axis) => axis.gridIndex)).toEqual([0, 1]);
    expect(panes.yAxis.map((axis) => axis.gridIndex)).toEqual([0, 1]);
    expect(panes.series[1]).toMatchObject({ xAxisIndex: 1, yAxisIndex: 1 });

    const scale = option({
      axes: yAxesOf({ yAxis: [{}, {}] }),
      linesOn: 'scale',
    });
    expect(scale.grid).toHaveLength(1);
    expect(scale.yAxis[1]).toMatchObject({ gridIndex: 0, position: 'right' });
    expect(scale.series[1]).toMatchObject({ xAxisIndex: 0, yAxisIndex: 1 });
  });
});

describe('the Stock Chart', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    charts.length = 0;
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

  // Two days of SIM's candles, with its 20-day average as an additional line
  const fields = ['open', 'high', 'low', 'close', 'sma'];
  const SERIES = [
    {
      name: 'timestamp',
      type: 'datetime',
      isIndex: true,
      values: [DAY, 2 * DAY].flatMap((day) => fields.map(() => new Date(day))),
    },
    {
      name: 'id',
      type: 'str',
      isIndex: true,
      values: [DAY, 2 * DAY].flatMap(() =>
        fields.map((field) => `SIM.${field}`)
      ),
    },
    {
      name: '',
      type: 'float',
      values: [1, 4, 0.5, 3, 2, 3, 5, 2, 4, 3],
    },
  ] as TableType;

  const chart = ({
    inReport = false,
    credits,
    colorScheme,
    onWidgetUpdate = () => {},
    outputs = {},
  }: {
    outputs?: Record<string, unknown>;
    inReport?: boolean;
    credits?: ChartCredits;
    colorScheme?: 'light' | 'dark';
    onWidgetUpdate?: StockChartVizWidgetProps['onWidgetUpdate'];
  }) => {
    const widget = (
      <ReportLayoutProvider value={inReport}>
        <StockChartWidget
          label=""
          disabled={false}
          required={false}
          inputs={{ '': SERIES }}
          settings={
            {
              Config: '{}',
              CSS: '',
              'Specific Series': ['0'],
              'Additional Lines': ['sma'],
              'ID Column Regexp': '^(?<symbol>.*)\\.(?<field>.*)$',
              'Open Field': 'open',
              'High Field': 'high',
              'Low Field': 'low',
              'Close Field': 'close',
            } as StockChartVizWidgetProps['settings']
          }
          outputs={outputs as StockChartVizWidgetProps['outputs']}
          onWidgetUpdate={onWidgetUpdate}
        />
      </ReportLayoutProvider>
    );
    return (
      <MantineProvider forceColorScheme={colorScheme}>
        {credits ? (
          <ChartCreditsProvider value={credits}>{widget}</ChartCreditsProvider>
        ) : (
          widget
        )}
      </MantineProvider>
    );
  };
  const button = (name: string) =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);

  it("draws on Lightweight Charts on screen, with TradingView's logo unless the edition's Licences page credits it", () => {
    act(() => root.render(chart({})));
    expect(charts).toHaveLength(1);
    expect(charts[0]!.options.layout?.attributionLogo).toBe(true);
    expect(container.querySelector('[_echarts_instance_]')).toBeNull();

    act(() => root.render(chart({ credits: 'page' })));
    expect(charts.at(-1)!.options.layout?.attributionLogo).toBe(false);
  });

  it('is one image to a screen reader, named by what it shows, a candle by its close', () => {
    act(() => root.render(chart({})));
    const plot = container.querySelector('[role="img"]')!;
    expect(plot.getAttribute('aria-label')).toMatch(
      /^Stock chart with 2 series: SIM, sma\. Data ranges from .+ to .+\. SIM: 2 values, from 3 to 4, the last 4\. sma: 2 values, from 2 to 3, the last 3\.$/
    );
  });

  it("names its legend's buttons as Highcharts' legend does, and they hide and show their series, through a new drawing too", () => {
    act(() => root.render(chart({})));
    const sma = button('Show sma')!;
    expect(button('Show SIM')!.getAttribute('aria-pressed')).toBe('true');
    expect(sma.getAttribute('aria-pressed')).toBe('true');

    act(() => sma.click());
    expect(sma.getAttribute('aria-pressed')).toBe('false');
    expect(charts[0]!.series.map(({ options }) => options.visible)).toEqual([
      true,
      false,
    ]);

    // The dark color scheme draws the chart again, with the line still hidden
    act(() => root.render(chart({ colorScheme: 'dark' })));
    expect(charts).toHaveLength(2);
    expect(charts[1]!.series.map(({ options }) => options.visible)).toEqual([
      true,
      false,
    ]);

    act(() => button('Show sma')!.click());
    expect(button('Show sma')!.getAttribute('aria-pressed')).toBe('true');
    expect(charts[1]!.series[1]!.options.visible).toBe(true);
  });

  it('lets the keyboard move along its times, hear their values, and select one, as a click does', () => {
    const sent: Record<string, unknown>[] = [];
    act(() =>
      root.render(
        chart({ onWidgetUpdate: (outputs) => sent.push({ ...outputs }) })
      )
    );
    const box = container.querySelector<HTMLElement>('[role="group"]')!;
    expect(box.tabIndex).toBe(0);
    expect(box.getAttribute('aria-label')).toBe(
      'Points: the arrow keys move between them, and Enter selects one'
    );
    const spoken = () => box.querySelector('[aria-live]')!.textContent;
    const press = (key: string) => {
      const event = new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        box.dispatchEvent(event);
      });
      return event.defaultPrevented;
    };

    // Focus from the keyboard shows the first time, with the crosshair at the candle's close
    act(() => box.focus());
    expect(charts[0]!.crosshair).toEqual({ price: 3, time: DAY / 1000 });
    expect(spoken()).toMatch(
      /^.+\. SIM: open 1, high 4, low 0\.5, close 3\. sma: 2$/
    );

    expect(press('ArrowRight')).toBe(true);
    expect(charts[0]!.crosshair).toEqual({ price: 4, time: (2 * DAY) / 1000 });
    expect(spoken()).toMatch(/SIM: open 3, high 5, low 2, close 4\. sma: 3$/);
    // The last time stays the last
    press('ArrowRight');
    expect(charts[0]!.crosshair).toEqual({ price: 4, time: (2 * DAY) / 1000 });
    press('Home');
    expect(charts[0]!.crosshair).toEqual({ price: 3, time: DAY / 1000 });
    press('End');
    expect(charts[0]!.crosshair).toEqual({ price: 4, time: (2 * DAY) / 1000 });

    // A series the legend hides isn't heard
    act(() => button('Show SIM')!.click());
    act(() => box.focus());
    press('ArrowLeft');
    expect(spoken()).toMatch(/^.+\. sma: 2$/);
    expect(charts[0]!.crosshair).toEqual({ price: 2, time: DAY / 1000 });
    act(() => button('Show SIM')!.click());
    act(() => box.focus());

    // Enter selects the time as a click on it does, and so does Space
    expect(sent).toHaveLength(0);
    expect(press('Enter')).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]!['Selected Timestamp']).toEqual(new Date(DAY));
    expect((sent[0]!['Selection at Timestamp'] as TableType)[2]!.values).toEqual(
      [1, 4, 0.5, 3, 2]
    );
    press('End');
    press(' ');
    expect(sent[1]!['Selected Timestamp']).toEqual(new Date(2 * DAY));

    // Escape and leaving the chart take the crosshair off, and other keys are the page's
    press('Escape');
    expect(charts[0]!.crosshair).toBeNull();
    expect(press('a')).toBe(false);
    press('Home');
    act(() => box.blur());
    expect(charts[0]!.crosshair).toBeNull();
  });

  it("selects the range a drag across its plot spans, which it zooms to, until Reset zoom, as Highcharts' zoomType does", () => {
    const sent: Record<string, unknown>[] = [];
    act(() =>
      root.render(
        chart({ onWidgetUpdate: (outputs) => sent.push({ ...outputs }) })
      )
    );
    expect(charts[0]!.options).toMatchObject({
      handleScroll: false,
      handleScale: false,
    });
    expect(charts[0]!.shown).toEqual(['fit']);
    // The plot's marker, once the chart has laid out its scales
    act(() => charts[0]!.sized!());
    const plot = container.querySelector<HTMLElement>('[data-chart-plot]')!;
    expect(plot.style.left).toBe('40px');
    expect(plot.style.width).toBe('500px');
    expect(plot.style.height).toBe('300px');

    // From the first day's point to past the second's, which takes in both days
    // The element Lightweight Charts draws in, inside the image a screen reader reads
    const element = plot.parentElement!.querySelector('[role="img"] > div')!;
    const pointer = (type: string, x: number) =>
      act(() => {
        (type == 'pointerdown' ? element : window).dispatchEvent(
          new MouseEvent(type, { clientX: x, button: 0, bubbles: true })
        );
      });
    pointer('pointerdown', PLOT.left + 10);
    pointer('pointermove', PLOT.left + 300);
    pointer('pointerup', PLOT.left + 400);
    const days = { from: DAY / 1000, to: (2 * DAY) / 1000 };
    expect(charts[0]!.shown.at(-1)).toEqual(days);
    const range = (index: number) =>
      (sent[index]!['Selected Range'] as TableType)[2]!.values;
    expect(range(0)).toEqual([1, 4, 0.5, 3, 2, 3, 5, 2, 4, 3]);

    // A new drawing of the chart keeps the zoom
    act(() => root.render(chart({ colorScheme: 'dark' })));
    expect(charts[1]!.shown).toEqual([days]);

    // Reset zoom shows the whole range again, and sends an empty range. The chart drawn again with
    // the range it sent in its outputs, as the dagboard gives them back, sends nothing again
    act(() =>
      root.render(
        chart({ outputs: sent[0], onWidgetUpdate: (o) => sent.push({ ...o }) })
      )
    );
    expect(sent).toHaveLength(1);
    const resetZoom = () =>
      [...container.querySelectorAll('button')].find(
        ({ textContent }) => textContent == 'Reset zoom'
      );
    act(() => resetZoom()!.click());
    expect(charts.at(-1)!.shown.at(-1)).toBe('fit');
    expect(range(1)).toEqual([]);
    expect(resetZoom()).toBeUndefined();

    // A press without a drag is a click, which selects no range
    pointer('pointerdown', PLOT.left + 10);
    pointer('pointerup', PLOT.left + 11);
    expect(sent).toHaveLength(2);
  });

  it("leaves its zoom alone after a drag the browser cancelled, as a finger's that scrolls the page, and after another pointer's", () => {
    const sent: Record<string, unknown>[] = [];
    act(() =>
      root.render(
        chart({ onWidgetUpdate: (outputs) => sent.push({ ...outputs }) })
      )
    );
    act(() => charts[0]!.sized!());
    const plot = container.querySelector<HTMLElement>('[data-chart-plot]')!;
    // The element Lightweight Charts draws in, inside the image a screen reader reads
    const element = plot.parentElement!.querySelector('[role="img"] > div')!;
    const pointer = (type: string, x: number, pointerId: number) =>
      act(() => {
        const event = new MouseEvent(type, {
          clientX: x,
          button: 0,
          bubbles: true,
        });
        Object.assign(event, { pointerId });
        (type == 'pointerdown' ? element : window).dispatchEvent(event);
      });
    const brush = () =>
      [...plot.parentElement!.querySelectorAll<HTMLElement>('div')].filter(
        (div) => div.style.background !== ''
      );
    const before = brush().length;

    // A finger presses the plot and moves, and the browser scrolls instead
    pointer('pointerdown', PLOT.left + 10, 1);
    pointer('pointermove', PLOT.left + 200, 1);
    expect(brush().length).toBeGreaterThan(before);
    pointer('pointercancel', PLOT.left + 200, 1);
    expect(brush()).toHaveLength(before);
    // The next tap elsewhere on the page ends no drag
    pointer('pointerup', PLOT.left + 400, 2);
    expect(charts[0]!.shown).toEqual(['fit']);

    // Nor does another pointer's release end a drag in progress
    pointer('pointerdown', PLOT.left + 10, 3);
    pointer('pointermove', PLOT.left + 300, 3);
    pointer('pointerup', PLOT.left + 400, 4);
    expect(charts[0]!.shown).toEqual(['fit']);
    pointer('pointerup', PLOT.left + 400, 3);
    expect(charts[0]!.shown.at(-1)).toEqual({
      from: DAY / 1000,
      to: (2 * DAY) / 1000,
    });
    expect(sent).toHaveLength(1);
  });

  it('starts zoomed to the range its output holds when drawn anew, as after a reload, with Reset zoom', () => {
    const sent: Record<string, unknown>[] = [];
    // The second day's candle and line, as a drag over it sent them
    const secondDay = SERIES.map((col) => ({
      ...col,
      values: col.values.slice(5),
    })) as TableType;
    act(() =>
      root.render(
        chart({
          outputs: { 'Selected Range': secondDay },
          onWidgetUpdate: (outputs) => sent.push({ ...outputs }),
        })
      )
    );
    expect(charts[0]!.shown).toEqual([
      { from: (2 * DAY) / 1000, to: (2 * DAY) / 1000 },
    ]);
    const resetZoom = [...container.querySelectorAll('button')].find(
      ({ textContent }) => textContent == 'Reset zoom'
    );
    expect(sent).toEqual([]);
    // Pressed from the keyboard, the button goes, and its focus stays on the chart's box
    const box = resetZoom!.parentElement!;
    resetZoom!.focus();
    act(() => resetZoom!.click());
    expect(charts[0]!.shown.at(-1)).toBe('fit');
    expect((sent[0]!['Selected Range'] as TableType)[2]!.values).toEqual([]);
    expect(resetZoom!.isConnected).toBe(false);
    expect(document.activeElement).toBe(box);
  });

  it("draws on ECharts' candlestick as SVG in a report, which prints as vectors, with the same legend", () => {
    act(() => root.render(chart({ inReport: true })));
    expect(charts).toHaveLength(0);
    expect(container.querySelector('[_echarts_instance_] svg')).not.toBeNull();
    expect(button('Show SIM')!.getAttribute('aria-pressed')).toBe('true');
    expect(button('Show sma')!.getAttribute('aria-pressed')).toBe('true');
  });
});
