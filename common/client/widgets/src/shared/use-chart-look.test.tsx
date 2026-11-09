// @vitest-environment jsdom
// jsdom provides the browser globals that React and Mantine read.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useChartLook, type ChartLook } from './chart-theme.ts';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

// Answers each media query: reduced motion as `reduce` says, every other one with no match
function stubMedia(reduce: boolean) {
  window.matchMedia = vi.fn((query: string) => ({
    matches: reduce && query.includes('prefers-reduced-motion: reduce'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

// The look a chart gets on its first render
function firstLook(): ChartLook {
  const looks: ChartLook[] = [];
  function Probe() {
    looks.push(useChartLook());
    return null;
  }
  act(() =>
    root.render(
      <MantineProvider>
        <Probe />
      </MantineProvider>
    )
  );
  return looks[0]!;
}

describe('useChartLook', () => {
  it('animates the charts on screen', () => {
    stubMedia(false);
    expect(firstLook().animation).toBe(true);
  });

  it('draws the charts still from their first render while the system asks to reduce motion', () => {
    stubMedia(true);
    expect(firstLook().animation).toBe(false);
  });
});
