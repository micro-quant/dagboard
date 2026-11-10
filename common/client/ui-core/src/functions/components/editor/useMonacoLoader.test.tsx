// @vitest-environment jsdom
// jsdom provides the browser globals that React, Mantine and Monaco's loader read. It doesn't load
// scripts, so the loader's script tag stays in the page without fetching anything.
//
// Monaco's loader holds one configuration per page, so this file opens the editors without the
// edition's Monaco, and useMonacoLoader.slot.test.tsx with it.
import { act, type ReactNode } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { loader } from '@monaco-editor/react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendProvider } from '../../../core/backend/BackendProvider.tsx';
import { fakeBackend } from '../../../core/backend/fake-backend.ts';
import { ShellSlotsProvider } from '../../../core/layouts/main-layout/ShellSlots.tsx';
import { CssEditor } from '../../../dashboards/edit-mode/node/CssEditor.tsx';

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const JSDELIVR_LOADER =
  'https://cdn.jsdelivr.net/npm/monaco-editor@0.52.0/min/vs/loader.js';

const config = vi.spyOn(loader, 'config');

let root: Root;

function render(children: ReactNode) {
  act(() =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <BackendProvider backend={fakeBackend()}>
            <ShellSlotsProvider slots={{}}>{children}</ShellSlotsProvider>
          </BackendProvider>
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
}

/** The scripts that the page loads. */
function scripts(): string[] {
  return [...document.querySelectorAll('script')].map((script) => script.src);
}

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

afterEach(() => {
  act(() => root.unmount());
});

describe("the editors without the edition's Monaco", () => {
  // One test, because the loader keeps its configuration for the page: the brick editor's module
  // finds the loader as the CSS editor left it.
  it("load jsDelivr's 0.52.0 when a CSS editor opens first, and nothing more when the brick editor's module loads after it", async () => {
    render(
      <CssEditor label="CSS" language="css" value="" onChange={vi.fn()} />
    );

    expect(scripts()).toEqual([JSDELIVR_LOADER]);
    expect(config.mock.calls).toEqual([
      [{ paths: { vs: JSDELIVR_LOADER.replace('/loader.js', '') } }],
    ]);

    act(() => root.unmount());
    root = createRoot(document.createElement('div'));
    config.mockClear();

    // The brick editor's module loads in a lazy chunk
    const { default: MonacoEditor } = await import('./MonacoEditor.tsx');

    render(<MonacoEditor code="a = 1" functionId="acme.shared/python/a" />);

    expect(scripts()).toEqual([JSDELIVR_LOADER]);
    // the module didn't configure the loader again
    expect(config).not.toHaveBeenCalled();
  });
});
