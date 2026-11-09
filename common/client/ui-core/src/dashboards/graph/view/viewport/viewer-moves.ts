// The viewer's moves of the graph view, by the zoom bar, the keys and the minimap. Each starts as
// a move of the viewer's, which stops the view's own and leaves the graph no longer fitted.
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { withBrowserModifier } from '@microquant/ui-kit/core/utils/browser-keys.ts';

import type { Point, Viewport } from '../geometry.ts';
import type { PaneSize } from './pane-size.ts';
import type { PaneSelection, PaneZoom } from './zoom-pane.ts';

/** How far an arrow key moves the view, on the screen */
const KEY_PAN = 48;
/** How much a zoom button or key zooms in, or out */
const ZOOM_STEP = 1.2;
/** How far each arrow key moves the view: the flow moves the other way */
const KEY_PANS: Record<string, [number, number]> = {
  ArrowLeft: [KEY_PAN, 0],
  ArrowRight: [-KEY_PAN, 0],
  ArrowUp: [0, KEY_PAN],
  ArrowDown: [0, -KEY_PAN],
};

interface ViewerMovesOptions {
  /** d3-zoom on the pane, once it's attached */
  behavior: { readonly current: PaneZoom | undefined };
  selection: { readonly current: PaneSelection | undefined };
  viewport: { readonly current: Viewport };
  size: { readonly current: PaneSize };
  /** Called as each move starts */
  viewerMove: () => void;
  fitView: () => void;
  setViewport: (target: Viewport) => void;
}

/** The zoom bar's, the keys' and the minimap's moves, on the view's pane */
export function viewerMoves({
  behavior,
  selection,
  viewport,
  size,
  viewerMove,
  fitView,
  setViewport,
}: ViewerMovesOptions) {
  const middle = (): [number, number] => [
    size.current.width / 2,
    size.current.height / 2,
  ];
  const zoomBy = (factor: number) => {
    if (behavior.current && selection.current) {
      viewerMove();
      behavior.current.scaleBy(selection.current, factor, middle());
    }
  };
  const zoomTo = (to: number) => {
    if (behavior.current && selection.current) {
      viewerMove();
      behavior.current.scaleTo(selection.current, to, middle());
    }
  };
  const zoomIn = () => zoomBy(ZOOM_STEP);
  const zoomOut = () => zoomBy(1 / ZOOM_STEP);
  const fit = () => {
    viewerMove();
    fitView();
  };
  // By `dx` and `dy` on the screen
  const panBy = (dx: number, dy: number) => {
    if (behavior.current && selection.current) {
      const { zoom: k } = viewport.current;
      viewerMove();
      behavior.current.translateBy(selection.current, dx / k, dy / k);
    }
  };
  // By `delta` of the flow, as a drag on the minimap does
  const panFlowBy = (delta: Point) => {
    const { x, y, zoom: k } = viewport.current;
    viewerMove();
    setViewport({ x: x - delta.x * k, y: y - delta.y * k, zoom: k });
  };

  // The pane's keys: the arrows pan, and + and - zoom. With Ctrl, ⌘ or Alt, a key is the
  // browser's, such as its zoom or Back
  const onPaneKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || withBrowserModifier(event)) {
      return;
    }
    const pan = KEY_PANS[event.key];
    if (pan) {
      panBy(...pan);
    } else if (event.key === '+' || event.key === '=') {
      zoomIn();
    } else if (event.key === '-' || event.key === '_') {
      zoomOut();
    } else {
      return;
    }
    event.preventDefault();
  };

  return { zoomIn, zoomOut, zoomTo, fit, panFlowBy, onPaneKeyDown };
}
