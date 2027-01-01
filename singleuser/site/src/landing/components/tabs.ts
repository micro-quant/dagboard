// The tabs pattern, for a list of tabs that shows one panel: the attributes that tie each tab to
// the panel, and the keys that move between tabs. Only the shown tab is in the page's tab order;
// the arrow keys move to the others, and Home and End to the first and last.
import type { KeyboardEvent } from 'react';

const STEPS: Record<string, number | 'first' | 'last'> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
  Home: 'first',
  End: 'last',
};

/** The tab a key moves to from `active`, wrapping round, or undefined for a key that doesn't move. */
export function tabFor(key: string, active: number, count: number): number | undefined {
  const step = STEPS[key];
  if (step === undefined) return undefined;
  if (step === 'first') return 0;
  if (step === 'last') return count - 1;
  return (active + step + count) % count;
}

/** The attributes of tab `i` of the tabs called `name`, and the list's and panel's. */
export function tabs(name: string, active: number, count: number, select: (i: number) => void) {
  const tabId = (i: number) => `${name}-tab-${i}`;
  const panelId = `${name}-panel`;
  return {
    list: {
      role: 'tablist',
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
        const next = tabFor(e.key, active, count);
        if (next === undefined) return;
        e.preventDefault();
        select(next);
        document.getElementById(tabId(next))?.focus();
      },
    },
    tab: (i: number) => ({
      role: 'tab',
      id: tabId(i),
      'aria-selected': i === active,
      'aria-controls': panelId,
      tabIndex: i === active ? 0 : -1,
      onClick: () => select(i),
    }),
    panel: { role: 'tabpanel', id: panelId, 'aria-labelledby': tabId(active) },
  } as const;
}
