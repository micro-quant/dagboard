// @vitest-environment jsdom
// A map's Remove entry goes with its entry, so where the focus goes then: the focus that would fall
// to the page stays among the map's controls, where a screen reader keeps its place.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { MantineEmotionProvider } from '@mantine/emotion';
import type { ScalarMap } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { createRoot, type Root } from 'react-dom/client';
import { VirtuosoMockContext } from 'react-virtuoso';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { MultiMapInput } from '../MultiMapInput.tsx';
import { ScalarMapInput } from './ScalarMapInput.tsx';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  // jsdom has no matchMedia, which Mantine reads for the color scheme and the breakpoints
  window.matchMedia = vi.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  globalThis.ResizeObserver = vi.fn(
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  ) as unknown as typeof ResizeObserver;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const removes = () => [
  ...container.querySelectorAll<HTMLElement>('button[aria-label="Remove entry"]'),
];
const add = () =>
  container.querySelector<HTMLElement>('button[aria-label="Add new entry"]');
// The key fields' values, in their order
const keys = () =>
  [...container.querySelectorAll<HTMLInputElement>('input[aria-label^="Key"]')].map(
    (input) => input.value
  );

const removeFromKeyboard = (button: HTMLElement) =>
  act(() => {
    button.focus();
    button.click();
  });

it.each([
  ['scalar map', ScalarMapInput, [['a', 'x'], ['b', 'y'], ['c', 'z']]],
  ['multi-map', MultiMapInput, [['a', ['x']], ['b', ['y']], ['c', ['z']]]],
])(
  "keeps the focus among the %s's controls as an entry's Remove entry goes with it",
  (_, Map, value) => {
    act(() =>
      root.render(
        <MantineProvider>
          <MantineEmotionProvider>
            {/* The map's list draws the entries that fit its box, which jsdom's would leave none of */}
            <VirtuosoMockContext.Provider value={{ viewportHeight: 300, itemHeight: 40 }}>
              <Map label="weights" value={value as ScalarMap} onChange={() => {}} />
            </VirtuosoMockContext.Provider>
          </MantineEmotionProvider>
        </MantineProvider>
      )
    );
    expect(keys()).toEqual(['a', 'b', 'c']);

    // An earlier entry's stays, for the entry that moves into its place
    removeFromKeyboard(removes()[0]!);
    expect(keys()).toEqual(['b', 'c']);
    expect(document.activeElement).toBe(removes()[0]);

    // The last entry's goes, so the focus goes to the entry now last
    removeFromKeyboard(removes()[1]!);
    expect(keys()).toEqual(['b']);
    expect(document.activeElement).toBe(removes()[0]);

    // And with none left, to Add new entry
    removeFromKeyboard(removes()[0]!);
    expect(removes()).toHaveLength(0);
    expect(document.activeElement).toBe(add());
  }
);
