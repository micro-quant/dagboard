// d3-zoom on the graph view's pane: a drag pans, and a pinch, ctrl and the wheel, or a double
// click zoom; the wheel alone pans, as the view's own listener does.
import { select, type Selection } from 'd3-selection';
import { zoom, type D3ZoomEvent, type ZoomBehavior } from 'd3-zoom';

import { MAX_ZOOM, MIN_ZOOM, type Viewport } from '../geometry.ts';
import type { PaneSize } from './pane-size.ts';

export type PaneZoom = ZoomBehavior<HTMLDivElement, unknown>;
export type PaneSelection = Selection<HTMLDivElement, unknown, null, undefined>;

/** What a drag or a double click on the pane does, as the view lets it */
interface PaneGestures {
  /** Whether a drag on a box moves the box, and not the view */
  dragsBoxes: boolean;
  /** Whether a drag on a handle draws a wire, and doesn't move the view */
  drawsWires: boolean;
  /** Whether a double click on the empty pane zooms in */
  zoomsOnDoubleClick: boolean;
}

interface ZoomPaneOptions {
  /** The view's gestures, read as each event comes, so that they can change while it's attached */
  latest: { readonly current: PaneGestures };
  viewport: { readonly current: Viewport };
  size: { readonly current: PaneSize };
  /** Draws each viewport that d3-zoom moves to */
  draw: (next: Viewport) => void;
  /** Called as the viewer starts a move: a drag, a pinch, a double click or the wheel */
  viewerMove: () => void;
}

/**
 * Attaches d3-zoom, and the wheel's pan, to `element`. It returns the behavior and the selection
 * that the view's own moves go through, and the call that detaches both.
 */
export function attachZoom(
  element: HTMLDivElement,
  { latest, viewport, size, draw, viewerMove }: ZoomPaneOptions
): { behavior: PaneZoom; selection: PaneSelection; detach: () => void } {
  const zoomBehavior = zoom<HTMLDivElement, unknown>()
    .scaleExtent([MIN_ZOOM, MAX_ZOOM])
    .filter((event: MouseEvent) => {
      // A drag on a box moves it, and one on a handle draws a wire, where the view lets them
      const target = event.target as Element | null;
      if (
        event.type !== 'wheel' &&
        target?.closest &&
        ((latest.current.dragsBoxes && target.closest('[data-box-place]')) ||
          (latest.current.drawsWires && target.closest('[data-handle-type]')))
      ) {
        return false;
      }
      return event.type === 'wheel'
        ? event.ctrlKey || event.metaKey
        : !event.ctrlKey && !event.button;
    })
    .on('start', (event: D3ZoomEvent<HTMLDivElement, unknown>) => {
      // A drag's, a pinch's or a double click's
      if (event.sourceEvent) {
        viewerMove();
      }
    })
    .on('zoom', (event: D3ZoomEvent<HTMLDivElement, unknown>) =>
      draw({
        x: event.transform.x,
        y: event.transform.y,
        zoom: event.transform.k,
      })
    );
  const zoomSelection = select(element);
  zoomSelection.call(zoomBehavior);
  // A double click zooms, unless it does something else on the pane
  const zoomOnDoubleClick = zoomSelection.on('dblclick.zoom');
  zoomSelection.on(
    'dblclick.zoom',
    function (this: HTMLDivElement, event: MouseEvent, datum: unknown) {
      if (latest.current.zoomsOnDoubleClick) {
        zoomOnDoubleClick?.call(this, event, datum);
      }
    }
  );

  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.metaKey) {
      return;
    }
    event.preventDefault();
    // In lines or pages, as some mice scroll, or in pixels
    const unit =
      event.deltaMode === 1
        ? 20
        : event.deltaMode === 2
          ? size.current.height
          : 1;
    let dx = event.deltaX * unit;
    let dy = event.deltaY * unit;
    // Shift and the wheel scroll across, where the system doesn't swap them itself
    if (event.shiftKey && dx === 0) {
      [dx, dy] = [dy, 0];
    }
    const { zoom: k } = viewport.current;
    viewerMove();
    zoomBehavior.translateBy(zoomSelection, -dx / k, -dy / k);
  };
  element.addEventListener('wheel', onWheel, { passive: false });

  return {
    behavior: zoomBehavior,
    selection: zoomSelection,
    detach: () => {
      element.removeEventListener('wheel', onWheel);
      zoomSelection.on('.zoom', null);
    },
  };
}
