// @vitest-environment jsdom
// A report panel's border and page breaks are drawn for the eye only: they're positioned over the
// widgets but come before them in the panel, so screen readers skip them rather than read them out
// of place.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ReportPageMarks } from './OutputPanelComponent.tsx';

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

/** Whether `element` is in the accessibility tree: neither it nor an ancestor is aria-hidden. */
const exposed = (element: Element) => element.closest('[aria-hidden="true"]') === null;

describe("a report panel's page marks", () => {
  it('show a Page Break at each break, hidden from screen readers with the border', () => {
    act(() =>
      root.render(
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <ReportPageMarks breaks={[700, 1400]} />
          </MantineEmotionProvider>
        </MantineProvider>
      )
    );
    const separators = [...container.querySelectorAll('[role="separator"]')];
    expect(separators).toHaveLength(2);
    expect(separators.map((separator) => separator.textContent)).toEqual([
      'Page Break',
      'Page Break',
    ]);
    // The border and the two breaks, beside the styles Emotion adds
    const marks = [...container.children].filter(
      (element) => element.tagName !== 'STYLE'
    );
    expect(marks).toHaveLength(3);
    expect(marks.filter(exposed)).toEqual([]);
  });
});
