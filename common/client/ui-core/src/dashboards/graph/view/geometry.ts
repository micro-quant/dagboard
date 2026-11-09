// Our own graph view's geometry: its viewport, the rectangles of the flow, and
// points on the screen and in the flow. It fits and zooms as React Flow 11 does, by its formulas,
// so the view shows the graph as React Flow's did.

/** Where the flow's origin is on the pane, and how far it's zoomed */
export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The graph's zoom range: to 200 %, which the zoom bar's menu offers */
export const MIN_ZOOM = 0.2;
export const MAX_ZOOM = 2;
/** The most that fitting zooms in, as DashboardGraph's range gave React Flow */
export const FIT_MAX_ZOOM = 1.2;
/** The share of the graph's size that fitView leaves around it: React Flow's default */
export const FIT_PADDING = 0.1;

/** The background's lines' gap, at a zoom of 1, which a dragged box's top left snaps to */
export const LINE_GAP = 24;

/** Snaps a position of the flow to the background's lines */
export const snap = (value: number) => Math.round(value / LINE_GAP) * LINE_GAP;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** The smallest rectangle around `rects`, or an empty one at the origin */
export function boundsOf(rects: Rect[]): Rect {
  if (rects.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const left = Math.min(...rects.map((rect) => rect.x));
  const top = Math.min(...rects.map((rect) => rect.y));
  const right = Math.max(...rects.map((rect) => rect.x + rect.width));
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * The viewport that shows `bounds` in the middle of a pane `width` by `height`, with `padding` of
 * its size around it, at a zoom within the range: React Flow 11's getViewportForBounds
 */
export function viewportForBounds(
  bounds: Rect,
  width: number,
  height: number,
  minZoom = MIN_ZOOM,
  maxZoom = FIT_MAX_ZOOM,
  padding = FIT_PADDING
): Viewport {
  const xZoom = width / (bounds.width * (1 + padding));
  const yZoom = height / (bounds.height * (1 + padding));
  const zoom = clamp(Math.min(xZoom, yZoom), minZoom, maxZoom);
  return {
    x: width / 2 - (bounds.x + bounds.width / 2) * zoom,
    y: height / 2 - (bounds.y + bounds.height / 2) * zoom,
    zoom,
  };
}

/** The point of the flow under `point` on the screen, on a pane whose top left is at `origin` */
export function screenToFlow(
  point: Point,
  origin: Point,
  viewport: Viewport
): Point {
  return {
    x: (point.x - origin.x - viewport.x) / viewport.zoom,
    y: (point.y - origin.y - viewport.y) / viewport.zoom,
  };
}

/** The rectangle of the flow that a pane `width` by `height` shows */
export function visibleRect(
  viewport: Viewport,
  width: number,
  height: number
): Rect {
  return {
    x: -viewport.x / viewport.zoom,
    y: -viewport.y / viewport.zoom,
    width: width / viewport.zoom,
    height: height / viewport.zoom,
  };
}

/**
 * The viewport, at the same zoom, that brings `rect` into a pane `width` by `height`, `margin` in
 * from its edges, moved no more than that takes, or to the rectangle's start where it's longer than
 * the room, as the split's linked selection scrolls a box into view
 */
export function panToShow(
  rect: Rect,
  viewport: Viewport,
  width: number,
  height: number,
  margin: number
): Viewport {
  const { x, y, zoom } = viewport;
  const shift = (start: number, length: number, room: number) => {
    const end = start + length;
    if (start < margin || length > room - 2 * margin) {
      return margin - start;
    }
    return end > room - margin ? room - margin - end : 0;
  };
  return {
    x: x + shift(rect.x * zoom + x, rect.width * zoom, width),
    y: y + shift(rect.y * zoom + y, rect.height * zoom, height),
    zoom,
  };
}

/** Whether two viewports are the same */
export function sameViewport(a: Viewport, b: Viewport): boolean {
  return a.x === b.x && a.y === b.y && a.zoom === b.zoom;
}
