// @vitest-environment jsdom
// Tab indents in the code editor, so the editor's name, which a screen reader says when it takes
// the focus, names the key that lets Tab leave it and the one that lists its keys, in the user's
// language.
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { addLanguage, chooseLocale, ENGLISH } from '@microquant/model/core/i18n/locale';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { BackendProvider } from '../../../core/backend/BackendProvider.tsx';
import { fakeBackend } from '../../../core/backend/fake-backend.ts';
import MonacoEditor from './MonacoEditor.tsx';

// The options the stand-in editor was last given
const editorView = vi.hoisted(() => ({ ariaLabel: undefined as string | undefined }));

// Monaco loads from a CDN, so the editor is a stand-in that keeps its options and never mounts
vi.mock('@monaco-editor/react', () => ({
  default: function Editor({ options }: { options?: { ariaLabel?: string } }) {
    editorView.ariaLabel = options?.ariaLabel;
    return null;
  },
  loader: { config: () => undefined },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;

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
  root = createRoot(document.createElement('div'));
});

afterEach(async () => {
  act(() => root.unmount());
  await chooseLocale(ENGLISH);
});

function renderEditor() {
  act(() =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <BackendProvider backend={fakeBackend({ functionCatalog: { validateSyntax: async () => undefined } })}>
            <MonacoEditor code="a = 1" functionId="acme.shared/python/prices" />
          </BackendProvider>
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
}

test('names the key that lets Tab leave the editor', () => {
  renderEditor();
  expect(editorView.ariaLabel).toBe(
    'Code editor. Press Ctrl + M to make Tab move the focus out of it, and again to make Tab indent. Press Alt + F1 to list its keys.'
  );
});

test("names it in the user's language", async () => {
  addLanguage('de', async () => ({
    catalog: {
      'Code editor. Press {key} to make Tab move the focus out of it, and again to make Tab indent.':
        'Code-Editor. Drücken Sie {key}, damit Tab den Fokus aus dem Editor bewegt, und erneut, damit Tab wieder einrückt.',
      'Press {key} to list its keys.': 'Drücken Sie {key}, um seine Tasten aufzulisten.',
    },
  }));
  await chooseLocale({ language: 'de', formats: null, timeZone: null });
  renderEditor();
  expect(editorView.ariaLabel).toBe(
    'Code-Editor. Drücken Sie Ctrl + M, damit Tab den Fokus aus dem Editor bewegt, und erneut, damit Tab wieder einrückt. Drücken Sie Alt + F1, um seine Tasten aufzulisten.'
  );
});
