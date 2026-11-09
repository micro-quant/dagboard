// @vitest-environment jsdom
// A form's sections: each is a region named by the control that opens it, whatever its name, and
// the controls open and close their own section
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import type { FormVariable } from '@microquant/ui-kit/core/common/CommonForm/CommonForm.types.ts';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { UncontrolledCommonForm } from '../UncontrolledCommonForm.tsx';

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
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const fields = [
  {
    section: 'Margins (inches)',
    label: 'Top',
    name: 'top',
    type: 'float',
    container: 'scalar',
  },
  {
    section: 'Header',
    label: 'Header Left',
    name: 'headerLeft',
    type: 'str',
    container: 'scalar',
  },
] as const satisfies readonly FormVariable[];

function draw(sectionsDefaultClosed: boolean) {
  act(() =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <UncontrolledCommonForm
            fields={fields}
            initialValues={{ top: 0, headerLeft: '' }}
            sectionsDefaultClosed={sectionsDefaultClosed}
          />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
}

/** The section's control, found by its text. */
function controlOf(name: string): HTMLButtonElement {
  const control = [
    ...container.querySelectorAll<HTMLButtonElement>('button[aria-controls]'),
  ].find((button) => button.textContent?.trim() === name);
  expect(control).toBeDefined();
  return control!;
}

/** The text of the elements an attribute's list of ids names, or null for an id that's missing. */
function named(element: Element, attribute: string): (string | null)[] {
  return (element.getAttribute(attribute) ?? '')
    .split(/\s+/)
    .map((id) => document.getElementById(id)?.textContent?.trim() ?? null);
}

describe('a form section whose name has a space', () => {
  it('is a region named by its control, which controls it', () => {
    draw(false);
    for (const name of ['Margins (inches)', 'Header']) {
      const control = controlOf(name);
      const region = document.getElementById(
        control.getAttribute('aria-controls')!
      );
      expect(region?.getAttribute('role')).toBe('region');
      expect(named(region!, 'aria-labelledby')).toEqual([name]);
    }
    const margins = document.getElementById(
      controlOf('Margins (inches)').getAttribute('aria-controls')!
    );
    expect(margins?.querySelector('input')?.closest('[role="region"]')).toBe(
      margins
    );
  });

  it('opens and closes on its control, and only it', () => {
    draw(true);
    expect(controlOf('Margins (inches)').getAttribute('aria-expanded')).toBe(
      'false'
    );
    act(() => controlOf('Margins (inches)').click());
    expect(controlOf('Margins (inches)').getAttribute('aria-expanded')).toBe(
      'true'
    );
    expect(controlOf('Header').getAttribute('aria-expanded')).toBe('false');
    act(() => controlOf('Margins (inches)').click());
    expect(controlOf('Margins (inches)').getAttribute('aria-expanded')).toBe(
      'false'
    );
  });
});
