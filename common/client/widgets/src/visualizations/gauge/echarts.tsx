// The Gauge on Apache ECharts, in the appearance's theme. It takes the same slots
// and settings as the Highcharts widget (in @microquant/widgets-highcharts), and draws its two
// variants as the Highcharts widget does: the Dial, a half ring that fills in the color of the
// Config's stops at the value, or the series' color, from 0 to 200 unless the Config's y axis
// bounds it; and the Bar, which fills from 0 to 100 unless the Config bounds it. Each shows the
// value in the Value Format, with the Subtitle under it. They're drawn to the chart's size, as a
// custom series, so the ring keeps its proportions as the card resizes.
import { useMemo } from 'react';
import { CustomChart } from 'echarts/charts';
import { AriaComponent } from 'echarts/components';
import { color as colors, use, type EChartsCoreOption } from 'echarts/core';
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers';

import { t } from '@microquant/model/core/i18n/locale';
import { useLocaleChoice } from '@microquant/ui-kit/core/i18n/useT.ts';

import { useChartLook, type ChartLook } from '../../shared/chart-theme.ts';
import EChart from '../../shared/custom/EChart.tsx';
import {
  formatValue,
  localizedNumber,
  stopsOf,
} from '../../shared/utils/highcharts-config.ts';
import type { GaugeVizWidgetProps } from './config.ts';

use([CustomChart, AriaComponent, CanvasRenderer, SVGRenderer]);

type Variant = 'solidgauge' | 'bar';

/** The track the value fills, as Highcharts' pane background and the Bar's background series. */
const TRACK = '#dedede';

/**
 * The track on the chart's background: Highcharts' light grey on a white card, and the chart's
 * line color on another, such as the dark scheme's card, where the light grey would be a glaring
 * block behind the value.
 */
export function trackOf(look: ChartLook): string {
  const [r, g, b] = colors.parse(look.background) ?? [];
  return r == 255 && g == 255 && b == 255 ? TRACK : look.lines;
}

/** What the gauge shows: its value, and its bounds, stops, text and variant. */
interface GaugeData {
  /** The value as it is, which the fill shows; the Value Format decides its decimals. */
  value?: number;
  min: number;
  max: number;
  /** The bounds as the chosen formats write them. */
  minText: string;
  maxText: string;
  /** The Dial's colors, at their places from the low end, 0, to the high end, 1. */
  stops?: [number, string][];
  /**
   * The value as the Value Format writes it, in groups with the chosen formats' separators, and
   * a bare `{y}` to at most 2 decimals.
   */
  text: string;
  subtitle: string;
  variant: Variant;
}

type Options = Record<string, unknown>;

const isOptions = (value: unknown): value is Options =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const numberOf = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/**
 * What the gauge shows of a value, its settings and its Config's y axis: its bounds, else the
 * variant's, and the Dial's stops. A missing value shows an empty gauge without a label.
 */
export function gaugeData(
  input: number | null | undefined,
  config: unknown,
  valueFormat: string | null | undefined,
  subtitle: string | null | undefined,
  variant: Variant
): GaugeData {
  const yAxis =
    isOptions(config) && isOptions(config.yAxis) ? config.yAxis : {};
  const value =
    typeof input == 'number' && Number.isFinite(input) ? input : undefined;
  const min = numberOf(yAxis.min) ?? 0;
  const max = numberOf(yAxis.max) ?? (variant == 'bar' ? 100 : 200);
  return {
    value,
    min,
    max,
    minText: localizedNumber(min),
    maxText: localizedNumber(max),
    stops: stopsOf(yAxis.stops),
    text:
      value === undefined
        ? ''
        : formatValue(valueFormat || '{y}', value, {
            localized: true,
            maxDecimals: 2,
          }),
    subtitle: value === undefined ? '' : (subtitle ?? ''),
    variant,
  };
}

/** The color at `at`, from 0 to 1, between the stops, as Highcharts' solid gauge blends them. */
export function stopColor(
  stops: readonly [number, string][],
  at: number
): string {
  const next = stops.findIndex(([place]) => place >= at);
  if (next == 0) return stops[0]![1];
  if (next == -1) return stops[stops.length - 1]![1];
  const [from, low] = stops[next - 1]!;
  const [to, high] = stops[next]!;
  return colors.lerp((at - from) / (to - from), [low, high]) as string;
}

// A share of the range, within it
const shareOf = ({ value, min, max }: GaugeData): number =>
  value === undefined || max <= min
    ? 0
    : Math.min(Math.max((value - min) / (max - min), 0), 1);

interface Size {
  width: number;
  height: number;
}

type Element = Record<string, unknown>;

/** The plot in a chart of `size`, within Highcharts' default spacing around it. */
const plotOf = ({ width, height }: Size) => ({
  x: 10,
  y: 10,
  width: Math.max(width - 20, 0),
  height: Math.max(height - 25, 0),
});

/** Where the Dial's lines of text are centered below the ring's center, and their sizes. */
const BOUNDS_AT = 10;
const VALUE_AT = 26;
const VALUE_SIZE = 25;
const SUBTITLE_AT = 46;
const SUBTITLE_SIZE = 12;

/** The space left under the Dial's text, within the chart's bottom spacing. */
const DIAL_BOTTOM = 5;

/**
 * The Dial in a chart of `size`: the half ring, its center 85% of the way down the plot and its
 * radius 70% of the plot's smaller side, as Highcharts' pane places it, within the plot; the
 * value's part of it; the bounds under its ends; and the value and the subtitle under its middle.
 * In a short chart, the center rises so that the text under it stays in the chart, and the
 * radius shrinks to the room left above it.
 */
export function dialElements(
  data: GaugeData,
  size: Size,
  look: ChartLook
): Element[] {
  const plot = plotOf(size);
  const cx = plot.x + plot.width / 2;
  // How far the text reaches below the center
  const below = Math.max(
    BOUNDS_AT + look.fontSize / 2,
    data.text ? VALUE_AT + VALUE_SIZE / 2 : 0,
    data.subtitle ? SUBTITLE_AT + SUBTITLE_SIZE / 2 : 0
  );
  const cy = Math.min(
    plot.y + plot.height * 0.85,
    size.height - DIAL_BOTTOM - below
  );
  const r = Math.max(
    Math.min(
      Math.min(plot.width, plot.height) * 0.7,
      plot.width / 2,
      cy - plot.y
    ),
    0
  );
  const r0 = r * 0.6;
  const share = shareOf(data);
  const fill = data.stops ? stopColor(data.stops, share) : look.colors[0]!;
  const text = (style: Element, x: number, y: number): Element => ({
    type: 'text',
    silent: true,
    style: {
      fontFamily: look.fontFamily,
      fill: look.text,
      align: 'center',
      verticalAlign: 'middle',
      x,
      y,
      ...style,
    },
  });
  // The bounds 25 pixels in from the ring's outer edge, as Highcharts' gauge labels are, or
  // under the middle of a ring too narrow for that
  const bound = Math.max(r - 25, (r + r0) / 2);
  return [
    {
      type: 'sector',
      silent: true,
      shape: { cx, cy, r, r0, startAngle: Math.PI, endAngle: 2 * Math.PI },
      style: { fill: trackOf(look) },
    },
    ...(share > 0
      ? [
          {
            type: 'sector',
            shape: {
              cx,
              cy,
              r,
              r0,
              startAngle: Math.PI,
              endAngle: Math.PI * (1 + share),
            },
            style: { fill },
            enterFrom: { shape: { endAngle: Math.PI } },
            transition: ['shape'],
          },
        ]
      : []),
    text(
      { text: data.minText, fontSize: look.fontSize },
      cx - bound,
      cy + BOUNDS_AT
    ),
    text(
      { text: data.maxText, fontSize: look.fontSize },
      cx + bound,
      cy + BOUNDS_AT
    ),
    text(
      { text: data.text, fontSize: VALUE_SIZE, fontWeight: 'bold' },
      cx,
      cy + VALUE_AT
    ),
    text(
      { text: data.subtitle, fontSize: SUBTITLE_SIZE, opacity: 0.4 },
      cx,
      cy + SUBTITLE_AT
    ),
  ];
}

/**
 * The Bar in a chart of `size`: the track across the plot, almost half its height, as Highcharts
 * draws a bar alone, the value's part of it in the series' color, and the value and the subtitle
 * inside its start, as the Highcharts widget places Highcharts' data label, so that they stay in
 * the chart whatever the value.
 */
export function barElements(
  data: GaugeData,
  size: Size,
  look: ChartLook
): Element[] {
  const plot = plotOf(size);
  const { x } = plot;
  const length = plot.width;
  const thickness = plot.height * 0.48;
  const middle = plot.y + plot.height / 2;
  const y = middle - thickness / 2;
  const end = x + length * shareOf(data);
  const text = (style: Element, top: number): Element => ({
    type: 'text',
    silent: true,
    style: {
      fontFamily: look.fontFamily,
      fill: look.text,
      align: 'left',
      verticalAlign: 'middle',
      x: x + 5,
      y: top,
      // Outlined, as Highcharts' data labels are, to read over the bar
      stroke: look.background,
      lineWidth: 2,
      ...style,
    },
  });
  return [
    {
      type: 'rect',
      silent: true,
      shape: { x, y, width: length, height: thickness },
      style: { fill: trackOf(look) },
    },
    ...(end > x
      ? [
          {
            type: 'rect',
            shape: { x, y, width: end - x, height: thickness },
            style: { fill: look.colors[0] },
            enterFrom: { shape: { width: 0 } },
            transition: ['shape'],
          },
        ]
      : []),
    text(
      { text: data.text, fontSize: 25, fontWeight: 'bold' },
      data.subtitle ? middle - 8 : middle
    ),
    text({ text: data.subtitle, fontSize: 12, opacity: 0.4 }, middle + 16),
  ];
}

/**
 * What a screen reader says of the gauge: that it is one, its value and subtitle as it shows them,
 * and the bounds of its scale, which the drawing shows the value's place between.
 */
export function gaugeDescription(data: GaugeData): string {
  if (data.value === undefined) return t('Gauge with no value.');
  return t('Gauge: {value}, on a scale from {min} to {max}.', {
    value: data.subtitle ? `${data.text} ${data.subtitle}` : data.text,
    min: data.minText,
    max: data.maxText,
  });
}

/** The chart's option: a custom series that draws the variant to the chart's size. */
function gaugeOption(data: GaugeData, look: ChartLook): EChartsCoreOption {
  return {
    aria: {
      enabled: true,
      label: { description: gaugeDescription(data) },
    },
    series: [
      {
        type: 'custom',
        coordinateSystem: 'none',
        silent: true,
        data: [data.value ?? null],
        renderItem: (
          _: unknown,
          api: { getWidth: () => number; getHeight: () => number }
        ) => {
          const size = { width: api.getWidth(), height: api.getHeight() };
          return {
            type: 'group',
            children:
              data.variant == 'bar'
                ? barElements(data, size, look)
                : dialElements(data, size, look),
          };
        },
      },
    ],
  };
}

export default function GaugeWidget({
  inputs: { '': value },
  settings: {
    Config: configStr,
    'Value Format': valueFormat,
    Subtitle: subtitle,
    'Gauge Variant': gaugeVariant,
  },
}: GaugeVizWidgetProps) {
  const look = useChartLook();
  // Its numbers are in the chosen formats
  const { language, formats } = useLocaleChoice();
  const config = useMemo(() => {
    try {
      return JSON.parse(configStr!);
    } catch {
      console.error(`Invalid JSON for: Config`);
      return {};
    }
  }, [configStr]);
  const data = useMemo(
    () =>
      gaugeData(
        value,
        config,
        valueFormat,
        subtitle,
        gaugeVariant == 'bar' ? 'bar' : 'solidgauge'
      ),
    // The formats are read in gaugeData
    [value, config, valueFormat, subtitle, gaugeVariant, language, formats]
  );
  const option = useMemo(() => gaugeOption(data, look), [data, look]);

  return <EChart option={option} look={look} />;
}
