import { useRouter, type ParsedLocation } from '@tanstack/react-router';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** How many history entries a memory keeps, the least recently kept going first. */
const KEPT_ENTRIES = 50;

/** The key the router gave a history entry, else its address, which an entry made outside the router has. */
const entryKey = (location: Pick<ParsedLocation, 'state' | 'href'>): string =>
  location.state.__TSR_key ?? location.state.key ?? location.href;

/**
 * What a page keeps for each entry of the browser's history it showed, by the entry's key: Back
 * and Forward come back to the same entry, and so to what the page kept there, while a new visit,
 * even to the same address, is a new entry that starts with nothing. It's held in memory, so a
 * reload or another tab starts afresh.
 */
export function historyEntryMemory<T>() {
  const kept = new Map<string, T>();
  return {
    get: (key: string): T | undefined => kept.get(key),
    set: (key: string, value: T) => {
      kept.delete(key);
      kept.set(key, value);
      if (kept.size > KEPT_ENTRIES) {
        kept.delete(kept.keys().next().value!);
      }
    },
  };
}

/**
 * The key of the history entry that the page showed as it mounted. It stays the page's own while the
 * page shows, even once a navigation away has begun.
 */
export function useHistoryEntryKey(): string {
  const router = useRouter();
  const [key] = useState(() => entryKey(router.history.location));
  return key;
}

const scrolls = historyEntryMemory<number>();

/** How long a page's content may take to grow tall enough to scroll back where it was. */
const RESTORE_FRAMES = 60;

/**
 * Keeps how far `viewport`, the scroll area of a page's own, is scrolled in each history entry, and
 * scrolls it back there when Back or Forward shows that entry again, once `ready`, as the page's
 * content shows. The router restores only the window's scroll, which a page in a scroll area of its
 * own doesn't move. A new visit starts at the top.
 */
export function useScrollKeptOnBack(
  viewport: RefObject<HTMLElement | null>,
  ready: boolean
) {
  const key = useHistoryEntryKey();
  // Whether the page is where it was, or the user has scrolled it since
  const done = useRef(false);

  useEffect(() => {
    const element = viewport.current;
    if (element === null) {
      return;
    }
    const keep = () => scrolls.set(key, element.scrollTop);
    element.addEventListener('scroll', keep, { passive: true });
    return () => element.removeEventListener('scroll', keep);
  }, [viewport, key]);

  // Before the browser paints the page at the top
  useLayoutEffect(() => {
    const element = viewport.current;
    const top = scrolls.get(key);
    if (!ready || done.current || element === null) {
      return;
    }
    if (top === undefined) {
      done.current = true;
      return;
    }
    // Content that's still growing, such as cards laid out or pictures loading, takes a few
    // frames to be tall enough; the user's own scroll ends the wait
    let frames = 0;
    let frame = 0;
    const end = () => {
      done.current = true;
      cancelAnimationFrame(frame);
    };
    const scroll = () => {
      element.scrollTop = top;
      if (Math.abs(element.scrollTop - top) < 1 || ++frames > RESTORE_FRAMES) {
        done.current = true;
      } else {
        frame = requestAnimationFrame(scroll);
      }
    };
    scroll();
    const userScroll = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
    for (const type of userScroll) {
      element.addEventListener(type, end, { passive: true });
    }
    return () => {
      cancelAnimationFrame(frame);
      for (const type of userScroll) {
        element.removeEventListener(type, end);
      }
    };
  }, [ready, viewport, key]);
}
