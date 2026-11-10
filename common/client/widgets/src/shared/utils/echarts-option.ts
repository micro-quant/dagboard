// The parts of the ECharts widgets' options that they share: the legend and tooltip, a drag that
// selects a range of time, and a y axis's Highcharts settings. Their colors and fonts are the
// theme's (chart-theme.ts).
import { localeChoice, localeTimeZone } from '@microquant/model/core/i18n/locale';
import { zoneTime } from '@microquant/model/core/utils/date-utils';
import { time } from 'echarts/core';

import type { ChartLook } from '../chart-theme.ts';
import { abbreviateNumber } from './chart-utils.ts';
import { echartsLocale } from './echarts-locale.ts';
import { formatValue, type YAxisConfig } from './highcharts-config.ts';

type Option = Record<string, unknown>;

/** What every chart has: its legend below the plot, and its description for screen readers. */
export function baseOption(): Option {
  return {
    legend: { bottom: 0 },
    aria: { enabled: true },
  };
}

// A time axis's labels, in the chosen time zone (inTimeZone), by the unit a tick starts: the
// first of each pair for a tick among the axis's finest, the second, in ECharts' bold, for one
// among finer ticks.
// They're ECharts' own, except that a day names its month, "3 Jun" as Highcharts says, where
// ECharts says "3", and so does a month's first day among days or hours, "1 Jun" where
// ECharts says "Jun". ECharts drops its bold once any of its labels is set, so each sets it again.
const TIME_LABELS = {
  year: ['{yyyy}', '{primary|{yyyy}}'],
  month: ['{MMM}', '{primary|{d} {MMM}}'],
  day: ['{d} {MMM}', '{primary|{d} {MMM}}'],
  hour: ['{HH}:{mm}', '{primary|{HH}:{mm}}'],
  minute: ['{HH}:{mm}', '{primary|{HH}:{mm}}'],
  second: ['{HH}:{mm}:{ss}', '{primary|{HH}:{mm}:{ss}}'],
  millisecond: ['{HH}:{mm}:{ss} {SSS}', '{primary|{HH}:{mm}:{ss} {SSS}}'],
};

/**
 * A time axis, as Highcharts' `type: 'datetime'` draws one: its labels, and no grid lines. On a
 * chart of several panes, `gridIndex` places it, and only the bottom pane's shows its labels.
 */
export function timeAxis(gridIndex = 0, labels = true): Option {
  return {
    type: 'time',
    gridIndex,
    axisLabel: {
      show: labels,
      hideOverlap: true,
      formatter: TIME_LABELS,
    },
  };
}

/**
 * A value axis, with what a Highcharts `yAxis` sets of it: its title, bounds, scale, side and its
 * labels' format. Like Highcharts', it fits the data rather than starting at zero, and abbreviates
 * thousands in the chosen formats unless the format says otherwise.
 */
export function valueAxis(axis?: YAxisConfig, gridIndex = 0): Option {
  return {
    type: axis?.log ? 'log' : 'value',
    gridIndex,
    scale: true,
    name: axis?.title,
    nameLocation: 'middle',
    nameGap: 48,
    min: axis?.min,
    max: axis?.max,
    position: axis?.opposite ? 'right' : 'left',
    axisLabel: {
      formatter: (value: number) =>
        axis?.format === undefined
          ? abbreviateNumber(value)
          : formatValue(axis.format, value, { localized: true }),
    },
  };
}

// The room on each side of a chart that a name in the middle of an axis leaves, as it centres on
// the plot, not on the chart: an x axis's name, a y axis's labels and title, nameGap's 48 pixels
// from the axis, push the plot in from the chart's left, and a y axis's name, the x axis's labels
// and title push it up from the chart's bottom further than the grid's top pushes it down
const AXIS_ROOM = { xAxis: 48, yAxis: 32 };

/** The width in pixels of `text` in an axis name's style, as the chart draws it. */
export type MeasureName = (text: string, style: Option | undefined) => number;

/**
 * `text` in lines of at most `width` pixels, broken at its spaces, as `measure` measures them. A
 * word longer than the width has a line of its own.
 */
export function wrapText(
  text: string,
  width: number,
  measure: (text: string) => number
): string {
  const lines: string[] = [];
  for (const word of text.split(' ')) {
    const last = lines.at(-1);
    if (last !== undefined && measure(`${last} ${word}`) <= width)
      lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines.join('\n');
}

/**
 * Each axis of `option` whose name sits in the middle of it, with its name wrapped to the chart's
 * room along that axis: an x axis's to the chart's width, a y axis's to its height, less the room
 * the other axis takes on either side. As Highcharts wraps an axis's title, a long one takes a
 * second line. ECharts' own layout would rather shrink the plot until the name fits beside it, on
 * both sides at once, which a name wider than the chart never does: on a phone, the plot became a
 * sliver and the name was cut off at both ends all the same. ECharts truncates an axis's name to
 * a width, but never wraps it, so the lines break here. Undefined when no axis has such a name.
 */
export function fitAxisNames(
  option: Option,
  width: number,
  height: number,
  measure: MeasureName
): { xAxis?: Option[]; yAxis?: Option[] } | undefined {
  const fitted: { xAxis?: Option[]; yAxis?: Option[] } = {};
  const centred = (axis: Option): axis is Option & { name: string } =>
    typeof axis.name == 'string' &&
    axis.name != '' &&
    (axis.nameLocation == 'middle' || axis.nameLocation == 'center');
  for (const [key, size] of [
    ['xAxis', width],
    ['yAxis', height],
  ] as const) {
    const axes = option[key];
    const list = (Array.isArray(axes) ? axes : axes ? [axes] : []) as Option[];
    if (!list.some(centred)) continue;
    const room = Math.max(size - 2 * AXIS_ROOM[key], AXIS_ROOM[key]);
    fitted[key] = list.map((axis) =>
      centred(axis)
        ? {
            ...axis,
            name: wrapText(axis.name, room, (text) =>
              measure(text, axis.nameTextStyle as Option | undefined)
            ),
          }
        : axis
    );
  }
  return fitted.xAxis || fitted.yAxis ? fitted : undefined;
}

/** A y axis's plot lines, as a series' mark lines, in the look's text color unless they have one. */
export function plotLines(
  look: ChartLook,
  axis?: YAxisConfig
): Option | undefined {
  if (!axis?.plotLines.length) return undefined;
  return {
    silent: true,
    symbol: 'none',
    label: { show: false },
    data: axis.plotLines.map((line) => ({
      yAxis: line.value,
      lineStyle: {
        type: line.dashed ? 'dashed' : 'solid',
        width: line.width,
        color: line.color ?? look.text,
      },
    })),
  };
}

/**
 * The toolbox's zoom, which EChart.tsx turns on so that a drag across the plot selects a range of
 * time and zooms to it, as Highcharts' `zoomType: 'x'` does. Its icons have no size, so there's
 * nothing to see or click: as in Highcharts, a drag always selects, and EChart's Reset zoom goes
 * back, where the icons would sit.
 */
export function zoomSelect(): Option {
  return {
    itemSize: 0,
    feature: {
      dataZoom: {
        yAxisIndex: 'none',
        brushStyle: { color: 'rgba(51, 92, 173, 0.25)' },
      },
    },
  };
}

// The chosen time zone. ECharts draws times in the browser's time zone, or in UTC
// with `useUTC`, and has no other. So where a time zone is chosen, a chart's times move by its
// offset (zoneTime) and draw in UTC: its axes, tooltips and a drag's range read in the chosen time
// zone, and EChart.tsx moves what the chart gives back, such as a drag's range, back with
// fromZoneTime. Where it's "Automatic", a chart draws in the browser's time zone, as it did before.
// A chart of days, whose times are all midnights in UTC, as a date column and a series of days
// arrive, draws them in UTC in any time zone, so that each stays its own day, as a table's dates
// and the Stock Chart's days do, where in the time zone west of UTC it would be the evening before.

/**
 * A time in milliseconds, in ECharts' `template`, such as '{d} {MMM}', in the chosen time zone, with
 * the chosen language's month names, as the charts' axes write them.
 */
export function formatTime(at: number, template: string): string {
  return time.format(zoneTime(at), template, localeTimeZone() !== undefined, echartsLocale(localeChoice().language));
}

type Axis = { type?: unknown; min?: unknown; max?: unknown; axisPointer?: { label?: Option } };
type Series = {
  data?: unknown;
  xAxisIndex?: number;
  yAxisIndex?: number;
  encode?: { x?: unknown; y?: unknown };
};

const axesOf = (axes: unknown): Axis[] => [axes ?? []].flat() as Axis[];

const timed = (axis: Axis | undefined) => axis?.type == 'time';

/** Whether the option's first x axis and its first y axis are time axes. */
export function hasTimeAxis(option: Option): {
  x: boolean;
  y: boolean;
} {
  return {
    x: timed(axesOf(option.xAxis)[0]),
    y: timed(axesOf(option.yAxis)[0]),
  };
}

// The dimension of a series' points that is a time: x's, or y's on a chart turned on its side, or
// none, off a time axis
function timeDimensionOf(entry: Series, xAxes: Axis[], yAxes: Axis[]): number | undefined {
  if (timed(xAxes[entry.xAxisIndex ?? 0])) return typeof entry.encode?.x == 'number' ? entry.encode.x : 0;
  if (timed(yAxes[entry.yAxisIndex ?? 0])) return typeof entry.encode?.y == 'number' ? entry.encode.y : 1;
  return undefined;
}

// The point's values: the point itself, or its `value`
function valuesOf(point: unknown): unknown[] | undefined {
  if (Array.isArray(point)) return point;
  const { value } = (point ?? {}) as { value?: unknown };
  return Array.isArray(value) ? value : undefined;
}

const DAY = 86_400_000;

/**
 * Whether the option is a chart of days: it has a time axis, and every time of its series' points
 * on one is a midnight in UTC.
 */
export function inDays(option: Option): boolean {
  const xAxes = axesOf(option.xAxis);
  const yAxes = axesOf(option.yAxis);
  if (!xAxes.some(timed) && !yAxes.some(timed)) return false;
  return ([option.series ?? []].flat() as Series[]).every((entry) => {
    const dimension = timeDimensionOf(entry, xAxes, yAxes);
    if (dimension === undefined || !Array.isArray(entry.data)) return true;
    return entry.data.every((point: unknown) => {
      const at = valuesOf(point)?.[dimension];
      return typeof at != 'number' || at % DAY == 0;
    });
  });
}

/**
 * Whether the chart draws the option's times moved into the chosen time zone (inTimeZone), so that
 * EChart.tsx moves what it gives back, a drag's range and a click's time, back to the instants: an
 * option with a time axis that isn't a chart of days.
 */
export function movesTimes(option: Option): boolean {
  const { x, y } = hasTimeAxis(option);
  return (x || y) && !inDays(option);
}

/**
 * The option drawn in the chosen time zone: the times of its series' points on a time axis, and
 * the axis's bounds, moved by zoneTime, drawn in UTC. Where the time zone is "Automatic", or the
 * chart has no time axis, the option itself. A chart of days (inDays) draws in UTC as it is, in any
 * time zone, and its tooltips write the day alone, where ECharts would write its midnight too.
 */
export function inTimeZone(option: Option): Option {
  const xAxes = axesOf(option.xAxis);
  const yAxes = axesOf(option.yAxis);
  if (!xAxes.some(timed) && !yAxes.some(timed)) return option;
  if (inDays(option)) {
    // The axis pointer's label is the header of ECharts' tooltip that follows the axis, too
    const dayAxis = (axis: Axis) =>
      timed(axis)
        ? {
            ...axis,
            axisPointer: {
              ...axis.axisPointer,
              label: {
                ...axis.axisPointer?.label,
                formatter: ({ value }: { value: unknown }) =>
                  typeof value == 'number' ? time.format(value, '{yyyy}-{MM}-{dd}', true) : `${value ?? ''}`,
              },
            },
          }
        : axis;
    return {
      ...option,
      useUTC: true,
      xAxis: Array.isArray(option.xAxis) ? xAxes.map(dayAxis) : option.xAxis && dayAxis(option.xAxis as Axis),
      yAxis: Array.isArray(option.yAxis) ? yAxes.map(dayAxis) : option.yAxis && dayAxis(option.yAxis as Axis),
    };
  }
  if (localeTimeZone() === undefined) return option;
  const move = (value: unknown) =>
    typeof value == 'number' ? zoneTime(value) : value;
  const moveAxis = (axis: Axis) =>
    timed(axis) ? { ...axis, min: move(axis.min), max: move(axis.max) } : axis;
  const series = [option.series ?? []].flat() as Series[];
  return {
    ...option,
    useUTC: true,
    xAxis: Array.isArray(option.xAxis)
      ? xAxes.map(moveAxis)
      : option.xAxis && moveAxis(option.xAxis as Axis),
    yAxis: Array.isArray(option.yAxis)
      ? yAxes.map(moveAxis)
      : option.yAxis && moveAxis(option.yAxis as Axis),
    series: series.map((entry) => {
      const dimension = timeDimensionOf(entry, xAxes, yAxes);
      if (dimension === undefined || !Array.isArray(entry.data)) return entry;
      const movePoint = (point: unknown[]) =>
        point.map((value, i) => (i == dimension ? move(value) : value));
      return {
        ...entry,
        data: entry.data.map((point: unknown) => {
          if (Array.isArray(point)) return movePoint(point);
          const { value } = (point ?? {}) as { value?: unknown };
          return Array.isArray(value)
            ? { ...(point as object), value: movePoint(value) }
            : point;
        }),
      };
    }),
  };
}
