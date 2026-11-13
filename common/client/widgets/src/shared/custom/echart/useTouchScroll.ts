import { useEffect, type RefObject } from 'react';
import type { ECharts } from 'echarts/core';

import type { EChartProps } from './props.ts';
import { selectByDrag } from './select-by-drag.ts';

/**
 * A finger on the plot scrolls the page rather than selecting, as a one-finger drag does in
 * Highcharts, while a mouse or a pen still selects. ECharts' select takes the drag's touch events,
 * and so the page's scroll, from the moment a finger touches the plot: it goes off before ECharts
 * hears a touch, and on again before it hears a mouse or a pen.
 *
 * `touched` keeps whether the last press on the chart was a finger's, so that an option drawn anew
 * leaves the select off after one. Only a chart whose drag selects a range, with `onRange`, has the
 * select to turn off.
 */
export function useTouchScroll(
  box: RefObject<HTMLDivElement | null>,
  chart: RefObject<ECharts | undefined>,
  touched: RefObject<boolean>,
  handlers: RefObject<Pick<EChartProps, 'onRange'>>
) {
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
    // The refs stay the same, so the listeners go on once
  }, []);
}
