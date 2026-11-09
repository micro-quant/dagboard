// @vitest-environment jsdom
// A slider field: its label, shown above it, names its thumb, the element with the slider role,
// and its error, shown below it, describes the thumb
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import type { FormVariable } from '@microquant/ui-kit/core/common/CommonForm/CommonForm.types.ts';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FormField } from './FormField.tsx';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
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
  // The slider measures its track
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

describe('a slider field', () => {
  const field = {
    name: 'size',
    label: 'Size',
    type: 'intSlider',
    container: 'scalar',
    min: 0,
    max: 10,
  } as FormVariable;
  const draw = (error?: string) =>
    act(() =>
      root.render(
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <FormField field={field} value={3} error={error} onChange={() => {}} />
          </MantineEmotionProvider>
        </MantineProvider>
      )
    );
  const byId = (element: Element, attribute: string) =>
    document.getElementById(element.getAttribute(attribute) ?? '');

  it('is named by its label', () => {
    draw();
    const thumb = container.querySelector('[role="slider"]')!;
    expect(byId(thumb, 'aria-labelledby')?.textContent).toContain('Size');
    expect(thumb.hasAttribute('aria-describedby')).toBe(false);
    expect(thumb.hasAttribute('aria-invalid')).toBe(false);
  });

  it('is described by its error, and invalid, while it has one', () => {
    draw('Must be at most 5');
    const thumb = container.querySelector('[role="slider"]')!;
    expect(byId(thumb, 'aria-describedby')?.textContent).toBe('Must be at most 5');
    expect(thumb.getAttribute('aria-invalid')).toBe('true');
  });
});
