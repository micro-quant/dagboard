// @vitest-environment jsdom
// The new dagboard's edit mode, which a phone's screen, having none, doesn't open it in.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { NARROW } from '../../core/layouts/main-layout/drawers/drawer-store.ts';
import { newDagboardEditMode } from './edit-offered.ts';

const matchMedia = window.matchMedia;

/** A screen whose width matches the shell's narrow query, a phone's, or not. */
function screen(phone: boolean) {
  window.matchMedia = vi.fn((query: string) => ({
    matches: phone && query === NARROW,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

describe('newDagboardEditMode', () => {
  afterEach(() => {
    window.matchMedia = matchMedia;
  });

  it("opens a new dagboard in the layout's edit mode on a wider screen", () => {
    screen(false);
    expect(newDagboardEditMode()).toBe('layout');
  });

  it("opens a new dagboard to view on a phone's screen, which has no edit mode", () => {
    screen(true);
    expect(newDagboardEditMode()).toBeUndefined();
  });
});
