// @vitest-environment jsdom
// The Table Creator draws only the rows and columns in view, so it tells assistive technology the
// whole table's size, and where each drawn row and cell sits in it.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { MantineEmotionProvider } from '@mantine/emotion';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { CustomTableCreator } from './CustomTableCreator.tsx';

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
  // The table draws the rows that fit its box, which jsdom's would leave none of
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

it('states its whole size, and the place of each row and cell it draws', () => {
  const columns = Array.from({ length: 3 }, (_, i) => ({
    id: `c${i}`,
    name: `c${i}`,
    dataType: 'float' as const,
  }));
  const data = Array.from({ length: 300 }, (_, row) =>
    Object.fromEntries(columns.map(({ id }, col) => [id, row * 10 + col]))
  );
  act(() =>
    root.render(
      <MantineProvider>
        <MantineEmotionProvider>
          <CustomTableCreator
            columns={columns}
            data={data}
            onDataChange={() => {}}
            onColumnsChange={() => {}}
            readOnly
          />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );

  const table = container.querySelector('table')!;
  // The header's row and the 300 rows, and the three columns
  expect(table.getAttribute('aria-rowcount')).toBe('301');
  expect(table.getAttribute('aria-colcount')).toBe('3');
  const rows = [...table.querySelectorAll('tr')];
  // Fewer rows drawn than the table has, each numbered by its place in the whole table
  expect(rows.length).toBeLessThan(301);
  expect(rows.map((row) => row.getAttribute('aria-rowindex'))).toEqual(
    rows.map((_, i) => String(i + 1))
  );
  expect(
    [...rows[0]!.querySelectorAll('th')].map((th) => th.getAttribute('aria-colindex'))
  ).toEqual(['1', '2', '3']);
  expect(
    [...rows[1]!.querySelectorAll('td')].map((td) => td.getAttribute('aria-colindex'))
  ).toEqual(['1', '2', '3']);
});
