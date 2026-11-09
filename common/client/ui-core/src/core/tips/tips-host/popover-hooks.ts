// The tip popover's effects outside it: the phone sheet's height, which lifts the page's
// floating controls above it, and Esc on the window.
import { useEffect, useState } from 'react';

import { TIP_SHEET_HEIGHT } from '../useTipPlacement.ts';

/**
 * On a phone, the sheet's height, which lifts what floats at the screen's bottom above it, as
 * edit mode's +, which would otherwise cover its buttons. Measured once the portal draws it, through
 * the ref this returns.
 */
export function useSheetHeight(narrow: boolean) {
  const [sheet, setSheet] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!narrow || !sheet) return;
    const root = document.documentElement.style;
    const measure = () => root.setProperty(TIP_SHEET_HEIGHT, `${sheet.offsetHeight}px`);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(sheet);
    return () => {
      observer?.disconnect();
      root.removeProperty(TIP_SHEET_HEIGHT);
    };
  }, [narrow, sheet]);
  return setSheet;
}

/** Esc with nothing focused closes it too, since it doesn't take the focus */
export function useCloseOnEscape(onClose: () => void) {
  useEffect(() => {
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      const focused = document.activeElement;
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        (focused === null || focused === document.body)
      )
        onClose();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);
}
