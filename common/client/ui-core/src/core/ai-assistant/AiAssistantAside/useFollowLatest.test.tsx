// @vitest-environment jsdom
// The assistant panel follows its latest message: it scrolls down smoothly, or at once where the
// system asks for reduced motion, as the browser animates a smooth scroll either way.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useFollowLatest } from './useFollowLatest.ts';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
let viewport: HTMLDivElement | null;
const scrollTo = vi.fn();
const current = {} as ReturnType<typeof useFollowLatest>;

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

// A conversation taller than its viewport, scrolled to its top, which jsdom doesn't lay out
function Conversation({ messages }: { messages: string[] }) {
  Object.assign(current, useFollowLatest(messages, undefined));
  return (
    <div
      ref={(element) => {
        viewport = element;
        current.scrollAreaViewport.current = element;
        if (element) {
          Object.defineProperty(element, 'scrollHeight', {
            value: 500,
            configurable: true,
          });
          Object.defineProperty(element, 'clientHeight', {
            value: 100,
            configurable: true,
          });
          element.scrollTo = scrollTo;
        }
      }}
    />
  );
}

beforeEach(() => {
  scrollTo.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(messages: string[]) {
  act(() => root.render(<Conversation messages={messages} />));
}

describe('useFollowLatest', () => {
  it('scrolls smoothly to a new message, and to the bottom when asked', () => {
    preferReducedMotion(false);
    render(['hi']);
    scrollTo.mockClear();

    render(['hi', 'hello']);
    act(() => current.scrollToBottom());

    expect(viewport).not.toBeNull();
    expect(scrollTo.mock.calls).toEqual([
      [{ top: 500, behavior: 'smooth' }],
      [{ top: 500, behavior: 'smooth' }],
    ]);
  });

  it('scrolls at once where the system asks for reduced motion', () => {
    preferReducedMotion(true);
    render(['hi']);
    scrollTo.mockClear();

    render(['hi', 'hello']);
    act(() => current.scrollToBottom());

    expect(scrollTo.mock.calls).toEqual([
      [{ top: 500, behavior: 'auto' }],
      [{ top: 500, behavior: 'auto' }],
    ]);
  });
});
