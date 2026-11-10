import {
  fromZoneTime,
  zoneTime,
} from '@microquant/model/core/utils/date-utils';
import { t } from '@microquant/model/core/i18n/locale';
import { useLocaleChoice } from '@microquant/ui-kit/core/i18n/useT.ts';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  format,
  init,
  type ECElementEvent,
  type ECharts,
  type EChartsCoreOption,
} from 'echarts/core';

import { CHART_TOOLTIP_CLASS, echartsTheme } from '../chart-theme.ts';
import { fitWithCharts } from '../report-layout.ts';
import { echartsLocale } from '../utils/echarts-locale.ts';
import {
  fitAxisNames,
  hasTimeAxis,
  type MeasureName,
  inTimeZone,
  movesTimes,
} from '../utils/echarts-option.ts';
import { useSelectionReset } from '../view-state.ts';
import {
  ChartFocusRing,
  focusChartBox,
  focusVisible,
  useChartBoxFocus,
} from './chart-focus.tsx';
import ChartLegend, { type LegendItem } from './ChartLegend.tsx';
import { legendOf } from './echart/legend.ts';
import { plotOf, type Rect } from './echart/plot.ts';
import {
  keyPoints,
  movePoint,
  pixelOf,
  type KeyPoint,
} from './echart/point-keys.ts';
import type { EChartProps } from './echart/props.ts';
import ResetZoomButton from './echart/ResetZoomButton.tsx';
import { selectByDrag } from './echart/select-by-drag.ts';

export type { EChartProps } from './echart/props.ts';

type TimeAxis = { x: boolean; y: boolean; moved: boolean };

// A click at a pixel of the plot: its value on the x axis, the instant on a moved time axis
function clickPlot(
  instance: ECharts,
  pixel: [number, number],
  timeAxis: TimeAxis,
  onPlotClick: EChartProps['onPlotClick']
) {
  if (!instance.containPixel({ gridIndex: 'all' }, pixel)) return;
  const x = instance.convertFromPixel({ xAxisIndex: 0 }, pixel[0]);
  if (typeof x == 'number')
    onPlotClick?.(
      instance,
      timeAxis.x && timeAxis.moved ? fromZoneTime(x) : x,
      pixel
    );
}

// What a chart's tooltip says, which a screen reader hears as the keyboard moves
function tooltipText(instance: ECharts) {
  const tip = instance
    .getDom()
    .querySelector<HTMLElement>(`.${CHART_TOOLTIP_CLASS}`);
  if (!tip || tip.style.display == 'none' || tip.style.visibility == 'hidden')
    return '';
  return (tip.innerText ?? tip.textContent ?? '').trim();
}

// A point's series' type, name and datum, as an ECharts click gives them
function clickOf(option: EChartsCoreOption, { series, index }: KeyPoint) {
  const entry = ([option.series ?? []].flat() as {
    type?: string;
    data?: unknown[];
  }[])[series];
  const data = entry?.data?.[index];
  const { name } = (data ?? {}) as { name?: unknown };
  return {
    type: 'click',
    componentType: 'series',
    componentSubType: entry?.type,
    seriesType: entry?.type,
    seriesIndex: series,
    dataIndex: index,
    name: typeof name == 'string' ? name : '',
    data,
  } as unknown as ECElementEvent;
}

// The axes' names in an option that fitAxisNames gave, to tell whether they changed
const namesOf = (fitted: ReturnType<typeof fitAxisNames>): string =>
  JSON.stringify([fitted?.xAxis, fitted?.yAxis].map((axes) => axes?.map(({ name }) => name)));

export default function EChart({
  option,
  look,
  legend = false,
  onRange,
  range,
  rangeOutput = 'Selected Range',
  onPlotClick,
  onPointClick,
  onBlankClick,
  pointKeys = true,
  keyPointsOf,
  onPointKey,
  keysLabel,
}: EChartProps) {
  const { renderer } = look;
  const theme = useMemo(() => echartsTheme(look), [look]);
  // The option in the chosen time zone, drawn again when it changes, and ECharts' locale for the
  // chosen language, which names the months on its time axes
  const { timeZone, language } = useLocaleChoice();
  const locale = echartsLocale(language);
  const drawnOption = useMemo(
    () => inTimeZone(option as Record<string, unknown>),
    // inTimeZone reads the time zone itself
    [option, timeZone]
  );
  // Which of the option's first x and y axes are time axes, and whether the chart draws their times
  // moved into the chosen time zone, which it gives back, from a drag along them or a click, as
  // instants. A chart of days draws them as they are.
  const timeAxis = useRef<TimeAxis>({ x: false, y: false, moved: false });
  timeAxis.current = {
    ...hasTimeAxis(option as Record<string, unknown>),
    moved: movesTimes(option as Record<string, unknown>),
  };
  const element = useRef<HTMLDivElement>(null);
  const chart = useRef<ECharts>(undefined);
  // The handlers as the last render gave them, which the chart's events call
  const handlers = useRef({
    onRange,
    onPlotClick,
    onPointClick,
    onBlankClick,
    keyPointsOf,
    onPointKey,
  });
  handlers.current = {
    onRange,
    onPlotClick,
    onPointClick,
    onBlankClick,
    keyPointsOf,
    onPointKey,
  };
  const [items, setItems] = useState<LegendItem[]>([]);
  // The option as drawn, and the series or slices the legend hides, which the keys move past
  const shown = useRef({ option: drawnOption, hidden: new Set<string>() });
  shown.current = {
    option: drawnOption,
    hidden: new Set(
      items.filter((item) => !item.shown).map(({ name }) => name)
    ),
  };
  // A chart whose points a click selects takes the keyboard too, as Highcharts' points did: the
  // arrow keys move between the points, showing each one's tooltip, and Enter or Space selects
  // the point, as a click on it does
  const keys =
    pointKeys &&
    (onPointClick !== undefined ||
      onPlotClick !== undefined ||
      onPointKey !== undefined);
  const keyPoint = useRef<KeyPoint>(undefined);
  // What the point's tooltip says, for a screen reader
  const [spoken, setSpoken] = useState('');
  const [plot, setPlot] = useState<Rect>();
  // The range a drag zoomed to, which the chart keeps over a new option, as Highcharts keeps its
  // zoom over new data: a selection's linked bricks compute again while the chart shows it. Its
  // times are instants, which the chart's axis shows moved into the chosen time zone. A chart
  // drawn anew starts at the range its output holds.
  const zoom = useRef<[number, number] | undefined>(onRange ? range : undefined);
  const [zoomed, setZoomed] = useState(zoom.current !== undefined);
  // Whether the chart has drawn an option, which only the first draws with its animation
  const drawn = useRef(false);
  // An axis name's width in the look's font, or the name's own, as ECharts measures it
  const measureName = useRef<MeasureName>(() => 0);
  measureName.current = (text, style) => {
    const size = (style?.fontSize as number | undefined) ?? look.fontSize;
    const family = (style?.fontFamily as string | undefined) ?? look.fontFamily;
    return format.getTextRect(text, `${size}px ${family}`).width;
  };
  // The axes' names as the chart last wrapped them, which a resize draws again only if they change
  const wrappedNames = useRef('');
  // Whether the last press on the chart was a finger's, which scrolls the page rather than
  // selecting, as a one-finger drag does in Highcharts: a mouse or a pen still selects
  const touched = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const boxFocus = useChartBoxFocus();

  useEffect(() => {
    const instance = init(element.current!, theme, { renderer, locale });
    chart.current = instance;
    instance.on('datazoom', (event) => {
      // The toolbox's zoom gives a batch: values for a range, and percentages to go back to the
      // whole range. A zoom that a widget sets itself gives none.
      const { batch } = event as {
        batch?: { startValue?: unknown; endValue?: unknown }[];
      };
      const range = batch?.[0];
      if (range === undefined) return;
      const instant = (value: number) =>
        timeAxis.current.moved ? fromZoneTime(value) : value;
      const values: [number, number] | undefined =
        typeof range.startValue == 'number' && typeof range.endValue == 'number'
          ? [instant(range.startValue), instant(range.endValue)]
          : undefined;
      zoom.current = values;
      setZoomed(values !== undefined);
      handlers.current.onRange?.(values, instance);
    });
    instance.on('click', (event) =>
      handlers.current.onPointClick?.(event, instance)
    );
    instance.on('legendselectchanged', (event) => {
      const { selected } = event as { selected: Record<string, boolean> };
      setItems((items) =>
        items.map((item) => ({ ...item, shown: selected[item.name] ?? true }))
      );
    });
    instance.on('finished', () =>
      setPlot((plot) => {
        const rect = plotOf(instance);
        return JSON.stringify(rect) == JSON.stringify(plot) ? plot : rect;
      })
    );
    instance.getZr().on('click', (event) => {
      const pixel: [number, number] = [event.offsetX, event.offsetY];
      if (event.target === undefined)
        handlers.current.onBlankClick?.(instance, pixel);
      clickPlot(
        instance,
        pixel,
        timeAxis.current,
        handlers.current.onPlotClick
      );
    });
    // At its new size, the chart wraps its axes' names to its new room
    const resize = () => {
      instance.resize();
      const fitted = fitAxisNames(
        shown.current.option,
        instance.getWidth(),
        instance.getHeight(),
        measureName.current
      );
      const names = namesOf(fitted);
      if (fitted && names != wrappedNames.current) instance.setOption(fitted);
      wrappedNames.current = names;
    };
    const observer =
      typeof ResizeObserver == 'undefined'
        ? undefined
        : new ResizeObserver(resize);
    observer?.observe(element.current!);
    const stopFitting = fitWithCharts(resize);
    return () => {
      stopFitting();
      observer?.disconnect();
      instance.dispose();
      chart.current = undefined;
    };
  }, [theme, renderer, locale]);

  useEffect(() => {
    const instance = chart.current!;
    // The drag's select goes off first: a new option makes ECharts' toolbox anew without taking
    // the old one's drag off the chart, so a drag would select once more for each option before
    // it, each time within the range the one before zoomed to
    if (handlers.current.onRange) {
      selectByDrag(instance, false);
    }
    const fitted = fitAxisNames(
      drawnOption,
      instance.getWidth(),
      instance.getHeight(),
      measureName.current
    );
    wrappedNames.current = namesOf(fitted);
    const shown = {
      ...drawnOption,
      ...(legend && { legend: { show: false } }),
      ...fitted,
    };
    // An option after the first, such as new data while bricks compute again, draws in place:
    // its series would grow in again, and the zoom kept over it would move in from the whole range
    instance.setOption(drawn.current ? { ...shown, animation: false } : shown, {
      notMerge: true,
    });
    setItems(legend ? legendOf(instance, option, look) : []);
    if (zoom.current) {
      const [startValue, endValue] = zoom.current.map((value) =>
        timeAxis.current.moved ? zoneTime(value) : value
      );
      instance.dispatchAction({ type: 'dataZoom', startValue, endValue });
      // New data under the zoom: the bricks that read the range compute from what the chart shows
      handlers.current.onRange?.(zoom.current, instance);
    }
    setZoomed(zoom.current !== undefined);
    if (drawn.current && look.animation) {
      instance.setOption({ animation: true });
    }
    drawn.current = true;
    if (handlers.current.onRange && !touched.current) {
      // A drag across the plot selects, as it does in Highcharts, without the toolbox's button
      selectByDrag(instance, true);
    }
    // The point the keyboard is on shows its tooltip again over the new option, such as the one
    // that the point's selection draws
    const point = keyPoint.current && currentPoint();
    if (point && document.activeElement === box.current) showPoint(point);
  }, [option, drawnOption, theme, renderer, locale, legend, look]);

  // ECharts' select takes the drag's touch events, and so the page's scroll, from the moment a
  // finger touches the plot: it goes off before ECharts hears a touch, and on again before it hears
  // a mouse or a pen
  useEffect(() => {
    const target = box.current!;
    const pressed = (byTouch: boolean) => {
      const instance = chart.current;
      if (touched.current === byTouch) return;
      touched.current = byTouch;
      if (instance && handlers.current.onRange) selectByDrag(instance, !byTouch);
    };
    const onPointerDown = (event: PointerEvent) =>
      pressed(event.pointerType === 'touch');
    const onTouchStart = () => pressed(true);
    target.addEventListener('pointerdown', onPointerDown, { capture: true });
    target.addEventListener('touchstart', onTouchStart, {
      capture: true,
      passive: true,
    });
    return () => {
      target.removeEventListener('pointerdown', onPointerDown, {
        capture: true,
      });
      target.removeEventListener('touchstart', onTouchStart, { capture: true });
    };
  }, []);

  // Escape hides the tooltip that the pointer shows, which covers part of the plot, without the
  // pointer having to move off the chart. It shows again as the pointer moves on.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') chart.current?.dispatchAction({ type: 'hideTip' });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // The points the keys move through: the widget's, or else those of the option's series
  function pointsNow() {
    const instance = chart.current;
    const { option: drawn, hidden } = shown.current;
    const { keyPointsOf } = handlers.current;
    return keyPointsOf && instance
      ? keyPointsOf(instance)
      : keyPoints(drawn, hidden);
  }
  // The point the keyboard is on, or the first point where it's on none, or on one the chart no
  // longer draws
  function currentPoint() {
    return movePoint(pointsNow(), keyPoint.current, '') ?? keyPoint.current;
  }
  // Takes the point's highlight off
  function downplay(instance: ECharts, point: KeyPoint | undefined) {
    if (point)
      instance.dispatchAction({
        type: 'downplay',
        seriesIndex: point.series,
        dataIndex: point.index,
      });
  }
  // Shows a point's tooltip, and on a chart without axes, such as a pie, highlights the point too
  function showPoint(point: KeyPoint) {
    const instance = chart.current;
    if (!instance) return;
    downplay(instance, keyPoint.current);
    keyPoint.current = point;
    const pixel = pixelOf(instance, shown.current.option, point);
    if (pixel) {
      instance.dispatchAction({ type: 'showTip', x: pixel[0], y: pixel[1] });
    } else {
      const finder = { seriesIndex: point.series, dataIndex: point.index };
      instance.dispatchAction({ type: 'highlight', ...finder });
      instance.dispatchAction({ type: 'showTip', ...finder });
    }
    setSpoken(tooltipText(instance));
  }
  function hidePoint() {
    const instance = chart.current;
    const at = keyPoint.current;
    if (!instance || !at) return;
    downplay(instance, at);
    instance.dispatchAction({ type: 'hideTip' });
  }
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const instance = chart.current;
    // Only the chart's own keys: Enter on its Reset zoom button presses the button
    if (!keys || !instance || event.target !== event.currentTarget) return;
    const { option: drawn } = shown.current;
    if (event.key == 'Enter' || event.key == ' ') {
      const at = keyPoint.current;
      if (!at) return;
      event.preventDefault();
      if (handlers.current.onPointKey) {
        // The chart drawn anew, such as a sunburst at the node it drills to, shows the point again,
        // once its animation has drawn the point where it ends up
        const showAgain = () => {
          const point = currentPoint();
          if (point && document.activeElement === box.current) showPoint(point);
        };
        const once = () => {
          instance.off('finished', once);
          showAgain();
        };
        instance.on('finished', once);
        handlers.current.onPointKey(at, instance);
        showAgain();
      } else if (handlers.current.onPointClick) {
        handlers.current.onPointClick(clickOf(drawn, at), instance);
      } else {
        const pixel = pixelOf(instance, drawn, at);
        if (pixel)
          clickPlot(
            instance,
            pixel,
            timeAxis.current,
            handlers.current.onPlotClick
          );
      }
      return;
    }
    const to = movePoint(pointsNow(), keyPoint.current, event.key);
    if (!to) return;
    event.preventDefault();
    showPoint(to);
  };
  const onFocus = (event: ReactFocusEvent<HTMLDivElement>) => {
    boxFocus.onFocus(event);
    // Only a focus from the keyboard shows a point: a click shows its own tooltip
    if (!keys || event.target !== event.currentTarget) return;
    if (!focusVisible(event.currentTarget)) return;
    const point = currentPoint();
    if (point) showPoint(point);
  };
  const onBlur = (event: ReactFocusEvent<HTMLDivElement>) => {
    boxFocus.onBlur(event);
    if (keys && event.target === event.currentTarget) hidePoint();
  };

  const toggle = (name: string) =>
    chart.current?.dispatchAction({ type: 'legendToggleSelect', name });
  // As Highcharts' button does, back to the whole range, which a widget hears as no range
  const resetZoom = () => {
    const instance = chart.current;
    if (!instance) return;
    focusChartBox(box.current);
    instance.dispatchAction({ type: 'dataZoom', start: 0, end: 100 });
    zoom.current = undefined;
    setZoomed(false);
    handlers.current.onRange?.(undefined, instance);
  };
  // The dagboard can reset it too, as a brick that can't use the range offers
  useSelectionReset(onRange ? resetZoom : undefined, [rangeOutput]);
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        width: '100%',
      }}
    >
      <div
        ref={box}
        tabIndex={keys ? 0 : -1}
        role={keys ? 'group' : undefined}
        aria-label={
          keys
            ? (keysLabel ??
              t(
                'Points: the arrow keys move between them, and Enter selects one'
              ))
            : undefined
        }
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={onBlur}
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 0,
          outline: 'none',
        }}
      >
        {boxFocus.ringed && <ChartFocusRing />}
        <div
          ref={element}
          role="img"
          style={{ height: '100%', width: '100%' }}
        />
        {plot && (
          <div
            data-chart-plot=""
            aria-hidden="true"
            style={{ position: 'absolute', pointerEvents: 'none', ...plot }}
          />
        )}
        {zoomed && <ResetZoomButton look={look} onClick={resetZoom} />}
        {keys && (
          <div aria-live="polite" style={VISUALLY_HIDDEN}>
            {spoken}
          </div>
        )}
      </div>
      {legend && <ChartLegend items={items} look={look} onToggle={toggle} />}
    </div>
  );
}

// Read by a screen reader, and not drawn
const VISUALLY_HIDDEN = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
} as const;
