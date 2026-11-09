import {
  useEffect,
  useLayoutEffect,
  useRef,
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';

import { findAnchor } from '../../../core/tips/anchors.ts';
import {
  refocusIfLost,
  useLastingFocusChecks,
} from '../../../core/utils/menu-focus.ts';
import { buttonsOf, focusAnchor, leavesPopover, tabTarget } from './popover-focus.ts';

// A button was picked from inside a popover, whose focus the popover keeps as its step changes,
// and the next popover keeps as it takes the place of this one, as Start's and Next's do: the
// offer, each step and the end are popovers of their own, so this is shared between them
let keepsFocus = false;

// How long a popover that's gone waits for one in its place to take the focus
const HANDOVER_MS = 100;

/**
 * Gives the focus to the next popover that shows, on its last button, as Start does to the first
 * step's: for the tutorial that the user asked for from somewhere else, such as Learn more, whose
 * item is gone with the page it was on, so the focus would be on the page, with the card last in
 * its Tab order.
 */
export function focusNextPopover() {
  keepsFocus = true;
}

// Where the focus goes once a popover with no anchor, such as the end's, is gone with it, where
// the control it came from is gone too: the toolbar's Edit, else its More, which the user goes on
// from
const TOOLBAR = ['dagboard-toolbar-edit', 'dagboard-toolbar-more'];

/**
 * The popover's focus. Tab goes round its buttons, as a tip's do, and from its last button, or
 * Shift+Tab from its first, on to the control it points at, its `anchor`, which the step asks the
 * user to use: a popover the focus can't leave would make a step that needs the page undoable
 * from the keyboard. Escape goes to the anchor too, and leaves the popover as it is. Once a button
 * picked from inside it is gone, as Back's on the first step, the focus stays in it, on its last
 * button, or in the popover that takes its place; once the popover itself goes, as Not now and
 * End tutorial make it, on its anchor, rather than on the page. A popover with no anchor, as the
 * end's, has nothing to point at: Escape closes it with `onEscape`, where it has one, as a tip's
 * does, and the focus goes back to where it came from, else to the toolbar. Its handlers go on the
 * popover.
 */
export function usePopoverFocus(
  popover: RefObject<HTMLDivElement | null>,
  anchor?: string,
  onEscape?: () => void
): {
  onClickCapture: () => void;
  onFocusCapture: (event: FocusEvent<HTMLDivElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
} {
  // ** local state ** //
  // The control the focus came from into the popover, which a popover with no anchor gives it
  // back to
  const cameFrom = useRef<HTMLElement | null>(null);
  // The popover goes before its check ends, so the page owns it
  const keepFocus = useLastingFocusChecks();

  // ** effects ** //
  useLayoutEffect(() => {
    // Not before it shows, beside its anchor once that's measured
    if (!keepsFocus || !popover.current) return;
    keepsFocus = false;
    if (popover.current?.contains(document.activeElement)) return;
    buttonsOf(popover.current).at(-1)?.focus();
  });

  // Gone with the focus in it, and no popover in its place: the focus goes to its anchor. A
  // popover that takes its place shows within a render or two, and has taken the focus by then.
  useEffect(
    () => () => {
      if (!keepsFocus) return;
      window.setTimeout(() => {
        if (!keepsFocus) return;
        keepsFocus = false;
        if (anchor !== undefined) {
          keepFocus(() => refocusIfLost(() => [findAnchor(anchor)]));
        } else {
          const from = cameFrom.current;
          keepFocus(() =>
            refocusIfLost(() => [
              from?.isConnected ? from : null,
              ...TOOLBAR.map((control) => findAnchor(control)),
            ])
          );
        }
      }, HANDOVER_MS);
    },
    [anchor, keepFocus]
  );

  // ** handlers ** //
  const onClickCapture = () => {
    keepsFocus = !!popover.current?.contains(document.activeElement);
  };

  const onFocusCapture = (event: FocusEvent<HTMLDivElement>) => {
    const from = event.relatedTarget;
    if (from instanceof HTMLElement && !popover.current?.contains(from)) {
      cameFrom.current = from;
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = anchor === undefined ? null : findAnchor(anchor);
    if (event.key === 'Escape') {
      if (focusAnchor(target)) {
        event.preventDefault();
        // Not on to a dialog under it, such as the brick picker, which Escape closes
        event.stopPropagation();
      } else if (anchor === undefined && onEscape) {
        event.preventDefault();
        event.stopPropagation();
        keepsFocus = !!popover.current?.contains(document.activeElement);
        onEscape();
      }
      return;
    }
    if (event.key !== 'Tab') return;
    const buttons = buttonsOf(popover.current);
    if (buttons.length === 0) return;
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    if (
      leavesPopover(at, buttons.length, event.shiftKey) &&
      focusAnchor(target)
    ) {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    buttons[tabTarget(at, buttons.length, event.shiftKey)]!.focus();
  };

  return { onClickCapture, onFocusCapture, onKeyDown };
}
