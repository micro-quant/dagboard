// @vitest-environment jsdom
// jsdom provides the browser globals that React and Mantine read.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { MantineEmotionProvider } from '@mantine/emotion';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PeriodInputWidgetProps } from './config.ts';
import PeriodInputWidget from './widget.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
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
  // the unit's select measures its dropdown, which jsdom has no observer for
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
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Outputs = PeriodInputWidgetProps['outputs'];

/** Draws the Period Input as an input panel does, keeping the outputs it sends. */
function draw(period: string | null, required = false) {
  const sent: Outputs[] = [];
  act(() =>
    root.render(
      <MantineProvider>
        <MantineEmotionProvider>
          <PeriodInputWidget
            label="Window"
            disabled={false}
            required={required}
            settings={{ CSS: '' }}
            inputs={{}}
            outputs={{ '': period }}
            onWidgetUpdate={(outputs) => sent.push(outputs)}
          />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
  return sent;
}

const numberInput = () => container.querySelector<HTMLInputElement>('input')!;

/** Presses a key in the number input, then lets the debounced update go. */
async function press(key: string) {
  act(() => {
    numberInput().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
  await act(async () => vi.advanceTimersByTime(1_000));
}

/** Types `text` in the number input, as a person replaces what it holds. */
async function type(text: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setValue.call(numberInput(), text);
    numberInput().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => vi.advanceTimersByTime(1_000));
}

describe('the Period Input', () => {
  it('steps the number up and sends the period', async () => {
    const sent = draw('1D');
    expect(numberInput().value).toBe('1');
    await press('ArrowUp');
    expect(numberInput().value).toBe('2');
    expect(sent).toEqual([{ '': '2D' }]);
  });

  it("doesn't step below 1, so it never sends an empty period", async () => {
    const sent = draw('1D');
    await press('ArrowDown');
    await press('ArrowDown');
    expect(numberInput().value).toBe('1');
    expect(sent).toEqual([]);
    expect(container.textContent).not.toMatch(/Must be/);
  });

  it("doesn't take a negative or zero number typed", async () => {
    const sent = draw('2D');
    await type('-3');
    await type('0');
    expect(sent.map((outputs) => outputs[''])).not.toContain(null);
    expect(numberInput().value).not.toMatch(/^-|^0$/);
  });

  it("says so when it holds a period it can't send, such as a saved 0D", async () => {
    const sent = draw('0D');
    await act(async () => vi.advanceTimersByTime(1_000));
    expect(container.textContent).toContain('Must be a whole number of at least 1');
    expect(sent).toEqual([{ '': null }]);
  });

  it('points both fields at its error, and names the unit after the period', async () => {
    draw('0D');
    await act(async () => vi.advanceTimersByTime(1_000));
    const [number, unit] = container.querySelectorAll('input');
    const error = [...container.querySelectorAll('p')].find((p) =>
      p.textContent?.startsWith('Must be')
    )!;
    expect(error.id).not.toBe('');
    expect(number!.getAttribute('aria-describedby')).toBe(error.id);
    expect(unit!.getAttribute('aria-describedby')).toBe(error.id);
    expect(number!.getAttribute('aria-invalid')).toBe('true');
    expect(unit!.getAttribute('aria-invalid')).toBe('true');
    expect(unit!.getAttribute('aria-label')).toBe('Window unit');
  });

  it('marks both fields required when it is, and describes them by nothing while it holds a period', () => {
    draw(null, true);
    const [number, unit] = container.querySelectorAll('input');
    expect(number!.required).toBe(true);
    expect(unit!.required).toBe(true);
    const error = [...container.querySelectorAll('p')].find(
      (p) => p.textContent === 'This field is required'
    )!;
    expect(unit!.getAttribute('aria-describedby')).toBe(error.id);

    draw('3W', true);
    expect(container.textContent).not.toContain('This field is required');
    for (const input of container.querySelectorAll('input')) {
      expect(input.hasAttribute('aria-describedby')).toBe(false);
    }
  });
});
