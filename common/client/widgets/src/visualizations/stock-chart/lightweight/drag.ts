// A drag across the Stock Chart's plot, which selects the range of time it spans, as Highcharts'
// `zoomType: 'x'` does. Only the pointer that pressed drags: a finger's other touches, or the
// mouse of a laptop with a touch screen, don't move or end it.
import type { Plot } from './plot.ts';

/** How far a drag goes, in pixels, before it selects a range rather than clicks. */
export const DRAG_PX = 4;

/** What a drag tells, in pixels in the container. */
export interface DragHandlers {
  /** The pixels the drag spans so far, or none: shorter than DRAG_PX, or ended. */
  brush: (span: [number, number] | undefined) => void;
  /** A drag that ended, from `x1` to `x2`, left to right and at least DRAG_PX apart. */
  select: (x1: number, x2: number) => void;
}

/**
 * Follows the drags that start in the plot `plot` gives, in `container`, and stays within it.
 * It returns the function that stops following them.
 */
export function followDrags(
  container: HTMLElement,
  plot: () => Plot | undefined,
  { brush, select }: DragHandlers
): () => void {
  const xOf = (event: PointerEvent) =>
    event.clientX - container.getBoundingClientRect().left;
  const inPlot = (x: number) => {
    const box = plot();
    return box ? Math.min(Math.max(x, box.left), box.left + box.width) : x;
  };
  // Where the drag started, and the pointer that drags
  let start: number | undefined;
  let dragger: number | undefined;
  const dragging = (event: PointerEvent) =>
    start !== undefined && event.pointerId === dragger;
  const down = (event: PointerEvent) => {
    const x = xOf(event);
    const box = plot();
    start = undefined;
    if (event.button != 0 || !box || x < box.left || x > box.left + box.width)
      return;
    start = x;
    dragger = event.pointerId;
  };
  const move = (event: PointerEvent) => {
    if (!dragging(event)) return;
    const x = inPlot(xOf(event));
    brush(Math.abs(x - start!) < DRAG_PX ? undefined : [start!, x]);
  };
  // The browser takes a finger's drag as a scroll, and cancels its pointer: the drag ends with
  // no range, where the next press anywhere would otherwise end it
  const cancel = (event: PointerEvent) => {
    if (!dragging(event)) return;
    start = undefined;
    brush(undefined);
  };
  const up = (event: PointerEvent) => {
    if (!dragging(event)) return;
    const [x1, x2] = [start!, inPlot(xOf(event))].sort((a, b) => a - b);
    start = undefined;
    brush(undefined);
    if (x2! - x1! < DRAG_PX) return;
    select(x1!, x2!);
  };
  container.addEventListener('pointerdown', down, { capture: true });
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  return () => {
    container.removeEventListener('pointerdown', down, { capture: true });
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
  };
}
