// A row's or a column's actions menu goes with the row or column its Delete removes. The menu gives
// the focus back to its button as it closes, which is gone by then, so the focus would fall to the
// page, where the next Tab starts again from the top and a screen reader loses its place. This keeps
// it in the table: on the next row's or column's actions button, else the one before, else the
// toolbar's Add button.
import { useCallback, useEffect, useRef } from 'react';

// How long after the delete the focus may still fall, as the menu closes after its transition, and
// how often that is checked
const LOST_WITHIN = 1000;
const CHECK_EVERY = 50;

// The table's buttons with this name
const named = (table: HTMLElement, label: string) =>
  [...table.querySelectorAll<HTMLElement>('button[aria-label]')].filter(
    (button) => button.getAttribute('aria-label') === label
  );

/**
 * Gives a function to call as a menu's Delete is chosen, before the row or column goes: `table` is
 * the table's box, `menuButton` the name its row's or column's actions buttons share, and `last`
 * the names of the buttons that take the focus when no such button is left, in order. If within the
 * next second the focus falls to the page, it goes to the actions button after the open menu's,
 * else the one before, else the first of `last` that takes it. The checks stop as the table
 * unmounts.
 */
export function useFocusAfterRemoving() {
  const running = useRef(new Set<number>());
  useEffect(() => {
    const timers = running.current;
    return () => {
      timers.forEach((timer) => window.clearInterval(timer));
      timers.clear();
    };
  }, []);

  return useCallback(
    (table: HTMLElement | null, menuButton: string, last: string[]) => {
      if (!table) return;
      const all = named(table, menuButton);
      // The open menu's button, which Mantine marks as expanded
      const at = all.findIndex(
        (button) => button.getAttribute('aria-expanded') === 'true'
      );
      if (at === -1) return;
      const left = (some: HTMLElement[]) =>
        some.filter((button) => button.isConnected);
      const candidates = () => [
        ...left(all.slice(at + 1)),
        ...left(all.slice(0, at)).reverse(),
        ...last.flatMap((label) => named(table, label)),
      ];

      const until = Date.now() + LOST_WITHIN;
      const timer = window.setInterval(() => {
        const focused = document.activeElement;
        if (focused === null || focused === document.body) {
          stop();
          // A disabled one doesn't take it
          candidates().find((candidate) => {
            candidate?.focus();
            return candidate != null && document.activeElement === candidate;
          });
        } else if (Date.now() >= until) {
          stop();
        }
      }, CHECK_EVERY);
      running.current.add(timer);
      function stop() {
        window.clearInterval(timer);
        running.current.delete(timer);
      }
    },
    []
  );
}
