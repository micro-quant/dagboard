// @vitest-environment jsdom
// Whether a dagboard opens with Graph on: never on a phone's screen, where a dagboard is only
// read, whatever the viewer last chose on a wider one.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { NARROW } from '../layouts/main-layout/drawers/drawer-store.ts';
import { GRAPH_SHOWN_KEY, openingGraphShown } from './useLayoutStore.ts';

const matchMedia = window.matchMedia;

/** A screen whose width matches the shell's narrow query, a phone's, or the split's, a wider one's. */
function screen(phone: boolean) {
  window.matchMedia = vi.fn((query: string) => ({
    matches: phone ? query === NARROW : query !== NARROW,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

describe('openingGraphShown', () => {
  afterEach(() => {
    window.matchMedia = matchMedia;
    localStorage.clear();
  });

  it("opens with Graph as the viewer last left it on a wider screen", () => {
    screen(false);
    localStorage.setItem(GRAPH_SHOWN_KEY, 'false');
    expect(openingGraphShown()).toBe(false);
    localStorage.setItem(GRAPH_SHOWN_KEY, 'true');
    expect(openingGraphShown()).toBe(true);
  });

  it("opens with Graph off on a phone's screen, though the viewer last left it on", () => {
    screen(true);
    localStorage.setItem(GRAPH_SHOWN_KEY, 'true');
    expect(openingGraphShown()).toBe(false);
  });
});
