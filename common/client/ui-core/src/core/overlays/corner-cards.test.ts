// @vitest-environment jsdom
// The notifications at the bottom keep clear of the tallest card at the bottom right, with a gap,
// as each card shows, changes size and goes, and those at the bottom right keep clear of the
// controls floating there while they show.
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  CORNER_CARDS_HEIGHT,
  CORNER_CONTROLS_CLEARANCE,
  cornerCard,
  cornerControl,
} from './corner-cards.ts';

// The observers of the cards, which the test calls as a card changes size
const observers: (() => void)[] = [];
vi.stubGlobal(
  'ResizeObserver',
  class {
    constructor(callback: () => void) {
      observers.push(callback);
    }
    observe() {}
    disconnect() {}
  }
);

/** A card of `height` px, as the browser lays it out. */
function card(height: number) {
  const element = document.createElement('div');
  const box = { height };
  element.getBoundingClientRect = () => ({ height: box.height }) as DOMRect;
  return { element, resize: (to: number) => (box.height = to) };
}

const kept = () =>
  document.documentElement.style.getPropertyValue(CORNER_CARDS_HEIGHT);

afterEach(() => {
  observers.length = 0;
});

describe('the cards at the bottom right', () => {
  it('lift the notifications above the tallest one while they show', () => {
    const exporting = card(60);
    const folder = card(180);
    const goneExporting = cornerCard(exporting.element)!;
    expect(kept()).toBe('72px');
    const goneFolder = cornerCard(folder.element)!;
    expect(kept()).toBe('192px');

    folder.resize(100);
    observers[1]!();
    expect(kept()).toBe('112px');

    goneFolder();
    expect(kept()).toBe('72px');
    goneExporting();
    expect(kept()).toBe('0px');
  });

  it("keep nothing clear while they're empty", () => {
    const gone = cornerCard(card(0).element)!;
    expect(kept()).toBe('0px');
    gone();
    expect(cornerCard(null)).toBeUndefined();
  });
});

describe('the controls floating at the bottom right', () => {
  const clear = () =>
    document.documentElement.style.getPropertyValue(CORNER_CONTROLS_CLEARANCE);

  it('keep the notifications above the space each needs while it shows, and nothing once all are gone', () => {
    expect(clear()).toBe('');
    const goneAdd = cornerControl('76px');
    expect(clear()).toBe('76px');
    const goneOther = cornerControl('120px');
    expect(clear()).toBe('max(76px, 120px)');
    goneAdd();
    expect(clear()).toBe('120px');
    goneOther();
    expect(clear()).toBe('');
  });
});
