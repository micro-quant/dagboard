import type { ECElementEvent, ECharts, EChartsCoreOption } from 'echarts/core';

import type { ChartLook } from '../../chart-theme.ts';
import type { KeyPoint } from './point-keys.ts';

/**
 * An ECharts chart that fills its container, in the look's theme and renderer: SVG in a report and
 * while a dagboard prints, so that it prints as vectors. It can show its legend in HTML below it
 * (ChartLegend.tsx), and marks where its plot is with `data-chart-plot`, as the app's browser tests
 * find it. It draws its times in the chosen time zone (inTimeZone), and a chart of days in UTC, and
 * gives the times of a drag and a click as the instants they are.
 */
export interface EChartProps {
  /** The chart's option, which replaces the one before in place: only the first animates. */
  option: EChartsCoreOption;
  look: ChartLook;
  /**
   * Shows the series' legend below the chart, as buttons that show and hide them, in place of
   * ECharts' own, which the option hides then.
   */
  legend?: boolean;
  /**
   * Called with the range of the x axis that a drag across the plot picks, which the chart zooms
   * to, as Highcharts' `zoomType: 'x'` does, and with none when the zoom goes back to the whole
   * range, as its Reset zoom button, which shows while zoomed, does. The option needs the toolbox's
   * dataZoom feature. On a time axis, its times are the instants, in whatever time zone the chart
   * shows them. Each new option while zoomed calls it again with the range it keeps, so that the
   * widget can send the range's rows of the new data where they changed (`sameValues`).
   */
  onRange?: (range: [number, number] | undefined, chart: ECharts) => void;
  /** The output the widget sends its range as, which the dagboard's Reset zoom clears. */
  rangeOutput?: string;
  /**
   * The range the widget's output holds, as instants, which the chart starts zoomed to when it's
   * drawn anew, such as after a reload or in the report, so that it shows the range its linked
   * bricks read, with its Reset zoom.
   */
  range?: [number, number];
  /**
   * Called with a click on the plot: its value on the x axis, the instant on a time axis, and its
   * pixel.
   */
  onPlotClick?: (chart: ECharts, x: number, pixel: [number, number]) => void;
  /** Called with a click on a series' point, bar or slice, as Highcharts' `point.events.click`. */
  onPointClick?: (point: ECElementEvent, chart: ECharts) => void;
  /** Called with a click on none of the chart's elements, such as the space around a pie. */
  onBlankClick?: (chart: ECharts, pixel: [number, number]) => void;
  /**
   * Whether the keyboard reaches the points that `onPlotClick`, `onPointClick` or `onPointKey` acts
   * on: the arrow keys move between them, showing each one's tooltip, and Enter or Space selects
   * one. On unless a widget gives its points buttons of its own.
   */
  pointKeys?: boolean;
  /**
   * The points the keys move through, as `keyPoints` gives them, where the option's series data
   * doesn't list them all, as a sunburst's nested nodes: each series' data indexes, in order.
   */
  keyPointsOf?: (chart: ECharts) => number[][];
  /**
   * Called with Enter or Space on a point, in place of `onPointClick`, where the chart itself acts
   * on a click, as a sunburst drills to the node: the keys take the chart, with this alone.
   */
  onPointKey?: (point: KeyPoint, chart: ECharts) => void;
  /**
   * The name of the chart that the keys move in, which says what they do, where Enter doesn't
   * select.
   */
  keysLabel?: string;
}
