import { useEffect, useRef } from 'react';

import { refocusIfLost } from '../../../core/utils/menu-focus.ts';

// What Tab stops on in a dialog, in the page's order
const TABBABLE = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * Put in a dialog's content, it gives the dialog the focus as the content shows, if the focus has
 * fallen to the page: to its `data-autofocus` control, else its first control, as Mantine does
 * when a dialog opens. The app's dialogs share one Mantine Modal that swaps its content, so a
 * picker that opens the editor of the brick picked never opens a dialog: the picked button goes,
 * the focus falls to the page, a screen reader hears nothing of the editor, and Tab goes through
 * the page behind it before it reaches the dialog. Opened afresh, the dialog takes the focus
 * itself, and nothing here moves it.
 */
export function FocusInDialog() {
  const marker = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const dialog = marker.current?.closest<HTMLElement>('[role="dialog"]');
    if (!dialog) return;
    // Stopped as the content goes, which may be before the check ends
    return refocusIfLost(() => [
      dialog.querySelector<HTMLElement>('[data-autofocus]'),
      ...dialog.querySelectorAll<HTMLElement>(TABBABLE),
      dialog,
    ]);
  }, []);

  return <span ref={marker} hidden />;
}
