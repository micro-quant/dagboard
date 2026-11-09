import { DEFAULT_THEME, mergeMantineTheme } from '@mantine/core';
import { CandlestickChart, HeatmapChart, LineChart } from 'echarts/charts';
import {
  GridComponent,
  LegendComponent,
  TooltipComponent,
  VisualMapComponent,
} from 'echarts/components';
import { init, use } from 'echarts/core';
import { SVGRenderer } from 'echarts/renderers';
import { describe, expect, it } from 'vitest';

import {
  CHART_TOOLTIP_CLASS,
  chartLookOf,
  echartsTheme,
  fontPixels,
  neutralOn,
} from './chart-theme.ts';

use([
  CandlestickChart,
  HeatmapChart,
  LineChart,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  VisualMapComponent,
  SVGRenderer,
]);

const MANTINE = mergeMantineTheme(DEFAULT_THEME, {
  fontFamily: 'Geist, sans-serif',
});

// The appearance's dashboard-theme section, as the app's Chart Colors, Graph Heatmap Colors and
// Candle Colors set it
const APPEARANCE = {
  colors: ['#2F8F94', '#D9822B', '#5D7CC4'],
  colorAxis: {
    stops: [
      [0, '#228BE6'],
      [0.5, '#FFFFFF'],
      [1, '#8B0000'],
    ],
    minColor: '#228BE6',
    maxColor: '#8B0000',
  },
  plotOptions: {
    candlestick: {
      upColor: '#1F7A7F',
      upLineColor: '#1F7A7F',
      color: '#D9822B',
      lineColor: '#D9822B',
    },
  },
} as Parameters<typeof chartLookOf>[0];

describe('chartLookOf', () => {
  it("takes the appearance's palette, color axis and candles, and Mantine's font in pixels", () => {
    const look = chartLookOf(APPEARANCE, MANTINE, 'light', false);
    expect(look).toMatchObject({
      colors: ['#2F8F94', '#D9822B', '#5D7CC4'],
      colorAxis: ['#228BE6', '#FFFFFF', '#8B0000'],
      candles: {
        up: '#1F7A7F',
        upLine: '#1F7A7F',
        down: '#D9822B',
        downLine: '#D9822B',
      },
      fontFamily: 'Geist, sans-serif',
      fontSize: 16,
    });
  });

  it('draws on the card in light and dark, as the Highcharts theme does', () => {
    const { colors, white } = MANTINE;
    expect(chartLookOf(APPEARANCE, MANTINE, 'light', false)).toMatchObject({
      background: white,
      text: colors.dark[6],
      lines: colors.gray[3],
      tooltip: { background: white, border: colors.gray[3] },
    });
    expect(chartLookOf(APPEARANCE, MANTINE, 'dark', false)).toMatchObject({
      background: colors.dark[6],
      text: white,
      lines: colors.dark[4],
      tooltip: { background: colors.dark[7], border: colors.dark[4] },
    });
  });

  it("puts the color axis's white on the card: unchanged on white, a grey as dark as the dark card", () => {
    expect(chartLookOf(APPEARANCE, MANTINE, 'light', false).colorAxis).toEqual([
      '#228BE6',
      '#FFFFFF',
      '#8B0000',
    ]);
    // Mantine's dark card, #2e2e2e, is a grey already
    expect(chartLookOf(APPEARANCE, MANTINE, 'dark', false).colorAxis).toEqual([
      '#228BE6',
      MANTINE.colors.dark[6],
      '#8B0000',
    ]);
    // A tinted card's grey has its lightness and no hue
    expect(neutralOn(['#fff', 'white', '#0022ff'], '#222e34')).toEqual([
      '#2b2b2b',
      '#2b2b2b',
      '#0022ff',
    ]);
    expect(neutralOn(['#e6e9ff', '#0022ff'], '#222e34')).toEqual([
      '#e6e9ff',
      '#0022ff',
    ]);
  });

  it('draws as SVG without animation in a report, and on a canvas on screen', () => {
    expect(chartLookOf({}, MANTINE, 'light', true)).toMatchObject({
      renderer: 'svg',
      animation: false,
    });
    expect(chartLookOf({}, MANTINE, 'light', false)).toMatchObject({
      renderer: 'canvas',
      animation: true,
    });
  });

  it('draws without animation while the system asks to reduce motion', () => {
    expect(chartLookOf({}, MANTINE, 'light', false, true)).toMatchObject({
      renderer: 'canvas',
      animation: false,
    });
  });

  it("keeps Highcharts' palette and color axis where the appearance sets none", () => {
    const look = chartLookOf({}, MANTINE, 'light', false);
    expect(look.colors[0]).toBe('#2caffe');
    expect(look.colorAxis).toEqual(['#e6e9ff', '#0022ff']);
    expect(
      chartLookOf(
        { colorAxis: { minColor: '#000000', maxColor: '#ffffff' } },
        MANTINE,
        'light',
        false
      ).colorAxis
    ).toEqual(['#000000', '#ffffff']);
  });

  it('reads a font size in rem, at the scale, or in pixels', () => {
    expect(fontPixels('calc(1rem * var(--mantine-scale))', 1.25)).toBe(20);
    expect(fontPixels('0.875rem', 1)).toBe(14);
    expect(fontPixels('12px', 1)).toBe(12);
    expect(fontPixels(13, 1)).toBe(13);
  });
});

describe('echartsTheme', () => {
  const look = chartLookOf(APPEARANCE, MANTINE, 'dark', true);
  type Merged = Record<string, Record<string, unknown>[]> & {
    backgroundColor: string;
    color: string[];
  };
  // A chart in the theme, drawn as SVG without a page, and the option it merged from the theme
  const draw = (option: Record<string, unknown>) => {
    const chart = init(null, echartsTheme(look), {
      renderer: 'svg',
      ssr: true,
      width: 400,
      height: 300,
    });
    chart.setOption(option);
    const merged = chart.getOption() as unknown as Merged;
    const svg = chart.renderToSVGString();
    chart.dispose();
    return { merged, svg };
  };

  it('gives a chart the palette, background, axes, legend and tooltip of the look', () => {
    const { merged, svg } = draw({
      legend: {},
      tooltip: {},
      xAxis: { type: 'time' },
      yAxis: { type: 'value' },
      series: [
        {
          type: 'line',
          name: 'AAPL',
          data: [
            [1000, 1],
            [2000, 2],
          ],
        },
      ],
    });
    expect(merged.color).toEqual(look.colors);
    expect(merged.backgroundColor).toBe(look.background);
    expect(merged.tooltip![0]).toMatchObject({
      className: CHART_TOOLTIP_CLASS,
      backgroundColor: look.tooltip.background,
      borderColor: look.tooltip.border,
      textStyle: { color: look.text, fontFamily: look.fontFamily },
    });
    expect(merged.legend![0]).toMatchObject({
      textStyle: { color: look.text, fontSize: look.fontSize },
    });
    expect(merged.xAxis![0]).toMatchObject({
      axisLabel: { color: look.text },
      splitLine: { show: false },
    });
    expect(merged.yAxis![0]).toMatchObject({
      splitLine: { show: true, lineStyle: { color: look.lines } },
    });
    // The first line in the palette's first color, on the dark card, in the look's font
    expect(svg).toContain(`stroke="${look.colors[0]}"`);
    expect(svg).toContain(`fill="${look.background}"`);
    expect(svg).toContain(look.fontFamily);
  });

  it("colors by value on the appearance's color axis, from low to high", () => {
    const { merged } = draw({
      xAxis: { type: 'category', data: ['A'] },
      yAxis: { type: 'category', data: ['1', '2'] },
      visualMap: { min: 0, max: 1 },
      series: [
        {
          type: 'heatmap',
          data: [
            [0, 0, 0],
            [0, 1, 1],
          ],
        },
      ],
    });
    expect(merged.visualMap![0]).toMatchObject({
      target: { inRange: { color: look.colorAxis } },
      textStyle: { color: look.text },
    });
  });

  it("draws the candles in the appearance's colors", () => {
    const { merged } = draw({
      xAxis: { type: 'time' },
      yAxis: { type: 'value' },
      series: [{ type: 'candlestick', data: [[1000, 1, 3, 0.5, 4]] }],
    });
    expect(merged.series![0]).toMatchObject({
      itemStyle: {
        color: '#1F7A7F',
        borderColor: '#1F7A7F',
        color0: '#D9822B',
        borderColor0: '#D9822B',
      },
    });
  });
});
