// What the charts on ECharts read of a widget's Config setting, which holds Highcharts options in
// saved dagboards, the samples and what the AI writes: the y axes' titles, bounds, scale,
// label format, plot lines and panes, each series' type and style, the markers, the color axis's
// bounds and stops, and the data labels' format.

import { numberSeparators } from '@microquant/model/core/i18n/locale';

/** A y axis, as a Highcharts `yAxis` sets it. */
export interface YAxisConfig {
  title?: string;
  min?: number;
  max?: number;
  /** A logarithmic scale. */
  log: boolean;
  /** On the right of the plot. */
  opposite: boolean;
  /** Its labels' Highcharts format, such as `{value}%`. */
  format?: string;
  /** Lines across the plot at a value. */
  plotLines: {
    value: number;
    dashed: boolean;
    width: number;
    color?: string;
  }[];
  /** Where the axis's pane starts, and its height, as percentages of the plot, in panes. */
  top?: number;
  height?: number;
}

type Options = Record<string, unknown>;

const isOptions = (value: unknown): value is Options =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const numberOf = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

// A pane's top or height, which Highcharts gives as a percentage such as "64%"
const percentOf = (value: unknown): number | undefined => {
  const match =
    typeof value === 'string'
      ? /^\s*(\d+(?:\.\d+)?)\s*%\s*$/.exec(value)
      : null;
  return match ? Number(match[1]) : undefined;
};

/** The y axes a Config sets: none, one for an object, or one for each of an array's. */
export function yAxesOf(config: unknown): YAxisConfig[] {
  const yAxis = isOptions(config) ? config.yAxis : undefined;
  const axes = Array.isArray(yAxis)
    ? yAxis
    : yAxis === undefined
      ? []
      : [yAxis];
  return axes.map((axis) => {
    const options = isOptions(axis) ? axis : {};
    const title = isOptions(options.title) ? options.title.text : undefined;
    const labels = isOptions(options.labels) ? options.labels : {};
    return {
      title: typeof title === 'string' && title !== '' ? title : undefined,
      min: numberOf(options.min),
      max: numberOf(options.max),
      log: options.type === 'logarithmic',
      opposite: options.opposite === true,
      format: typeof labels.format === 'string' ? labels.format : undefined,
      plotLines: (Array.isArray(options.plotLines)
        ? options.plotLines
        : []
      ).flatMap((line) => {
        const value = isOptions(line) ? numberOf(line.value) : undefined;
        if (value === undefined || !isOptions(line)) return [];
        return [
          {
            value,
            dashed:
              typeof line.dashStyle === 'string' &&
              /dash|dot/i.test(line.dashStyle),
            width: numberOf(line.width) ?? 1,
            color: typeof line.color === 'string' ? line.color : undefined,
          },
        ];
      }),
      top: percentOf(options.top),
      height: percentOf(options.height),
    };
  });
}

/** Whether a Config's y axes stack in panes, each with a height, as the MACD sample's do. */
export function stackedPanes(axes: readonly YAxisConfig[]): boolean {
  return axes.length > 1 && axes.every((axis) => axis.height !== undefined);
}

/** A series' look, as a Highcharts `series` entry sets it. */
export interface SeriesConfig {
  /** Highcharts' type: `line`, `spline`, `area`, `areaspline`, `column`, `bar` or `scatter`. */
  type?: string;
  color?: string;
  /** A dashed or dotted line. */
  dash?: 'dashed' | 'dotted';
  /** In pixels: 0 draws no line. */
  lineWidth?: number;
  marker: { enabled?: boolean; radius?: number; symbol?: string };
}

// A marker as Highcharts sets it
const markerOf = (value: unknown): SeriesConfig['marker'] => {
  const marker = isOptions(value) ? value : {};
  return {
    enabled: typeof marker.enabled === 'boolean' ? marker.enabled : undefined,
    radius: numberOf(marker.radius),
    symbol: typeof marker.symbol === 'string' ? marker.symbol : undefined,
  };
};

/** Each series' look that a Config sets, by its place among the series. */
export function seriesOf(config: unknown): SeriesConfig[] {
  const series = isOptions(config) ? config.series : undefined;
  return (Array.isArray(series) ? series : []).map((entry) => {
    const options = isOptions(entry) ? entry : {};
    const dashStyle =
      typeof options.dashStyle === 'string' ? options.dashStyle : '';
    return {
      type: typeof options.type === 'string' ? options.type : undefined,
      color: typeof options.color === 'string' ? options.color : undefined,
      dash: /dash/i.test(dashStyle)
        ? 'dashed'
        : /dot/i.test(dashStyle)
          ? 'dotted'
          : undefined,
      lineWidth: numberOf(options.lineWidth),
      marker: markerOf(options.marker),
    };
  });
}

/** Whether a Config shows the lines' markers, as `plotOptions.line` or `.series` sets them. */
export function markersOf(config: unknown): boolean | undefined {
  const plotOptions =
    isOptions(config) && isOptions(config.plotOptions)
      ? config.plotOptions
      : {};
  for (const type of ['line', 'series']) {
    const options = isOptions(plotOptions[type]) ? plotOptions[type] : {};
    const { enabled } = markerOf(options.marker);
    if (enabled !== undefined) return enabled;
  }
  return undefined;
}

/**
 * How a Config stacks the series of a Highcharts type, such as `column`: as `plotOptions` sets it
 * for that type, else for every series. `normal` stacks their values, and `percent` each one's
 * share of its stack.
 */
export function stackingOf(
  config: unknown,
  type: string
): 'normal' | 'percent' | undefined {
  const plotOptions =
    isOptions(config) && isOptions(config.plotOptions)
      ? config.plotOptions
      : {};
  for (const key of [type, 'series']) {
    const options = isOptions(plotOptions[key]) ? plotOptions[key] : {};
    // A type's own setting wins, even one that stacks nothing, such as null
    if (options.stacking !== undefined)
      return options.stacking === 'normal' || options.stacking === 'percent'
        ? options.stacking
        : undefined;
  }
  return undefined;
}

/** Whether a Config shows the legend, as `legend.enabled` sets it, or nothing if it doesn't say. */
export function legendEnabledOf(config: unknown): boolean | undefined {
  const legend =
    isOptions(config) && isOptions(config.legend) ? config.legend : {};
  return typeof legend.enabled === 'boolean' ? legend.enabled : undefined;
}

/**
 * A y axis's title as a Highcharts chart, unlike a stock chart, gives it: the text the Config sets
 * for its axis at `index`, or for its one axis, and the chart's own title where it sets none,
 * `Values` by default. An empty or null text leaves the axis untitled.
 */
export function axisTitleOf(
  config: unknown,
  index = 0,
  untitled = 'Values'
): string | undefined {
  const yAxis = isOptions(config) ? config.yAxis : undefined;
  const axis = Array.isArray(yAxis) ? yAxis[index] : yAxis;
  const title = isOptions(axis) ? axis.title : undefined;
  const text = isOptions(title) ? title.text : undefined;
  if (text === undefined) return untitled;
  return typeof text === 'string' && text !== '' ? text : undefined;
}

/**
 * Highcharts' color stops, such as a color axis's or a gauge's: each color at its place from 0,
 * the low end, to 1, in order. None when there are fewer than two.
 */
export function stopsOf(value: unknown): [number, string][] | undefined {
  const stops = (Array.isArray(value) ? value : [])
    .filter(
      (stop): stop is [number, string] =>
        Array.isArray(stop) &&
        numberOf(stop[0]) !== undefined &&
        typeof stop[1] === 'string'
    )
    .map(([at, color]): [number, string] => [at, color])
    .sort((a, b) => a[0] - b[0]);
  return stops.length > 1 ? stops : undefined;
}

/**
 * The bounds a Config gives the color axis, which colors a heatmap by value, and its stops, from
 * its `stops` or its two ends.
 */
export function colorAxisOf(config: unknown): {
  min?: number;
  max?: number;
  stops?: [number, string][];
} {
  const colorAxis =
    isOptions(config) && isOptions(config.colorAxis) ? config.colorAxis : {};
  const { minColor, maxColor } = colorAxis;
  const stops =
    stopsOf(colorAxis.stops) ??
    (typeof minColor === 'string' && typeof maxColor === 'string'
      ? stopsOf([
          [0, minColor],
          [1, maxColor],
        ])
      : undefined);
  return {
    min: numberOf(colorAxis.min),
    max: numberOf(colorAxis.max),
    ...(stops && { stops }),
  };
}

// A size in pixels, which Highcharts gives as a number or as a string such as "12px"
const pixelsOf = (value: unknown): number | undefined => {
  const match =
    typeof value === 'string' ? /^\s*(\d*\.?\d+)\s*px\s*$/.exec(value) : null;
  return match ? Number(match[1]) : numberOf(value);
};

/**
 * Whether a Config shows the series' data labels, their format, and the color, size, weight and
 * outline it gives them: the first series' own, else `plotOptions.series`'. Highcharts'
 * `contrast` is no color of the Config's own.
 */
export function dataLabelsOf(config: unknown): {
  enabled: boolean;
  format?: string;
  color?: string;
  /** In pixels. */
  fontSize?: number;
  fontWeight?: string | number;
  /** Highcharts' `textOutline`, such as "1px contrast" or "none". */
  textOutline?: string;
} {
  const plotOptions =
    isOptions(config) && isOptions(config.plotOptions)
      ? config.plotOptions
      : {};
  const series = isOptions(plotOptions.series) ? plotOptions.series : {};
  const shared = isOptions(series.dataLabels) ? series.dataLabels : {};
  const first =
    isOptions(config) && Array.isArray(config.series)
      ? config.series[0]
      : undefined;
  const own =
    isOptions(first) && isOptions(first.dataLabels) ? first.dataLabels : {};
  const labels = { ...shared, ...own };
  const style = {
    ...(isOptions(shared.style) ? shared.style : {}),
    ...(isOptions(own.style) ? own.style : {}),
  };
  const { fontWeight, textOutline } = style;
  return {
    enabled: labels.enabled === true,
    format: typeof labels.format === 'string' ? labels.format : undefined,
    // As Highcharts reads them: the labels' color over their style's
    color: [labels.color, style.color].find(
      (color): color is string =>
        typeof color === 'string' && color !== 'contrast'
    ),
    fontSize: pixelsOf(style.fontSize),
    fontWeight:
      typeof fontWeight === 'string' || typeof fontWeight === 'number'
        ? fontWeight
        : undefined,
    textOutline: typeof textOutline === 'string' ? textOutline : undefined,
  };
}

/** How `formatValue` writes the number, where it isn't as JavaScript does. */
interface ValueFormatOptions {
  /**
   * In groups, with the chosen formats' separators, or English's until a user picks formats
   * or another language.
   */
  localized?: boolean;
  /** At most this many decimals where the format gives none, such as `{y}`. */
  maxDecimals?: number;
}

/**
 * `value`, or 0 where it rounds to zero at `decimals` decimals, so that a small negative number
 * reads 0.00, as a table's format writes it, rather than -0.00, as Intl and toFixed do.
 */
function unsignedZero(value: number, decimals: number): number {
  const rounded = Number(value.toFixed(Math.min(decimals, 100)));
  return Number.isFinite(value) && rounded === 0 ? 0 : value;
}

// English's number formats, by their decimals, kept: toLocaleString builds a format for each
// number, and a chart writes a number for each label and value
const englishFormats = new Map<string, Intl.NumberFormat>();

/** English's format with `decimals` decimals, or as many as a number has, up to `maxDecimals`. */
function englishFormat(
  decimals: number | undefined,
  maxDecimals: number
): Intl.NumberFormat {
  const key = `${decimals}/${maxDecimals}`;
  let format = englishFormats.get(key);
  if (format === undefined) {
    format = new Intl.NumberFormat(
      'en-US',
      decimals === undefined
        ? { maximumFractionDigits: maxDecimals }
        : { minimumFractionDigits: decimals, maximumFractionDigits: decimals }
    );
    englishFormats.set(key, format);
  }
  return format;
}

/**
 * `value` with `decimals` decimals, or as many as it has, up to `maxDecimals`, in groups with the
 * chosen formats' separators. A number that rounds to zero is 0, without a sign.
 */
export function localizedNumber(
  value: number,
  decimals?: number,
  maxDecimals = 20
): string {
  const english = englishFormat(decimals, maxDecimals).format(
    unsignedZero(value, decimals ?? maxDecimals)
  );
  const separators = numberSeparators();
  return separators === undefined
    ? english
    : english.replace(/[,.]/g, (it) =>
        it == ',' ? separators.group : separators.decimal
      );
}

/**
 * A value in a Highcharts format string, such as `{point.value:.2f}`: each `{value}`, `{y}`,
 * `{point.value}` or `{point.y}`, with a number of decimals after `:.` and `f`, and each
 * `{(multiply point.value 100)}` or `{(divide point.value 100)}`, Highcharts' helpers. Other text
 * stays. The number is as JavaScript writes it, unless `options` says otherwise, and one that
 * rounds to zero is 0, without a sign.
 */
export function formatValue(
  format: string | undefined,
  value: number,
  { localized = false, maxDecimals }: ValueFormatOptions = {}
): string {
  const write = (shown: number, decimals?: number) =>
    localized
      ? localizedNumber(shown, decimals, maxDecimals)
      : decimals !== undefined
        ? unsignedZero(shown, decimals).toFixed(decimals)
        : maxDecimals !== undefined
          ? `${parseFloat(unsignedZero(shown, maxDecimals).toFixed(maxDecimals))}`
          : `${shown}`;
  if (format === undefined) return write(value);
  return format.replace(
    /\{(?:\((multiply|divide)\s+(?:point\.)?(?:value|y)\s+(-?\d+(?:\.\d+)?)\)|(?:point\.)?(?:value|y))(?::\.(\d+)f)?\}/g,
    (_, helper?: string, operand?: string, decimals?: string) => {
      const shown =
        helper === 'multiply'
          ? value * Number(operand)
          : helper === 'divide'
            ? value / Number(operand)
            : value;
      return write(shown, decimals === undefined ? undefined : Number(decimals));
    }
  );
}
