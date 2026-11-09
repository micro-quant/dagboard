// A menu whose items open dialogs: the item is gone once the menu closes, so a dialog that
// gives the focus back to what had it when it opened would give it to nothing, and the next Tab
// would start again from the top of the page.
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useRef,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';

/**
 * A click handler, for the capture phase of a menu's dropdown, that gives the focus to the menu's
 * target as an item is chosen, before the item's own click opens its dialog, so that the dialog
 * gives the focus back to the target when it closes. The target is a ref, or a function that
 * gives it, for a menu of a list, one per row, whose targets a ref of their own each would need.
 */
export function focusTargetOnItem(
  target: RefObject<HTMLElement | null> | (() => HTMLElement | null | undefined)
) {
  return (event: MouseEvent<HTMLElement>) => {
    const item = (event.target as Element).closest('[data-menu-item]');
    if (item && !item.hasAttribute('data-disabled')) {
      const element = typeof target === 'function' ? target() : target.current;
      element?.focus({ preventScroll: true });
    }
  };
}

// How long after an item goes the focus may still fall from it, as a closing dialog unmounts after
// its transition, and how often that is checked
const LOST_WITHIN = 1000;
const CHECK_EVERY = 50;

// Where the focus is lost: on the page itself
const onPage = (focused: Element | null) =>
  focused === null || focused === document.body;

/**
 * Gives the focus to the first of `candidates()` that takes it, if within the next second the
 * focus falls to the page itself, or to where `lost` says it's lost. A menu or a dialog gives the
 * focus back to the control that opened it, so when its item removes that control, the focus falls
 * to the page, where a screen reader loses its place. It gives the function that stops the check,
 * which a component that owns it calls as it unmounts: see `useFocusChecks`.
 */
export function refocusIfLost(
  candidates: () => (HTMLElement | null | undefined)[],
  lost: (focused: Element | null) => boolean = onPage
): () => void {
  const until = Date.now() + LOST_WITHIN;
  const timer = window.setInterval(() => {
    const focused = document.activeElement;
    if (lost(focused)) {
      window.clearInterval(timer);
      // A hidden or disabled one doesn't take it
      candidates().find((candidate) => {
        candidate?.focus();
        return candidate != null && document.activeElement === candidate;
      });
    } else if (Date.now() >= until) {
      window.clearInterval(timer);
    }
  }, CHECK_EVERY);
  return () => window.clearInterval(timer);
}

/**
 * Where the focus goes once `control`, one of the page's controls that `selector` matches, goes
 * with the item it acts on. Read before the item is removed, it gives the function that lists those
 * controls still on the page as it's called: the ones after `control` first, then the ones before
 * it, the nearest first. It's undefined when `control` isn't one of them.
 */
export function placesAfterGoing(
  control: Element | null | undefined,
  selector: string
): (() => HTMLElement[]) | undefined {
  const all = [...document.querySelectorAll<HTMLElement>(selector)];
  const at = all.indexOf(control as HTMLElement);
  if (at === -1) {
    return undefined;
  }
  const left = (some: HTMLElement[]) => some.filter((one) => one.isConnected);
  return () => [...left(all.slice(at + 1)), ...left(all.slice(0, at)).reverse()];
}

/**
 * Keeps the focus in its place as `control`, one of the page's controls that `selector` matches,
 * goes with the item it acts on: called before the item is removed, it gives the focus that falls
 * to the page to the next of those controls still there, else the one before, else to `last()`.
 * It does nothing when `control`, the one with the focus as a rule, isn't one of them. Like
 * `refocusIfLost`, it gives the function that stops the check.
 */
export function keepFocusInPlace(
  control: Element | null | undefined,
  selector: string,
  last: () => HTMLElement | null | undefined = () => null
): () => void {
  const places = placesAfterGoing(control, selector);
  if (!places) {
    return () => {};
  }
  return refocusIfLost(() => [...places(), last()]);
}

/** Starts a check, such as `refocusIfLost`, that a component owns, which stops it as it unmounts. */
export type KeepFocus = (check: () => () => void) => void;

/**
 * Starts the checks above for a component, and stops those still running as it unmounts, so none
 * outlives the page, or a test's document. A check asked for once it has unmounted, as a save
 * finishes after the page has gone, doesn't start. The component must stay while its checks run:
 * one whose control goes with what the check is for uses `useLastingFocusChecks`.
 */
export function useFocusChecks(): KeepFocus {
  const running = useRef<(() => void)[] | null>(null);
  useEffect(() => {
    const checks: (() => void)[] = [];
    running.current = checks;
    return () => {
      running.current = null;
      checks.splice(0).forEach((stop) => stop());
    };
  }, []);
  return useCallback((check) => {
    running.current?.push(check());
  }, []);
}

const LastingChecks = createContext<KeepFocus | null>(null);

/**
 * Owns the checks of the controls in it that go with what they remove, as a widget's ⋯ goes with
 * the widget, and stops them as it unmounts. The page that holds them puts it round them.
 */
export function FocusChecksOwner({ children }: { children: ReactNode }) {
  return createElement(
    LastingChecks.Provider,
    { value: useFocusChecks() },
    children
  );
}

/**
 * Starts the checks of a component that may go before they end, as the control that starts one
 * goes with what it removes: the nearest `FocusChecksOwner` owns them, else the component itself.
 */
export function useLastingFocusChecks(): KeepFocus {
  const owner = useContext(LastingChecks);
  const own = useFocusChecks();
  return owner ?? own;
}
