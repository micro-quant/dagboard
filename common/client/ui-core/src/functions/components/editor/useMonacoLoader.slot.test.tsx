// @vitest-environment jsdom
// jsdom provides the browser globals that React, Mantine and Monaco's loader read.
//
// Monaco's loader holds one configuration per page, so this file opens the editors with the
// edition's Monaco, and useMonacoLoader.test.tsx without it.
import { act, useEffect, type ReactNode } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { loader, type Monaco } from '@monaco-editor/react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendProvider } from '../../../core/backend/BackendProvider.tsx';
import { fakeBackend } from '../../../core/backend/fake-backend.ts';
import {
  ShellSlotsProvider,
  type ShellSlots,
} from '../../../core/layouts/main-layout/ShellSlots.tsx';
import { CssEditor } from '../../../dashboards/edit-mode/node/CssEditor.tsx';

const { opened } = vi.hoisted(() => ({
  opened: [] as { language?: string; monaco: unknown }[],
}));

// jsdom can't run Monaco, so the editors are stand-ins that get Monaco from the real loader when they
// mount, as @monaco-editor/react's do, and note which one they got
vi.mock('@monaco-editor/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@monaco-editor/react')>();
  function Editor({
    language,
    defaultLanguage,
  }: {
    language?: string;
    defaultLanguage?: string;
  }) {
    useEffect(() => {
      const loading = actual.loader.init();
      loading.then(
        (monaco) =>
          opened.push({ language: language ?? defaultLanguage, monaco }),
        () => undefined
      );
      return () => loading.cancel();
      // like @monaco-editor/react's, it loads Monaco once, on mount
    }, []);
    return null;
  }
  return { ...actual, default: Editor, Editor };
});

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const EDITION_MONACO = { editor: {} } as Monaco;
const loadMonaco = vi.fn(async () => EDITION_MONACO);
const SLOTS: ShellSlots = { loadMonaco };

const config = vi.spyOn(loader, 'config');

let root: Root;

async function render(children: ReactNode) {
  act(() =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <BackendProvider backend={fakeBackend()}>
            <ShellSlotsProvider slots={SLOTS}>{children}</ShellSlotsProvider>
          </BackendProvider>
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
  // the edition's Monaco loads, then the editor mounts and gets it from the loader
  for (let i = 0; i < 3; i++) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }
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

describe("the editors with the edition's Monaco", () => {
  // One test, because the loader keeps its configuration for the page: the brick editor's module
  // finds the loader as the CSS editor left it.
  it('give it to a CSS editor that opens first, then to the brick editor, whose module loads after it, without loading it again', async () => {
    await render(
      <CssEditor label="CSS" language="css" value="" onChange={vi.fn()} />
    );

    expect(opened).toEqual([{ language: 'css', monaco: EDITION_MONACO }]);
    expect(loadMonaco).toHaveBeenCalledTimes(1);
    expect(config.mock.calls).toEqual([[{ monaco: EDITION_MONACO }]]);
    // nothing comes from a CDN
    expect(document.querySelector('script')).toBeNull();

    act(() => root.unmount());
    root = createRoot(document.createElement('div'));
    loadMonaco.mockClear();
    config.mockClear();

    // The brick editor's module loads in a lazy chunk, after the loader is configured
    const { default: MonacoEditor } = await import('./MonacoEditor.tsx');

    await render(
      <MonacoEditor code="a = 1" functionId="acme.shared/python/a" />
    );

    expect(opened.at(-1)).toEqual({
      language: 'python',
      monaco: EDITION_MONACO,
    });
    // the edition's Monaco didn't load again, and the module didn't configure the loader again
    expect(loadMonaco).not.toHaveBeenCalled();
    expect(config).not.toHaveBeenCalled();
    expect(document.querySelector('script')).toBeNull();
  });
});
