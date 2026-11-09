// The Stock Chart's drawing on Lightweight Charts, and what it holds between drawings: the series
// the legend hides, the range a drag selected, which the chart zooms to, the plot's place and the
// drag's span. The chart is drawn anew when its data, look, logo or locale change.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createChart,
  type ISeriesApi,
  type SeriesType,
  type UTCTimestamp,
} from 'lightweight-charts';
import { useLocaleChoice } from '@microquant/ui-kit/core/i18n/useT.ts';

import type { ChartLook } from '../../../shared/chart-theme.ts';
import { fitWithCharts } from '../../../shared/report-layout.ts';
import {
  rangeOfSelection,
  sameValues,
} from '../../../shared/utils/chart-utils.ts';
import { useSelectionReset } from '../../../shared/view-state.ts';
import type { StockChartVizWidgetProps } from '../config.ts';
import type { StockData } from '../stock-data.ts';
import { chartOptions } from './chart-options.ts';
import { followDrags } from './drag.ts';
import { plotOf, type Plot } from './plot.ts';
import { rowsAt, rowsWithin } from './selection.ts';
import { moveTime, spokenAt, valuesAt } from './keys.ts';
import { drawSeries } from './series.ts';
import { hasTimes, secondsOf, timeScaleOf, timeShift } from './times.ts';

/** What the chart's keys do, on the time the keyboard is on (keys.ts). */
export interface ChartKeys {
  /** Moves the time by the key, showing the crosshair there; false where the key doesn't move it */
  move: (key: string) => boolean;
  /** Shows the time the keyboard is on, or the first shown */
  show: () => void;
  /** Selects the time, as a click on it does; false where the keyboard is on none */
  select: () => boolean;
  /** Takes the crosshair off */
  hide: () => void;
}

/**
 * Draws the chart in `element`, sends its outputs on a click, a drag and the keys, and gives what
 * its views show: the series hidden and the legend's toggle, whether it's zoomed and Reset zoom,
 * the plot, the drag's span, the keys and what a screen reader hears of their time, and the locale
 * its description follows.
 */
export function useLightweightChart(
  { inputs, outputs, onWidgetUpdate }: StockChartVizWidgetProps,
  { candles, lines, axes, linesOn }: StockData,
  look: ChartLook,
  logo: boolean
) {
  const series = inputs[''];
  const element = useRef<HTMLDivElement>(null);
  // The series as the chart draws them, by their names, and the names of those the legend hides,
  // which a new drawing of the chart keeps
  const drawn = useRef(new Map<string, ISeriesApi<SeriesType>>());
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const hiddenNow = useRef(hidden);
  hiddenNow.current = hidden;
  // The outputs as the last render gave them, which the chart's events send
  const latest = useRef({ series, outputs, onWidgetUpdate });
  latest.current = { series, outputs, onWidgetUpdate };
  // The range a drag selected, as instants in milliseconds, which a new drawing of the chart keeps.
  // A chart drawn anew, such as after a reload or in the report, starts at the range its output
  // holds, which its linked bricks read
  const zoom = useRef<[number, number] | undefined>(
    rangeOfSelection(outputs?.['Selected Range'])
  );
  const [zoomed, setZoomed] = useState(zoom.current !== undefined);
  const [plot, setPlot] = useState<Plot>();
  // The pixels a drag spans so far, in the container
  const [brush, setBrush] = useState<[number, number]>();
  const resetZoom = useRef(() => {});
  // The time the keyboard is on, by its place on the time scale, whether its crosshair shows, and
  // what a screen reader hears of it. A new drawing of the chart keeps them, so a selection that
  // draws the chart anew shows the time again
  const keyAt = useRef<number>(undefined);
  const keyShown = useRef(false);
  const [spoken, setSpoken] = useState('');
  const keys = useRef<ChartKeys>({
    move: () => false,
    show: () => {},
    select: () => false,
    hide: () => {},
  });
  // The dagboard can reset it too, as a brick that can't use the range offers
  useSelectionReset(() => resetZoom.current(), ['Selected Range']);

  const withTimes = useMemo(() => hasTimes(candles), [candles]);

  // Its times are in the chosen time zone, and its prices in the chosen formats
  const { timeZone, formats, language } = useLocaleChoice();

  useEffect(() => {
    const shift = timeShift(withTimes);
    // A time on the chart's time scale, from an instant, and back
    const secondOf = (ms: number) => secondsOf(shift.to(ms));
    const instantOf = (second: UTCTimestamp) => shift.from(second * 1000);
    const container = element.current!;
    const chart = createChart(container, {
      ...chartOptions(look, withTimes, logo),
      width: container.clientWidth,
      height: container.clientHeight,
    });
    const shown = (name: string) => !hiddenNow.current.has(name);
    drawSeries(
      chart,
      { candles, lines, axes, linesOn },
      look,
      shift.to,
      shown,
      drawn.current
    );
    const showZoom = () => {
      if (zoom.current) {
        const [from, to] = zoom.current;
        chart
          .timeScale()
          .setVisibleRange({ from: secondOf(from), to: secondOf(to) });
      } else chart.timeScale().fitContent();
    };
    showZoom();
    const times = timeScaleOf(candles, lines, shift.to);

    // The time a click or Enter selects, and its rows
    const sendTime = (second: UTCTimestamp) => {
      const { series, outputs, onWidgetUpdate } = latest.current;
      onWidgetUpdate?.({
        ...outputs,
        'Selected Timestamp': new Date(instantOf(second)),
        'Selection at Timestamp': rowsAt(series!, second, secondOf),
      });
    };
    // A drag that selected a range isn't a click too
    let dragged = false;
    chart.subscribeClick(({ time }) => {
      if (time === undefined || dragged) return;
      sendTime(time as UTCTimestamp);
    });

    // The keys move along the times the zoom shows, with the crosshair at the first shown series'
    // value there, which the canvases don't say, so a screen reader hears the values
    const visible = (): [number, number] | undefined => {
      const range = chart.timeScale().getVisibleLogicalRange();
      return range ? [Math.ceil(range.from), Math.floor(range.to)] : undefined;
    };
    const showTime = (at: number) => {
      keyAt.current = at;
      keyShown.current = true;
      const second = times[at]!;
      const values = valuesAt({ candles, lines }, second, secondOf, hiddenNow.current);
      const marked = values[0] && drawn.current.get(values[0].name);
      if (marked) chart.setCrosshairPosition(values[0]!.price, second, marked);
      else chart.clearCrosshairPosition();
      setSpoken(spokenAt(instantOf(second), withTimes, values));
    };
    keys.current = {
      move: (key) => {
        const to = moveTime(times.length, keyAt.current, key, visible());
        if (to === undefined) return false;
        showTime(to);
        return true;
      },
      show: () => {
        const to = moveTime(times.length, keyAt.current, '', visible());
        if (to !== undefined) showTime(to);
      },
      select: () => {
        const at = keyAt.current;
        if (at === undefined || times[at] === undefined) return false;
        sendTime(times[at]);
        return true;
      },
      hide: () => {
        keyShown.current = false;
        chart.clearCrosshairPosition();
      },
    };

    // The range's rows, sent only where they changed, so that drawing the same data starts no run
    const sendRange = (range: [UTCTimestamp, UTCTimestamp] | undefined) => {
      const { series, outputs, onWidgetUpdate } = latest.current;
      const selected = rowsWithin(series!, range, secondOf);
      if (sameValues(selected, outputs?.['Selected Range'])) return;
      onWidgetUpdate?.({ ...outputs, 'Selected Range': selected });
    };
    resetZoom.current = () => {
      zoom.current = undefined;
      setZoomed(false);
      chart.timeScale().fitContent();
      sendRange(undefined);
    };
    // New data under the zoom: the bricks that read the range compute from what the chart shows
    if (zoom.current) {
      const [from, to] = zoom.current;
      sendRange([secondOf(from), secondOf(to)]);
    }

    // Where the plot is, once the chart has laid out its scales, and again as they change
    let box: Plot | undefined;
    const measure = () => {
      box = plotOf(chart, container.clientWidth);
      setPlot(box);
    };
    chart.timeScale().subscribeSizeChange(measure);
    const measuring = requestAnimationFrame(measure);

    // The time at a pixel in the container: its nearest point's on the time scale
    const timeAt = (x: number) => {
      const logical = chart.timeScale().coordinateToLogical(x - box!.left);
      if (logical === null || !times.length) return undefined;
      return times[
        Math.min(Math.max(Math.round(logical), 0), times.length - 1)
      ];
    };
    const stopDragging = followDrags(container, () => box, {
      brush: setBrush,
      select: (x1, x2) => {
        dragged = true;
        setTimeout(() => (dragged = false));
        const from = timeAt(x1);
        const to = timeAt(x2);
        if (from === undefined || to === undefined || from >= to) return;
        zoom.current = [instantOf(from), instantOf(to)];
        setZoomed(true);
        chart.timeScale().setVisibleRange({ from, to });
        sendRange([from, to]);
      },
    });

    const fit = () => {
      chart.resize(container.clientWidth, container.clientHeight, true);
      showZoom();
    };
    const observer =
      typeof ResizeObserver == 'undefined'
        ? undefined
        : new ResizeObserver(fit);
    observer?.observe(container);
    const stopFitting = fitWithCharts(fit);
    // Once laid out, a chart drawn anew while the keys showed a time shows it again
    const reshowing = requestAnimationFrame(() => {
      if (keyShown.current) keys.current.show();
    });
    return () => {
      cancelAnimationFrame(reshowing);
      cancelAnimationFrame(measuring);
      stopDragging();
      stopFitting();
      observer?.disconnect();
      drawn.current.clear();
      chart.remove();
    };
  }, [
    candles,
    lines,
    axes,
    linesOn,
    look,
    withTimes,
    logo,
    timeZone,
    formats,
    language,
  ]);

  useEffect(() => {
    drawn.current.forEach((drawing, name) =>
      drawing.applyOptions({ visible: !hidden.has(name) })
    );
  }, [hidden]);
  const toggle = (name: string) =>
    setHidden((before) => {
      const after = new Set(before);
      if (!after.delete(name)) after.add(name);
      return after;
    });

  return {
    element,
    hidden,
    toggle,
    zoomed,
    plot,
    brush,
    resetZoom,
    keys,
    spoken,
    locale: { timeZone, formats, language },
  };
}
