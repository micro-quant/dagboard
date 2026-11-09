// @vitest-environment jsdom
// A searchable select shows "No results" in its list when its search matches nothing, and says it
// to a screen reader from a status region beside the field.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider, type SelectProps } from '@mantine/core';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { SearchableSelect } from './SearchableSelect.tsx';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no matchMedia, which Mantine reads for the color scheme and the breakpoints
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
  // nor scrollIntoView, which the arrow keys call on the option they reach
  Element.prototype.scrollIntoView ??= () => {};
  // nor ResizeObserver, which a select's scroll area reads
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

const ZONES = [
  { group: 'Europe', items: [{ value: 'Europe/Paris', label: 'Paris' }, { value: 'Europe/Rome', label: 'Rome' }] },
  { group: 'America', items: [{ value: 'America/Lima', label: 'Lima' }] },
];

function field(props: Partial<SelectProps> = {}) {
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <MantineProvider>
        <SearchableSelect label="Zone" data={ZONES} comboboxProps={{ withinPortal: false }} {...props} />
      </MantineProvider>
    )
  );
  const input = container.querySelector('input:not([type="hidden"])') as HTMLInputElement;
  act(() => {
    input.focus();
    input.click();
  });
  return { container, input };
}

function type(input: HTMLInputElement, text: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const status = (container: HTMLElement) =>
  container.querySelector('[data-testid="searchable-select-status"]')?.textContent;
const listbox = (container: HTMLElement) => container.querySelector('[role="listbox"]');

describe('a searchable select', () => {
  it('says No results, in its list and to a screen reader, when the search matches nothing', () => {
    const { container, input } = field();
    expect(status(container)).toBe('');
    type(input, 'zzz');
    expect(container.querySelectorAll('[role="option"]')).toHaveLength(0);
    expect(listbox(container)?.textContent).toBe('No results');
    expect(status(container)).toBe('No results');
    type(input, 'ro');
    // The group the search leaves empty goes, heading and all
    expect(listbox(container)?.textContent).toBe('EuropeRome');
    expect(status(container)).toBe('');
  });

  it('is silent once its list closes', () => {
    const { container, input } = field();
    type(input, 'zzz');
    expect(status(container)).toBe('No results');
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
    });
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(status(container)).toBe('');
  });

  it('shows and says its own message for nothing found', () => {
    const { container, input } = field({ nothingFoundMessage: 'No options found' });
    type(input, 'zzz');
    expect(listbox(container)?.textContent).toBe('No options found');
    expect(status(container)).toBe('No options found');
  });

  it('follows its own filter', () => {
    // A filter that finds an option by its value too
    const { container, input } = field({
      filter: ({ options, search }) =>
        options.map((group) =>
          'group' in group
            ? { ...group, items: group.items.filter((item) => item.value.toLowerCase().includes(search.toLowerCase())) }
            : group
        ),
    });
    type(input, 'europe');
    expect(container.querySelectorAll('[role="option"]')).toHaveLength(2);
    expect(status(container)).toBe('');
  });

  it("is silent when the field shows the chosen option's label", () => {
    const { container, input } = field({ defaultValue: 'Europe/Rome' });
    type(input, 'Rome');
    expect(status(container)).toBe('');
  });
});
