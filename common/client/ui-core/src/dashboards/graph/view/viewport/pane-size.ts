// The size of the graph view's pane, which the view fits the graph in.

export interface PaneSize {
  width: number;
  height: number;
}

/**
 * Calls `resized` with the pane's size now, and again each time it changes, until the returned
 * call. Without `ResizeObserver`, it calls it only once, and returns nothing.
 */
export function observePaneSize(
  element: HTMLElement,
  resized: (width: number, height: number) => void
): (() => void) | undefined {
  const rect = element.getBoundingClientRect();
  resized(rect.width, rect.height);
  if (typeof ResizeObserver === 'undefined') {
    return undefined;
  }
  const observer = new ResizeObserver(([entry]) => {
    if (entry) {
      resized(entry.contentRect.width, entry.contentRect.height);
    }
  });
  observer.observe(element);
  return () => observer.disconnect();
}
