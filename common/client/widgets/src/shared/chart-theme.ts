import { createContext, useContext, useMemo } from 'react';
import {
  useComputedColorScheme,
  useMantineTheme,
  type MantineTheme,
} from '@mantine/core';
import { useReducedMotion } from '@mantine/hooks';
import chroma from 'chroma-js';

import { useInReport } from './report-layout.ts';
import { formatTooltipValue } from './utils/chart-utils.ts';

/**
 * The appearance's options for the charts, which it keeps as Highcharts options: their colors, the
 * color axis and the candles among them. The type is the package's own, so that the shared widgets
 * never import Highcharts, which only @microquant/widgets-highcharts does.
 */
export type ChartOptions = { [option: string]: unknown };

/**
 * The charts' theme, as Highcharts options from the app's appearance: with the color axis, for the charts that color
 * by value, and without it, for the others. ui-core fills it from the appearance's dashboard-theme section.
 */
export interface ChartTheme {
  withColorAxis: ChartOptions;
  withoutColorAxis: ChartOptions;
}

const ChartThemeContext = createContext<ChartTheme>({
  withColorAxis: {},
  withoutColorAxis: {},
});

/** Gives the widgets below it the app's chart theme. */
export const ChartThemeProvider = ChartThemeContext.Provider;

/** The app's chart theme, or an empty one outside a ChartThemeProvider. */
export function useChartTheme(): ChartTheme {
  return useContext(ChartThemeContext);
}

// Highcharts' own palette and color axis, which the charts take where the appearance sets none, so
// that the charts on ECharts and Lightweight Charts color their series as Highcharts' do
const DEFAULT_COLORS = [
  '#2caffe',
  '#544fc5',
  '#00e272',
  '#fe6a35',
  '#6b8abc',
  '#d568fb',
  '#2ee0ca',
  '#fa4b42',
  '#feb56a',
  '#91e8e1',
];
const DEFAULT_COLOR_AXIS = ['#e6e9ff', '#0022ff'];

/** The class of ECharts' tooltips, which a print hides. */
export const CHART_TOOLTIP_CLASS = 'echarts-tooltip';

/** The colors of a chart's frame in a color scheme: what it draws on, and its text and lines. */
export interface SchemeColors {
  /** The chart's background: the card's. */
  background: string;
  text: string;
  /** The axes' and the grid's lines. */
  lines: string;
  /** The tooltip's background and border. */
  tooltip: { background: string; border: string };
}

/** The colors of a chart's frame from Mantine's theme, in `colorScheme`, as the Highcharts theme has them. */
export function schemeColorsOf(
  mantine: MantineTheme,
  colorScheme: 'light' | 'dark'
): SchemeColors {
  const dark = colorScheme == 'dark';
  const lines = dark ? mantine.colors.dark[4] : mantine.colors.gray[3];
  return {
    background: dark ? mantine.colors.dark[6] : mantine.white,
    text: dark ? mantine.white : mantine.colors.dark[6],
    lines,
    tooltip: {
      background: dark ? mantine.colors.dark[7] : mantine.white,
      border: lines,
    },
  };
}

/**
 * The charts' look, for the charts on ECharts and Lightweight Charts: the appearance's
 * palette, color axis and candles, with the colors and fonts of the color scheme shown, and how a
 * report draws them.
 */
export interface ChartLook extends SchemeColors {
  /** The series' palette. */
  colors: string[];
  /**
   * The color axis's colors, from low to high, for the charts that color by value, with a white one
   * as the background's grey (`neutralOn`).
   */
  colorAxis: string[];
  /** The candles' colors. */
  candles: { up: string; upLine: string; down: string; downLine: string };
  fontFamily: string;
  /** In pixels. */
  fontSize: number;
  /**
   * Whether the chart animates: not in a report, so a print never catches one midway, nor while the
   * system asks to reduce motion.
   */
  animation: boolean;
  /** SVG in a report and while a dagboard prints, which prints as vectors, and a canvas on screen. */
  renderer: 'canvas' | 'svg';
}

const stringsOf = (value: unknown): string[] | undefined =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((v) => typeof v === 'string')
    ? (value as string[])
    : undefined;

const stringOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

const isWhite = (color: string) =>
  chroma.valid(color) && chroma(color).hex() == '#ffffff';

/**
 * A color axis's colors on a chart's background: white, the neutral middle or end of a color axis
 * on a white card, is a grey as dark as the background on another, as the dark scheme's card, so
 * that a value there blends with the card in either scheme rather than showing as a white block.
 * The grey has no hue, so that a scale through it in HSL keeps its ends' hues.
 */
export function neutralOn(colors: string[], background: string): string[] {
  if (isWhite(background)) return colors;
  const neutral = chroma(background).set('hsl.s', 0).hex();
  return colors.map((color) => (isWhite(color) ? neutral : color));
}

/** The appearance's chart colors, or none where it sets none. */
export function paletteOf(options: ChartOptions): string[] | undefined {
  return stringsOf(options.colors);
}

/**
 * A CSS font size in pixels: Mantine's `calc(1rem * var(--mantine-scale))`, a size in rem or px,
 * or a number.
 */
export function fontPixels(size: unknown, scale: number): number {
  if (typeof size === 'number') return size;
  const text = typeof size === 'string' ? size : '';
  const rem = /(\d*\.?\d+)\s*rem/.exec(text);
  if (rem) return Number(rem[1]) * 16 * scale;
  const px = /(\d*\.?\d+)\s*px/.exec(text);
  return px ? Number(px[1]) : 16;
}

/**
 * The charts' look from the appearance's chart theme, with its color axis, and Mantine's theme in
 * `colorScheme`, drawn for print where `inReport`, and still where `reducedMotion`.
 */
export function chartLookOf(
  options: ChartOptions,
  mantine: MantineTheme,
  colorScheme: 'light' | 'dark',
  inReport: boolean,
  reducedMotion = false
): ChartLook {
  const colorAxis = (options.colorAxis ?? {}) as Record<string, unknown>;
  const stops = Array.isArray(colorAxis.stops)
    ? stringsOf(
        colorAxis.stops.map((stop: unknown) =>
          Array.isArray(stop) ? stop[1] : undefined
        )
      )
    : undefined;
  const ends = [stringOf(colorAxis.minColor), stringOf(colorAxis.maxColor)];
  const plotOptions = (options.plotOptions ?? {}) as Record<string, unknown>;
  const candlestick = (plotOptions.candlestick ?? {}) as Record<
    string,
    unknown
  >;
  const scheme = schemeColorsOf(mantine, colorScheme);
  return {
    ...scheme,
    colors: paletteOf(options) ?? DEFAULT_COLORS,
    colorAxis: neutralOn(
      stops ?? (ends[0] && ends[1] ? [ends[0], ends[1]] : DEFAULT_COLOR_AXIS),
      scheme.background
    ),
    candles: {
      up: stringOf(candlestick.upColor) ?? 'green',
      upLine: stringOf(candlestick.upLineColor) ?? 'green',
      down: stringOf(candlestick.color) ?? 'red',
      downLine: stringOf(candlestick.lineColor) ?? 'red',
    },
    fontFamily: mantine.fontFamily ?? 'sans-serif',
    fontSize: fontPixels(mantine.fontSizes.md, mantine.scale),
    animation: !inReport && !reducedMotion,
    renderer: inReport ? 'svg' : 'canvas',
  };
}

/**
 * The charts' look from the app's appearance, in the color scheme shown, without animation while the
 * system asks to reduce motion.
 */
export function useChartLook(): ChartLook {
  const mantine = useMantineTheme();
  const colorScheme = useComputedColorScheme(undefined, {
    getInitialValueInEffect: false,
  });
  // Read as it renders, so that a chart's first draw, which is the one that grows in, is still too
  const reducedMotion = useReducedMotion(false, {
    getInitialValueInEffect: false,
  });
  const { withColorAxis } = useChartTheme();
  const inReport = useInReport();
  return useMemo(
    () =>
      chartLookOf(withColorAxis, mantine, colorScheme, inReport, reducedMotion),
    [withColorAxis, mantine, colorScheme, inReport, reducedMotion]
  );
}

/**
 * ECharts' theme from the look: the palette, the color axis and the candles; the
 * background, text and fonts; the axes' and the grid's lines; the legend, the tooltip and the
 * toolbox. The charts take it when they start, and a chart's own option overrides it.
 */
export function echartsTheme(look: ChartLook): Record<string, unknown> {
  const text = {
    color: look.text,
    fontFamily: look.fontFamily,
    fontSize: look.fontSize,
  };
  const line = { lineStyle: { color: look.lines } };
  // As Highcharts draws them: x axes with a line and ticks, and y axes with grid lines only
  const axis = (grid: boolean) => ({
    axisLine: line,
    axisTick: line,
    axisLabel: text,
    nameTextStyle: text,
    splitLine: { show: grid, ...line },
  });
  return {
    color: look.colors,
    gradientColor: look.colorAxis,
    backgroundColor: look.background,
    textStyle: text,
    animation: look.animation,
    legend: {
      textStyle: text,
      inactiveColor: look.lines,
      pageTextStyle: { color: look.text },
      pageIconColor: look.text,
      pageIconInactiveColor: look.lines,
    },
    tooltip: {
      className: CHART_TOOLTIP_CLASS,
      backgroundColor: look.tooltip.background,
      borderColor: look.tooltip.border,
      textStyle: text,
      // Numbers as a person writes them, without a sum's float noise
      valueFormatter: formatTooltipValue,
    },
    categoryAxis: axis(false),
    timeAxis: axis(false),
    valueAxis: axis(true),
    logAxis: axis(true),
    visualMap: { textStyle: text },
    toolbox: { iconStyle: { borderColor: look.text } },
    candlestick: {
      itemStyle: {
        color: look.candles.up,
        borderColor: look.candles.upLine,
        color0: look.candles.down,
        borderColor0: look.candles.downLine,
      },
    },
  };
}
