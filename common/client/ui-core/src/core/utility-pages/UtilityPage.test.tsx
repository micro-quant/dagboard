// @vitest-environment jsdom
// The frame of the not-found, error and refused pages scrolls itself, since the app's page doesn't
// scroll: its buttons stay in reach on a window shorter than its content.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import UtilityPage from './UtilityPage.tsx';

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
});

describe('UtilityPage', () => {
  it('takes the height of the pane it shows in, at most the window’s, and scrolls what is taller', () => {
    act(() =>
      root.render(
        <MantineProvider>
          <UtilityPage data-testid="frame">
            <button type="button">Go home</button>
          </UtilityPage>
        </MantineProvider>,
      ),
    );

    const frame = container.querySelector<HTMLElement>('[data-testid="frame"]');
    expect(frame?.style.height).toBe('100%');
    expect(frame?.style.maxHeight).toBe('100vh');
    expect(frame?.style.overflowY).toBe('auto');
    expect(frame?.textContent).toBe('Go home');
  });
});
