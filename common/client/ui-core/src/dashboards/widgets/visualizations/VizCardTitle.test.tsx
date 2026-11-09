// @vitest-environment jsdom
// A Viz Brick card's title: one line on a dagboard with nothing of the next line under it, the full
// title on hover and as the heading's name, and the whole title in a report.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { VizCardTitle } from './VizCardTitle.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LABEL = 'Market value of the selection, colored by unrealized PnL';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  // Mantine reads the color scheme with matchMedia, which jsdom lacks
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
});

const heading = (clamped: boolean) => {
  act(() =>
    root.render(
      <MantineProvider>
        <VizCardTitle label={LABEL} clamped={clamped} />
      </MantineProvider>
    )
  );
  return container.querySelector('h4')!;
};

describe('VizCardTitle', () => {
  it('clamps to one line with no bottom padding, which would show the next line', () => {
    const h = heading(true);
    expect(h.getAttribute('data-line-clamp')).toBe('true');
    expect(h.style.paddingBottom).toBe('');
    expect(h.style.marginBottom).not.toBe('');
  });

  it('gives the full title on hover and as its accessible name', () => {
    const h = heading(true);
    expect(h.title).toBe(LABEL);
    expect(h.textContent).toBe(LABEL);
  });

  it('shows the whole title in a report, with no clamp or tooltip', () => {
    const h = heading(false);
    expect(h.hasAttribute('data-line-clamp')).toBe(false);
    expect(h.hasAttribute('title')).toBe(false);
    expect(h.textContent).toBe(LABEL);
  });

  it("carries the id that names the widget's table", () => {
    act(() =>
      root.render(
        <MantineProvider>
          <VizCardTitle label={LABEL} id="title-7" clamped />
        </MantineProvider>
      )
    );
    expect(container.querySelector('h4')!.id).toBe('title-7');
  });
});
