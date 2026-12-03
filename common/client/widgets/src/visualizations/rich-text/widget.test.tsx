// @vitest-environment jsdom
// jsdom provides the browser globals that React, Mantine and ProseMirror read.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import type { Editor } from '@tiptap/react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RichTextVizWidgetProps } from './config.ts';
import RichTextWidget from './widget.tsx';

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

/** Draws the widget with this rich text, and gives the editor's document element. */
function draw(value: string): HTMLElement & { editor: Editor } {
  act(() =>
    root.render(
      <MantineProvider>
        <RichTextWidget
          label=""
          disabled={false}
          required={false}
          settings={{ CSS: '' } as RichTextVizWidgetProps['settings']}
          inputs={{ '': value }}
          outputs={{}}
          onWidgetUpdate={() => {}}
        />
      </MantineProvider>
    )
  );
  return container.querySelector('.ProseMirror')!;
}

const VALUE =
  '<h2>Quarterly results</h2><p>Sales rose in the <strong>third</strong> quarter.</p>';

describe('RichTextWidget', () => {
  it('shows its heading and paragraph', () => {
    const shown = draw(VALUE);
    expect(shown.querySelector('h2')?.textContent).toBe('Quarterly results');
    expect(shown.querySelector('p')?.textContent).toBe(
      'Sales rose in the third quarter.'
    );
    expect(shown.querySelector('p strong')?.textContent).toBe('third');
  });

  it('is read-only, with no toolbar', () => {
    const shown = draw(VALUE);
    expect(shown.getAttribute('contenteditable')).toBe('false');
    expect(shown.editor.isEditable).toBe(false);
    expect(container.querySelector('[aria-label="Bold"]')).toBeNull();
  });
});
