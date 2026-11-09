// @vitest-environment jsdom
// A box's error, as the run details and View Data show it
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NodeError } from './NodeDataOutputs.tsx';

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

describe("a box's error", () => {
  it('wraps a word longer than the panel is wide, so that a narrow window or large text cuts none of it off', () => {
    const msg = '`microquant/examples/logs.error_rate` is from the `microquant/examples` library';
    act(() =>
      root.render(
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <NodeError error={{ code: 'COMPUTATION_ERROR', msg }} />
          </MantineEmotionProvider>
        </MantineProvider>
      )
    );
    const message = [...container.querySelectorAll<HTMLElement>('p')].find((p) =>
      p.textContent?.startsWith('Error COMPUTATION_ERROR: ')
    )!;
    expect(message.textContent).toBe(`Error COMPUTATION_ERROR: ${msg}`);
    expect(message.style.overflowWrap).toBe('anywhere');
  });
});
