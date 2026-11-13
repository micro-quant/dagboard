import {
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from 'react';
import type { ECharts, EChartsCoreOption } from 'echarts/core';

import { CHART_TOOLTIP_CLASS } from '../../chart-theme.ts';
import { focusVisible, type useChartBoxFocus } from '../chart-focus.tsx';
import { clickOf, clickPlot, type TimeAxis } from './clicks.ts';
import { keyPoints, movePoint, pixelOf, type KeyPoint } from './point-keys.ts';
import type { EChartProps } from './props.ts';

interface KeyPointsOptions {
  /** Whether the keys move between the points at all */
  keys: boolean;
  chart: RefObject<ECharts | undefined>;
  /** The chart's box, which takes the focus and the keys */
  box: RefObject<HTMLDivElement | null>;
  boxFocus: ReturnType<typeof useChartBoxFocus>;
  /** The option as drawn, and the series or slices the legend hides, which the keys move past */
  shown: RefObject<{ option: EChartsCoreOption; hidden: ReadonlySet<string> }>;
  /** The handlers as the last render gave them */
  handlers: RefObject<
    Pick<EChartProps, 'onPlotClick' | 'onPointClick' | 'keyPointsOf' | 'onPointKey'>
  >;
  timeAxis: RefObject<TimeAxis>;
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

// Takes the point's highlight off
function downplay(instance: ECharts, point: KeyPoint | undefined) {
  if (point)
    instance.dispatchAction({
      type: 'downplay',
      seriesIndex: point.series,
      dataIndex: point.index,
    });
}

/**
 * The chart's points for the keyboard, as Highcharts' points took it: the arrow keys move between
 * the points, showing each one's tooltip, and Enter or Space selects the point, as a click on it
 * does. A focus from the keyboard shows the point the keys are on, and the focus leaving hides it.
 *
 * It gives the box's key, focus and blur handlers, what the point's tooltip says, for a screen
 * reader, and `showAgain`, which shows the point again over an option drawn anew.
 */
export function useKeyPoints({
  keys,
  chart,
  box,
  boxFocus,
  shown,
  handlers,
  timeAxis,
}: KeyPointsOptions) {
  const keyPoint = useRef<KeyPoint>(undefined);
  // What the point's tooltip says, for a screen reader
  const [spoken, setSpoken] = useState('');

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
  // The point the keyboard is on shows its tooltip again, while the box has the focus, over a
  // chart drawn anew
  function showAgain() {
    const point = keyPoint.current && currentPoint();
    if (point && document.activeElement === box.current) showPoint(point);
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

  return { spoken, showAgain, onKeyDown, onFocus, onBlur };
}
