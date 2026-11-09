// @vitest-environment jsdom
// A map's or a table's error shows under the whole input, whose fields have wrappers of their own:
// the map's group, and the table with the header that opens it, are described by that error.
import { act, forwardRef, type ReactNode } from 'react';
import { MantineProvider } from '@mantine/core';
import { MantineEmotionProvider } from '@mantine/emotion';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { CustomTableCreatorInput } from './CustomTableCreator/CustomTableCreatorInput.tsx';
import { MultiMapInput } from './MultiMapInput.tsx';
import { ScalarMapInput } from './ScalarMapInput/ScalarMapInput.tsx';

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
  // The table and the map's list draw the rows that fit their box, which jsdom's would leave none of
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ width: 800, height: 600 })
  );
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

const draw = (input: ReactNode) =>
  act(() =>
    root.render(
      <MantineProvider>
        <MantineEmotionProvider>{input}</MantineEmotionProvider>
      </MantineProvider>
    )
  );

/** The text of the elements `element`'s aria-describedby names, or null when it names none. */
const description = (element: Element | null) => {
  const ids = element?.getAttribute('aria-describedby');
  return ids
    ? ids
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent)
        .join(' ')
    : null;
};

it.each([
  ['scalar map', ScalarMapInput],
  ['multi-map', MultiMapInput],
])("describes the %s's group by the map's error, and by nothing without one", (_, Map) => {
  const map = (error?: ReactNode) => (
    <Map
      label="weights"
      value={[['a', 'x']]}
      onChange={() => {}}
      error={error}
    />
  );
  draw(map('Weights must add up to 1'));
  const group = container.querySelector('fieldset');
  expect(description(group)).toBe('Weights must add up to 1');

  draw(map());
  expect(container.querySelector('fieldset')?.hasAttribute('aria-describedby')).toBe(false);

  // An error that only marks the input shows no text to point at
  draw(map(true));
  expect(container.querySelector('fieldset')?.hasAttribute('aria-describedby')).toBe(false);
});

it("describes the table, and its header, by the table's error, and by nothing without one", () => {
  const table = (error?: ReactNode) => (
    <CustomTableCreatorInput
      label="prices"
      columns={[
        { id: 'id', name: 'id', dataType: 'str', isIndex: true },
        { id: 'value', name: 'value', dataType: 'float' },
      ]}
      data={[
        { id: 'a', value: 1 },
        { id: 'a', value: 2 },
      ]}
      onDataChange={() => {}}
      onColumnsChange={() => {}}
      error={error}
    />
  );
  const message = 'Duplicate index values found in rows: 1, 2.';
  draw(table(message));
  const header = container.querySelector('.mantine-Accordion-control');
  expect(description(container.querySelector('table'))).toBe(message);
  expect(description(header)).toBe(message);

  draw(table());
  expect(container.querySelector('table')?.hasAttribute('aria-describedby')).toBe(false);
  expect(
    container.querySelector('.mantine-Accordion-control')?.hasAttribute('aria-describedby')
  ).toBe(false);
});
