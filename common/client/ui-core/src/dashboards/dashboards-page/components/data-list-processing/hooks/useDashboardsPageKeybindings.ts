import { useEffect, useMemo } from 'react';
import type { DashboardSearchData } from '@microquant/model/dashboards/types/DashboardSearchData';
import { withBrowserModifier } from '@microquant/ui-kit/core/utils/browser-keys.ts';

import { OVER_THE_PAGE } from '../../../../toolbar/useFullView.ts';
import type { GroupedDBMDNode } from '../utils/DBMD-list-processing-utils.ts';

// The pages whose type-to-search is on now
let typingPages = 0;

/**
 * Whether the page open takes the letters typed on it into its search, as the Dagboards page does:
 * a page's key, such as the Make key's N, leaves them to it.
 */
export const typesToSearch = (): boolean => typingPages > 0;

/**
 * Whether a key types one character, as it would in the search box: punctuation, accented and
 * non-Latin letters too. Not a shortcut, nor a key an input method is still composing.
 * AltGr, which types characters such as @ on many layouts, reports Ctrl and Alt as well.
 */
function typesACharacter(e: KeyboardEvent): boolean {
  if (e.isComposing || e.keyCode === 229) return false;
  // One code point, so not a named key such as Tab or F1
  if ([...e.key].length !== 1) return false;
  const altGraph = e.getModifierState?.('AltGraph') ?? false;
  return !e.metaKey && (altGraph || (!e.ctrlKey && !e.altKey));
}

/** The arrow keys, which move the focus between the dagboards' cards. */
const ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const;
type Arrow = (typeof ARROWS)[number];

const isArrow = (key: string): key is Arrow =>
  (ARROWS as readonly string[]).includes(key);

/** Each list's dagboards, at the list's index, as the page shows them in lists of cards. */
function cardsOfEachList(processed: GroupedDBMDNode[]): DashboardSearchData[][] {
  const lists: DashboardSearchData[][] = [];
  function walk(nodes: GroupedDBMDNode[]) {
    for (const n of nodes) {
      if (n.type === 'leaf') {
        lists[n.leafIndex] = n.items;
      } else {
        walk(n.children);
      }
    }
  }
  walk(processed);
  return lists;
}

/** Whether the focus is in an input, a text area or an editable element, which keys type into. */
function typesInAField(active: HTMLElement | null): boolean {
  return (
    active !== null &&
    (active.tagName === 'INPUT' ||
      active.tagName === 'TEXTAREA' ||
      active.isContentEditable)
  );
}

/** A card's place: its list's index and its own index in the list. */
interface CardPlace {
  list: number;
  card: number;
}

/**
 * The card an arrow key moves to from the card at `{ list, card }`. Left and Right move along its
 * list, and wrap around it; Up and Down move to the first card of the list before or after, and wrap
 * around the lists.
 * Undefined for Left or Right where the page has no such list.
 */
function nextCard(
  key: Arrow,
  { list, card }: CardPlace,
  lists: readonly DashboardSearchData[][]
): CardPlace | undefined {
  switch (key) {
    case 'ArrowLeft': {
      const count = lists[list]?.length;
      if (count === undefined) return undefined;
      return { list, card: card > 0 ? card - 1 : count - 1 };
    }
    case 'ArrowRight': {
      const count = lists[list]?.length;
      if (count === undefined) return undefined;
      return { list, card: card < count - 1 ? card + 1 : 0 };
    }
    case 'ArrowUp':
      return { list: list > 0 ? list - 1 : lists.length - 1, card: 0 };
    case 'ArrowDown':
      return { list: list < lists.length - 1 ? list + 1 : 0, card: 0 };
  }
}

/** Moves the focus from the dagboard's card `active` to the card the arrow key moves to. */
function focusNextCard(
  key: Arrow,
  e: KeyboardEvent,
  active: HTMLElement | null,
  lists: readonly DashboardSearchData[][]
): void {
  // With Ctrl, ⌘ or Alt, an arrow is the browser's Back or Forward
  if (!active?.classList.contains('dashboard-card') || withBrowserModifier(e)) return;
  e.preventDefault();

  const from = {
    list: Number(active.dataset.listIndex),
    card: Number(active.dataset.cardIndex),
  };
  if (isNaN(from.list) || isNaN(from.card)) return;
  const to = nextCard(key, from, lists);
  if (to === undefined) return;
  const sel = `[data-list-index="${to.list}"][data-card-index="${to.card}"]`;
  document.querySelector<HTMLElement>(sel)?.focus();
}

export function useDashboardsPageKeybindings(
  processed: GroupedDBMDNode[],
  searchTerm: string,
  onSearchChange: (value: string) => void
): void {
  const leafItems = useMemo(() => cardsOfEachList(processed), [processed]);

  useEffect(() => {
    typingPages += 1;
    return () => {
      typingPages -= 1;
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Not a key another handler took, nor one typed in a dialog, a menu or a list over the page,
      // such as the Escape that closes it
      if (e.defaultPrevented || document.querySelector(OVER_THE_PAGE) !== null) {
        return;
      }
      const active = document.activeElement as HTMLElement | null;

      // Escape clears the search, from its box too, so it comes before the check for a field
      if (e.key === 'Escape') {
        if (searchTerm) {
          onSearchChange('');
        }
        return;
      }
      if (typesInAField(active)) return;

      if (e.key === 'Backspace') {
        onSearchChange(searchTerm.slice(0, -1));
        return;
      }
      if (isArrow(e.key)) {
        focusNextCard(e.key, e, active, leafItems);
        return;
      }
      // Space presses a focused button, such as a tag's chip, rather than typing
      if (e.key === ' ' && active?.tagName === 'BUTTON') return;
      if (typesACharacter(e)) {
        onSearchChange(searchTerm + e.key);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [leafItems, searchTerm, onSearchChange]);
}
