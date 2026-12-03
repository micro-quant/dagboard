// @vitest-environment jsdom
// jsdom provides the browser globals that React and Mantine read.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MultiSelectInputWidgetProps } from './config.ts';
import MultiSelectWidget from './widget.tsx';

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
  // jsdom has no scrollIntoView, which the list calls on the option it selects, nor
  // ResizeObserver, which the list's scroll area reads
  Element.prototype.scrollIntoView ??= () => {};
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  // The list opens in a portal on the body
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

type Outputs = MultiSelectInputWidgetProps['outputs'];

/** Draws a Multi Select with these options and selected values, as an input panel does. */
function draw(
  selections: string[],
  outputs: Outputs,
  onWidgetUpdate: (outputs: Outputs) => void = () => {},
  allowNonUnique = false
) {
  act(() =>
    root.render(
      <MantineProvider>
        <MultiSelectWidget
          label="tickers"
          disabled={false}
          required={false}
          settings={{
            'Allow Creation of New Selections': true,
            'Allow Non-Unique Selections': allowNonUnique,
            CSS: '',
          }}
          inputs={{ Selections: selections }}
          outputs={outputs}
          onWidgetUpdate={onWidgetUpdate}
        />
      </MantineProvider>
    )
  );
}

/** Opens the list, as focusing the field does, and gives its options' text in order. */
function openOptions(): HTMLElement[] {
  act(() => container.querySelector('input')!.focus());
  return [...document.querySelectorAll<HTMLElement>('[role="option"]')];
}

const optionText = (options: HTMLElement[]) =>
  options.map((option) => option.textContent);

describe('the Multi Select', () => {
  it('offers the Selections, then the selected values that are not among them, each once', () => {
    draw(['AAPL', 'MSFT', 'GOOG'], { '': ['TSLA', 'MSFT', 'NVDA'] });
    expect(optionText(openOptions())).toEqual([
      'AAPL',
      'MSFT',
      'GOOG',
      'TSLA',
      'NVDA',
    ]);
  });

  it('offers a value selected more than once only once', () => {
    draw(['AAPL', 'MSFT'], { '': ['TSLA', 'TSLA', 'MSFT', 'MSFT'] }, () => {}, true);
    expect(optionText(openOptions())).toEqual(['AAPL', 'MSFT', 'TSLA']);
  });

  it('sends the selected values with the one chosen, and the other outputs as they were', () => {
    const onWidgetUpdate = vi.fn();
    // An output besides the selected values, which a choice leaves as it is
    const outputs = { '': ['MSFT'], other: 'kept' } as Outputs;
    draw(['AAPL', 'MSFT', 'GOOG'], outputs, onWidgetUpdate);

    const goog = openOptions().find((option) => option.textContent === 'GOOG')!;
    act(() => goog.click());

    expect(onWidgetUpdate).toHaveBeenCalledTimes(1);
    expect(onWidgetUpdate).toHaveBeenCalledWith({
      '': ['MSFT', 'GOOG'],
      other: 'kept',
    });
  });

  it('sends the selected values without one chosen again', () => {
    const onWidgetUpdate = vi.fn();
    draw(['AAPL', 'MSFT', 'GOOG'], { '': ['MSFT', 'GOOG'] }, onWidgetUpdate);

    const msft = openOptions().find((option) => option.textContent === 'MSFT')!;
    act(() => msft.click());

    expect(onWidgetUpdate).toHaveBeenCalledWith({ '': ['GOOG'] });
  });
});
