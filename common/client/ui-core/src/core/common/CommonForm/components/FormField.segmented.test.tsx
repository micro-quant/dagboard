// @vitest-environment jsdom
// A segmented-control field: its label, shown above it, names its radio group, and its error,
// shown below it, describes the group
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
  // The segmented control measures its segments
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

describe("a segmented-control field", () => {
  it('is a radio group named by its label', () => {
    const field = {
      name: 'align',
      label: 'Alignment',
      type: 'segmentedControl',
      container: 'scalar',
      options: [
        { value: 'left', label: 'Left' },
        { value: 'right', label: 'Right' },
      ],
    } as FormVariable;
    act(() =>
      root.render(
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <FormField field={field} value="left" onChange={() => {}} />
          </MantineEmotionProvider>
        </MantineProvider>
      )
    );
    const group = container.querySelector('[role="radiogroup"]');
    expect(group).not.toBeNull();
    const label = document.getElementById(
      group!.getAttribute('aria-labelledby') ?? ''
    );
    expect(label?.textContent).toContain('Alignment');
  });

  it('is described by its error, and invalid, while it has one', () => {
    const field = {
      name: 'align',
      label: 'Alignment',
      type: 'segmentedControl',
      container: 'scalar',
      options: [{ value: 'left', label: 'Left' }],
    } as FormVariable;
    const draw = (error?: string) =>
      act(() =>
        root.render(
          <MantineProvider stylesTransform={emotionTransform}>
            <MantineEmotionProvider>
              <FormField field={field} value="left" error={error} onChange={() => {}} />
            </MantineEmotionProvider>
          </MantineProvider>
        )
      );
    draw('Pick an alignment');
    const group = container.querySelector('[role="radiogroup"]')!;
    const error = document.getElementById(group.getAttribute('aria-describedby') ?? '');
    expect(error?.textContent).toBe('Pick an alignment');
    expect(group.getAttribute('aria-invalid')).toBe('true');

    draw(undefined);
    expect(group.hasAttribute('aria-describedby')).toBe(false);
    expect(group.hasAttribute('aria-invalid')).toBe(false);
  });
});
