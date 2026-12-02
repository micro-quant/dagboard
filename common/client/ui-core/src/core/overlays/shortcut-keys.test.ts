// The Keyboard shortcuts page's keys and groups: each key as this computer names it, with ⌘ as Ctrl
// and Alt as Option where a Mac's keyboard differs, the shortcuts grouped by where they work, and
// the filter, which finds them by the words of what they do or their keys.
import { describe, expect, it } from 'vitest';

import { matches, PAGE_SHORTCUTS, shortcutGroups } from './KeyboardShortcutsModal.tsx';
import { isMac, shortcutKeys } from './shortcut-keys.ts';

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

describe("a shortcut's keys", () => {
  it('are ⌘ on a Mac or an iPad and Ctrl elsewhere', () => {
    expect(shortcutKeys('⌘ + S', MAC)).toEqual(['⌘', 'S']);
    expect(shortcutKeys('⌘ + S', IPAD)).toEqual(['⌘', 'S']);
    expect(shortcutKeys('⌘ + S', WINDOWS)).toEqual(['Ctrl', 'S']);
    expect(isMac(IPAD)).toBe(true);
    expect(isMac(WINDOWS)).toBe(false);
  });

  it("are Option on a Mac where elsewhere they're Alt, and otherwise as written", () => {
    expect(shortcutKeys('Alt + F1', MAC)).toEqual(['Option', 'F1']);
    expect(shortcutKeys('Alt + F1', WINDOWS)).toEqual(['Alt', 'F1']);
    // A Mac's Control key, as the code editor's Tab key takes it there
    expect(shortcutKeys('Ctrl + Shift + M', MAC)).toEqual(['Ctrl', 'Shift', 'M']);
    expect(shortcutKeys('N', WINDOWS)).toEqual(['N']);
  });
});

describe('the groups of shortcuts', () => {
  const rows = (groups: ReturnType<typeof shortcutGroups>) => groups.map(({ id, rows }) => [id, rows.map(({ action }) => action)]);

  it("put each shortcut in the group of each place it works, in the page's order, and the code editor's keys last", () => {
    const groups = rows(shortcutGroups(PAGE_SHORTCUTS));
    expect(groups.slice(0, -1)).toEqual([
      ['dagboards', ['Save', 'Revert', 'Next tab']],
      ['editor', ['Save', 'Run']],
    ]);
    expect(groups.at(-1)![0]).toBe('code-editor');
    expect(groups.at(-1)![1]).toContain('Turn word wrap on or off');
  });

  it("group an edition's shortcuts that name no place by where they say they work, after the places'", () => {
    const groups = shortcutGroups([
      { pages: 'All', shortcut: '⌘ + K', action: 'Search', description: 'Opens Search.' },
      ...PAGE_SHORTCUTS,
      { pages: 'All', shortcut: 'N', action: 'Make', description: 'Opens Make.' },
    ]);
    expect(rows(groups).slice(0, -1)).toEqual([
      ['dagboards', ['Save', 'Revert', 'Next tab']],
      ['editor', ['Save', 'Run']],
      ['pages:All', ['Search', 'Make']],
    ]);
    expect(groups[2]!.title).toBe('All');
  });
});

describe('the filter', () => {
  const run = PAGE_SHORTCUTS.find(({ action }) => action === 'Run')!;

  it('finds a shortcut by each word of the query, in what it does, its line or its keys', () => {
    expect(matches(run, '')).toBe(true);
    expect(matches(run, 'RUN')).toBe(true);
    expect(matches(run, 'brick inputs')).toBe(true);
    expect(matches(run, 'brick dagboard')).toBe(false);
    // Its keys as written and as this computer names them
    expect(matches(run, '⌘')).toBe(true);
    expect(matches(run, 'ctrl')).toBe(true);
    expect(matches({ shortcut: 'F8', action: 'Go to the next problem in the code' }, 'f8')).toBe(true);
  });
});
