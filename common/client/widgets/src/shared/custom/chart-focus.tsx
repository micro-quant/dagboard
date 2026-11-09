import { useState, type FocusEvent } from 'react';

/**
 * Moves the focus from an element inside a chart's box to the box itself, such as from the Reset
 * zoom button, which goes as the zoom does: the focus stays on the chart rather than falling to
 * the page, where a screen reader would lose its place. The box takes focus with `tabIndex={-1}`.
 */
export function focusChartBox(box: HTMLElement | null) {
  const focused = document.activeElement;
  if (box && focused !== box && box.contains(focused)) box.focus();
}

/** Whether the browser would show its own focus ring on the element: not after a click. */
export function focusVisible(element: Element) {
  try {
    return element.matches(':focus-visible');
  } catch {
    // An engine without the selector shows every focus, as browsers did before it
    return true;
  }
}

/**
 * Whether a chart's box has the keyboard's focus, which `ChartFocusRing` shows, and the box's
 * handlers that follow it. A click's focus shows no ring, as the browser's own `:focus-visible`.
 */
export function useChartBoxFocus() {
  const [ringed, setRinged] = useState(false);
  return {
    ringed,
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (event.target === event.currentTarget)
        setRinged(focusVisible(event.currentTarget));
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (event.target === event.currentTarget) setRinged(false);
    },
  };
}

/**
 * The ring of a chart's box that has the keyboard's focus: over the chart, which would cover the
 * box's own outline inside it, and inside the box, which its card would clip outside it.
 */
export function ChartFocusRing() {
  return (
    <div
      aria-hidden="true"
      data-chart-focus-ring=""
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 4,
        pointerEvents: 'none',
        borderRadius: 4,
        boxShadow: 'inset 0 0 0 2px var(--mantine-color-anchor, currentColor)',
      }}
    />
  );
}
