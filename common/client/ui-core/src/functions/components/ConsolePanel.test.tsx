// @vitest-environment jsdom
// The brick page's console scrolls to its newest line as lines come: smoothly, or at once where
// the system asks for reduced motion, as the browser animates a smooth scroll either way.
import { act, forwardRef, type ReactNode } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ConsoleLog } from './BrickConsole.tsx';
import { ConsolePanel } from './ConsolePanel.tsx';

// The page's resizable panel, as the scrolling element its ref gives, without the panel group
vi.mock('@microquant/ui-kit/core/common/resizable-panels/Panel.tsx', () => ({
  default: forwardRef<HTMLDivElement, { children: ReactNode }>(
    function Panel({ children }, ref) {
      return <div ref={ref}>{children}</div>;
    }
  ),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
const scrollTo = vi.fn();
const { scrollTo: ownScrollTo } = Element.prototype;

// The system's reduce motion setting, as Mantine's useReducedMotion reads it
function preferReducedMotion(reduce: boolean) {
  window.matchMedia = vi.fn((query: string) => ({
    matches: reduce && query === '(prefers-reduced-motion: reduce)',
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
  scrollTo.mockClear();
  Element.prototype.scrollTo = scrollTo;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  Element.prototype.scrollTo = ownScrollTo;
});

const line = (msg: string): ConsoleLog => ({ msg, type: 'stdout' });

// Renders the console with the lines given, and lets its scroll, which waits a turn, run
async function renderConsole(logs: ConsoleLog[]) {
  act(() =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <ConsolePanel
            logs={logs}
            isRunning={false}
            onClear={vi.fn()}
            onGoTo={vi.fn()}
          />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

describe('ConsolePanel', () => {
  it('scrolls smoothly to a new line', async () => {
    preferReducedMotion(false);
    await renderConsole([line('one')]);
    scrollTo.mockClear();

    await renderConsole([line('one'), line('two')]);

    expect(scrollTo).toHaveBeenCalledWith(
      expect.objectContaining({ behavior: 'smooth' })
    );
  });

  it('scrolls to a new line at once where the system asks for reduced motion', async () => {
    preferReducedMotion(true);
    await renderConsole([line('one')]);
    scrollTo.mockClear();

    await renderConsole([line('one'), line('two')]);

    expect(scrollTo).toHaveBeenCalled();
    expect(scrollTo).not.toHaveBeenCalledWith(
      expect.objectContaining({ behavior: 'smooth' })
    );
    expect(scrollTo).toHaveBeenLastCalledWith(
      expect.objectContaining({ behavior: 'auto' })
    );
  });
});
