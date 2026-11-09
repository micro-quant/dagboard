import { useEffect, useRef } from 'react';

/**
 * Gives a busy button back the keyboard focus that the browser took from it, once the work is
 * done: the ref goes on the button, or on an element that holds the buttons of the same work.
 *
 * Mantine's Button is disabled while it's `loading`, and Chrome moves the focus from a button as it
 * turns disabled, to the page: the focus ring goes, a screen reader loses its place, and Enter or
 * Space does nothing once the work is done. Once `busy` turns false, the button takes the focus
 * back, unless the focus went somewhere else on the page meanwhile, or the button is gone.
 */
export function useBusyFocus<T extends HTMLElement = HTMLButtonElement>(
  busy: boolean
) {
  const ref = useRef<T>(null);
  // The button the browser took the focus from as it turned disabled
  const dropped = useRef<HTMLElement | null>(null);

  // On the document, so that the ref's element may come later than the hook, as a dialog's
  // content does, which Mantine's portal renders once it has mounted
  useEffect(() => {
    const within = (target: EventTarget | null): target is HTMLElement =>
      target instanceof HTMLElement && ref.current?.contains(target) === true;
    // The focus leaves as the button turns disabled, during React's commit, before any effect
    const onFocusOut = (event: FocusEvent) => {
      if (within(event.target) && event.target.matches(':disabled')) {
        dropped.current = event.target;
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      if (within(event.target)) {
        dropped.current = null;
      }
    };
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, []);

  useEffect(() => {
    const button = dropped.current;
    if (busy || !button) return;
    dropped.current = null;
    const active = document.activeElement;
    if (
      button.isConnected &&
      !button.matches(':disabled') &&
      (active === null || active === document.body)
    ) {
      button.focus({ preventScroll: true });
    }
  }, [busy]);

  return ref;
}
