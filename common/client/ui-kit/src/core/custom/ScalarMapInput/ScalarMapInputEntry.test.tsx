// @vitest-environment jsdom
// A dict's entry, which shows no label of its own, names its key and value fields by the entry's
// place, so that a screen reader says which entry's key or value it is.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { MantineEmotionProvider } from '@mantine/emotion';
import type { ScalarMapValueTypes } from '@microquant/model/dashboards/types/LatestWidgetConfig';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { ScalarMapInputEntry } from './ScalarMapInputEntry.tsx';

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
  // jsdom has no matchMedia, which Mantine reads for the color scheme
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
  // Mantine's Autocomplete measures its dropdown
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

it.each<[ScalarMapValueTypes, string | number | boolean]>([
  ['str', 'Technology'],
  ['float', 0.5],
  ['int', 3],
  ['bool', true],
])("names a %s entry's key and value fields by the entry's place", (valueType, value) => {
  act(() =>
    root.render(
      <MantineProvider>
        <MantineEmotionProvider>
          <ScalarMapInputEntry
            entry={{ key: 'sector', value }}
            entryIdx={1}
            handleEntryChange={() => {}}
            handleRemoveEntry={() => {}}
            disableKeys={false}
            disableValues={false}
            allowRemoveEntry
            valueSuggestions={[]}
            valueType={valueType}
            readOnly={false}
          />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );

  const names = [...container.querySelectorAll('input')].map((input) =>
    input.getAttribute('aria-label')
  );
  expect(names).toEqual(['Key 2', 'Value 2']);
});

it("shows a bytes entry's base64, and keeps it an Any, with its type, as it's typed", () => {
  const handleEntryChange = vi.fn();
  act(() =>
    root.render(
      <MantineProvider>
        <MantineEmotionProvider>
          <ScalarMapInputEntry
            entry={{ key: 'logo', value: { typeRef: 'image/png', value: 'aGk=' } }}
            entryIdx={0}
            handleEntryChange={handleEntryChange}
            handleRemoveEntry={() => {}}
            valueSuggestions={[]}
            valueType="bytes"
            readOnly={false}
          />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );

  const field = container.querySelector<HTMLInputElement>('input[aria-label="Value 1"]')!;
  expect(field.value).toBe('aGk=');
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      field,
      'aGVsbG8='
    );
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(handleEntryChange).toHaveBeenLastCalledWith({
    entryIdx: 0,
    keyOrValue: 'value',
    newData: { typeRef: 'image/png', value: 'aGVsbG8=' },
  });
});
