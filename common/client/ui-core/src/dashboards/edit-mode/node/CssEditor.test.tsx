// @vitest-environment jsdom
// Tab indents in the CSS editor and its dialog ignores Escape, so the editor's name, which a
// screen reader says when it takes the focus, names the key that lets Tab leave it, with the
// key for macOS on a Mac, and its status says when the CSS's problems change.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { CssEditor } from './CssEditor.tsx';

// The options the stand-in editor was last given, and the onMount it was given
const editorView = vi.hoisted(() => ({
  ariaLabel: undefined as string | undefined,
  onMount: undefined as undefined | ((editor: unknown, monaco: unknown) => void),
}));

// Monaco loads from a CDN, so the editor is a stand-in that keeps its options and onMount
vi.mock('@monaco-editor/react', () => ({
  Editor: function Editor({
    options,
    onMount,
  }: {
    options?: { ariaLabel?: string };
    onMount?: (editor: unknown, monaco: unknown) => void;
  }) {
    editorView.ariaLabel = options?.ariaLabel;
    editorView.onMount = onMount;
    return null;
  },
}));

// Monaco's loader is ready at once
vi.mock('../../../functions/components/editor/useMonacoLoader.ts', () => ({
  useMonacoLoader: () => 'ready',
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLElement;

beforeEach(() => {
  // Mantine reads the preferred color scheme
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
  editorView.ariaLabel = undefined;
  container = document.createElement('div');
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

function renderEditor() {
  act(() =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <CssEditor language="css" label="CSS" value="" onChange={() => {}} />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
}

test('names the key that lets Tab leave the editor', () => {
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' });
  renderEditor();

  expect(editorView.ariaLabel).toBe(
    'CSS editor. Press Ctrl + M to make Tab move the focus out of it, and again to make Tab indent. Press Alt + F1 to list its keys.'
  );
});

test("names the Mac's key on a Mac", () => {
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' });
  renderEditor();

  expect(editorView.ariaLabel).toContain('Press Ctrl + Shift + M');
});

test("says in a polite status when the CSS's problems change, once its markers settle", () => {
  vi.useFakeTimers();
  try {
    renderEditor();
    // Monaco's markers on the editor's model, as the CSS worker sets them
    const uri = { toString: () => 'inmemory://model/1' };
    let markers: unknown[] = [];
    let changed: (resources: unknown[]) => void = () => undefined;
    act(() =>
      editorView.onMount!(
        { getModel: () => ({ uri }), addAction: () => ({ dispose: () => undefined }) },
        {
          MarkerSeverity: { Warning: 4 },
          KeyMod: { Alt: 512 },
          KeyCode: { F1: 59 },
          editor: {
            getModelMarkers: () => markers,
            onDidChangeMarkers: (listener: typeof changed) => {
              changed = listener;
              return { dispose: () => undefined };
            },
          },
        }
      )
    );
    const status = container.querySelector('[role="status"]')!;
    expect(status.getAttribute('aria-live')).toBe('polite');

    markers = [{ severity: 8, startLineNumber: 2, startColumn: 9, message: 'colon expected' }];
    act(() => {
      changed([uri]);
      vi.advanceTimersByTime(1000);
    });
    expect(status.textContent).toBe('1 problem in the code, the first on line 2: colon expected. Press F8 to go to it.');
  } finally {
    vi.useRealTimers();
  }
});
