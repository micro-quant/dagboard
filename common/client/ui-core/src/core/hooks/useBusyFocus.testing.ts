// For tests of a busy button's focus in jsdom, which doesn't take the focus from an element as it
// turns disabled, as Chrome does.
import { act } from 'react';

let blurring: MutationObserver | undefined;

/**
 * From now until `stopBlurring`, blurs the focused element as it turns disabled, as Chrome does to
 * a busy button and jsdom doesn't, so that the focus falls to the page. Returns a count of the
 * elements it blurred so far, so that a test knows the button was busy.
 */
export function blurWhenDisabled(): () => number {
  let blurred = 0;
  blurring?.disconnect();
  blurring = new MutationObserver((records) => {
    for (const { target } of records) {
      if (
        target === document.activeElement &&
        (target as HTMLElement).matches(':disabled')
      ) {
        blurred += 1;
        // jsdom won't blur a disabled element: the focus moves to one that then goes
        const away = document.body.appendChild(
          document.createElement('button')
        );
        away.focus();
        away.remove();
      }
    }
  });
  blurring.observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ['disabled'],
  });
  return () => blurred;
}

/** Stops what `blurWhenDisabled` started. */
export function stopBlurring() {
  blurring?.disconnect();
  blurring = undefined;
}

/** Focuses `element`, as the keyboard does before Enter or Space presses it. */
export function focusFromKeyboard(element: HTMLElement) {
  act(() => element.focus());
}
