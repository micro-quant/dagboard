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

export function useDashboardsPageKeybindings(
  processed: GroupedDBMDNode[],
  searchTerm: string,
  onSearchChange: (value: string) => void
): void {
  const leafItems = useMemo<DashboardSearchData[][]>(() => {
    const arr: DashboardSearchData[][] = [];
    function walk(nodes: GroupedDBMDNode[]) {
      for (const n of nodes) {
        if (n.type === 'leaf') {
          arr[n.leafIndex] = n.items;
        } else {
          walk(n.children);
        }
      }
    }
    walk(processed);
    return arr;
  }, [processed]);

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

      if (e.key === 'Escape') {
        // handle escape before excluding inputs (so the user can still use escape to clear search if the input is focused)
        if (searchTerm) {
          onSearchChange('');
        }
        return;
      }

      // ignore hotkeys when typing into inputs/textareas/contenteditable
      if (
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.isContentEditable)
      ) {
        return;
      }

      switch (e.key) {
        case 'Escape':
          return;

        case 'Backspace':
          onSearchChange(searchTerm.slice(0, -1));
          return;

        case 'ArrowLeft':
        case 'ArrowRight':
        case 'ArrowUp':
        case 'ArrowDown': {
          // With Ctrl, ⌘ or Alt, an arrow is the browser's Back or Forward
          if (!active?.classList.contains('dashboard-card') || withBrowserModifier(e)) return;
          e.preventDefault();

          const totalLists = leafItems.length;
          const listIndex = Number(active.dataset.listIndex);
          const cardIndex = Number(active.dataset.cardIndex);
          if (isNaN(listIndex) || isNaN(cardIndex)) return;

          let newListIndex = listIndex;
          let newCardIndex = cardIndex;

          switch (e.key) {
            case 'ArrowLeft': {
              const count = leafItems[listIndex]?.length;
              if (count === undefined) return;
              newCardIndex = cardIndex > 0 ? cardIndex - 1 : count - 1;
              break;
            }
            case 'ArrowRight': {
              const count = leafItems[listIndex]?.length;
              if (count === undefined) return;
              newCardIndex = cardIndex < count - 1 ? cardIndex + 1 : 0;
              break;
            }
            case 'ArrowUp':
              newListIndex = listIndex > 0 ? listIndex - 1 : totalLists - 1;
              newCardIndex = 0;
              break;
            case 'ArrowDown':
              newListIndex = listIndex < totalLists - 1 ? listIndex + 1 : 0;
              newCardIndex = 0;
              break;
          }

          const sel = `[data-list-index="${newListIndex}"][data-card-index="${newCardIndex}"]`;
          document.querySelector<HTMLElement>(sel)?.focus();
          return;
        }

        default:
          // Space presses a focused button, such as a tag's chip, rather than typing
          if (e.key === ' ' && active?.tagName === 'BUTTON') return;
          if (typesACharacter(e)) {
            onSearchChange(searchTerm + e.key);
          }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [leafItems, searchTerm, onSearchChange]);
}
