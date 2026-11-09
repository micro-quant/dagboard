// @vitest-environment jsdom
// The buttons inside the fields, which clear a value or download a file, are at least WCAG's
// 24 px pointer target: Mantine's xs and sm ActionIcon and CloseButton are 18 and 22 px, and
// these sit right against their field, so the spacing exception doesn't save them.
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import CustomDate from './CustomDate.tsx';
import CustomDateRange from './CustomDateRange.tsx';
import { CustomFileInput } from './CustomFileInput.tsx';
import { CustomMultiSelect } from './CustomMultiSelect.tsx';
import CustomSelect from './CustomSelect.tsx';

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

/**
 * Renders `field` and returns the Mantine size each of its buttons named in `names` asks for:
 * "default" for none, which is md, 28 px.
 */
function sizes(field: ReactNode, names: string[]): string[] {
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>{field}</MantineEmotionProvider>
      </MantineProvider>
    )
  );
  return names.map((name) => {
    const button = container.querySelector<HTMLElement>(`button[aria-label="${name}"]`);
    expect(button, name).not.toBeNull();
    return button!.dataset.size ?? 'default';
  });
}

const OPTIONS = [
  { value: 'a', label: 'A' },
  { value: 'b', label: 'B' },
];

describe("a field's own buttons", () => {
  it('are the default size, not xs or sm, in a date field', () => {
    expect(
      sizes(<CustomDate value={new Date(Date.UTC(2025, 9, 3))} onChange={() => {}} />, ['Clear date'])
    ).toEqual(['default']);
  });

  it('are the default size in a date range field', () => {
    expect(
      sizes(
        <CustomDateRange
          value={{ fromDate: new Date(Date.UTC(2025, 9, 3)), toDate: new Date(Date.UTC(2025, 9, 9)) }}
          onChange={() => {}}
        />,
        ['Clear date']
      )
    ).toEqual(['default']);
  });

  it('are the default size in a select and a multi-select', () => {
    expect(sizes(<CustomSelect data={OPTIONS} value="a" onChange={() => {}} />, ['Clear value'])).toEqual(['default']);
    act(() => root?.unmount());
    expect(
      sizes(<CustomMultiSelect data={OPTIONS} value={['a']} onChange={() => {}} />, ['Clear value'])
    ).toEqual(['default']);
  });

  it('are the default size in a file field, whose right section holds both', () => {
    const value = { typeRef: 'text/csv', value: btoa('x,y\n1,2\n') };
    expect(
      sizes(<CustomFileInput label="file" value={value} onChange={() => {}} />, ['Download file', 'Clear file'])
    ).toEqual(['default', 'default']);
    const section = document.querySelector<HTMLElement>('.mantine-FileInput-root')!;
    // Two 28 px buttons side by side
    expect(section.outerHTML).toContain('--input-right-section-width: calc(3.75rem');
  });
});
