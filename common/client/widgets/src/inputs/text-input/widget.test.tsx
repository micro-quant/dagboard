// @vitest-environment jsdom
// jsdom provides the browser globals that React and Mantine read.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { COMMON_DEBOUNCE } from '@microquant/ui-kit/core/utils/constants.ts';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TextInputWidgetProps } from './config.ts';
import TextInputWidget from './widget.tsx';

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

/** Draws a Text Input with this output, as an input panel does, and calls `onWidgetUpdate` with what it sends. */
function draw(
  value: string,
  onWidgetUpdate: TextInputWidgetProps['onWidgetUpdate']
) {
  act(() =>
    root.render(
      <MantineProvider>
        <TextInputWidget
          label="name"
          disabled={false}
          required={false}
          settings={{ CSS: '' }}
          inputs={{}}
          outputs={{ '': value }}
          onWidgetUpdate={onWidgetUpdate}
        />
      </MantineProvider>
    )
  );
}

const textInput = () => container.querySelector<HTMLInputElement>('input')!;

/** Changes the text to `text`, as a keystroke does. */
function key(text: string) {
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value'
  )!.set!;
  act(() => {
    setValue.call(textInput(), text);
    textInput().dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('the Text Input', () => {
  it('sends the whole text once, after the typing has paused for the debounce', () => {
    const onWidgetUpdate = vi.fn();
    draw('', onWidgetUpdate);

    // Keystrokes closer together than the debounce
    for (const text of ['h', 'he', 'hel', 'hell', 'hello']) {
      key(text);
      act(() => vi.advanceTimersByTime(COMMON_DEBOUNCE / 2));
    }
    expect(textInput().value).toBe('hello');
    expect(onWidgetUpdate).not.toHaveBeenCalled();

    // The last keystroke was COMMON_DEBOUNCE / 2 ago
    act(() => vi.advanceTimersByTime(COMMON_DEBOUNCE / 2 - 1));
    expect(onWidgetUpdate).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(1));
    expect(onWidgetUpdate).toHaveBeenCalledTimes(1);
    expect(onWidgetUpdate).toHaveBeenCalledWith({ '': 'hello' });

    act(() => vi.advanceTimersByTime(10 * COMMON_DEBOUNCE));
    expect(onWidgetUpdate).toHaveBeenCalledTimes(1);
  });

  it('shows an output changed from outside, and sends nothing back', () => {
    const onWidgetUpdate = vi.fn();
    draw('typed', onWidgetUpdate);
    expect(textInput().value).toBe('typed');

    // Such as the dagboard's default value restored
    draw('restored', onWidgetUpdate);
    expect(textInput().value).toBe('restored');

    act(() => vi.advanceTimersByTime(10 * COMMON_DEBOUNCE));
    expect(textInput().value).toBe('restored');
    expect(onWidgetUpdate).not.toHaveBeenCalled();
  });
});
