// How the graph editor fits the view for the error banner's Show in graph: when it fits again,
// and how wide the room it fits the boxes in is, beside the run details' panel.
import type { ViewBox } from '../view-types.ts';

/** The least room beside the run details that Show in graph fits the view in, else it fits the pane */
export const SHOWN_MIN_ROOM = 320;

/**
 * The sizes of the boxes Show in graph fits and of the pane, in one string, which changes as any
 * of them does, so that the view fits again
 */
export function shownSizes(
  fit: number[] | undefined,
  byId: ReadonlyMap<string, ViewBox>,
  pane: { width: number; height: number }
): string {
  return [
    ...(fit ?? []).map((id) => {
      const rect = byId.get(`${id}`)?.rect;
      return `${rect?.width}x${rect?.height}`;
    }),
    `${pane.width}x${pane.height}`,
  ].join(' ');
}

/**
 * The width Show in graph fits the boxes in: the pane's, less what the run details' panel covers
 * of it at the window's right while it's open, unless that leaves less than `SHOWN_MIN_ROOM`
 */
export function shownFitWidth(
  paneWidth: number,
  paneRect: Pick<DOMRect, 'left' | 'right'> | undefined,
  inspecting: boolean,
  windowWidth: number,
  panelWidth: number
): number {
  const left = windowWidth - Math.min(panelWidth, windowWidth);
  const covered =
    inspecting && paneRect
      ? Math.max(0, paneRect.right - Math.max(paneRect.left, left))
      : 0;
  const room = paneWidth - covered;
  return room >= SHOWN_MIN_ROOM ? room : paneWidth;
}
