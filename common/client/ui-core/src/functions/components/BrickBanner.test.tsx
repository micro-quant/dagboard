// @vitest-environment jsdom
// The brick page under its banner: the banner shows or goes as the page learns what its brick is,
// as when the workspace's sources load after the page, and the page under it, with its editor,
// stays mounted, so the editor keeps its focus and what the user typed.
import { act, useEffect } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import type { Source } from '@microquant/contracts/sources';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FunctionInfo } from '../utils/fn-utils.ts';
import { WithBrickBanner } from './BrickBanner.tsx';

// The banners, each as an element that names it
vi.mock('../../core/sources/PinnedBrickBanner.tsx', () => ({
  PinnedBrickBanner: () => <div data-testid="banner">pinned</div>,
}));
vi.mock('../../core/sources/ReadOnlySourceBanner.tsx', () => ({
  ReadOnlySourceBanner: () => <div data-testid="banner">read-only</div>,
}));
vi.mock('./ChangedElsewhereBanner.tsx', () => ({
  ChangedElsewhereBanner: () => <div data-testid="banner">changed elsewhere</div>,
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const FN_INFO = { org: 'local', name: 'txt.uppercase' } as FunctionInfo;
const BRICKUTILS = {
  namespace: 'brickutils',
  kind: 'git',
  title: 'brickutils',
  access: 'read-only',
  default: true,
} as Source;

let root: Root;
let container: HTMLDivElement;
let mounts: number;
let unmounts: number;

beforeEach(() => {
  mounts = 0;
  unmounts = 0;
  // Mantine reads the system's colour scheme, which jsdom doesn't give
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

// The page under the banner, as the brick's editor, counting its mounts and unmounts
function Editor() {
  useEffect(() => {
    mounts += 1;
    return () => {
      unmounts += 1;
    };
  }, []);
  return <div data-testid="editor" />;
}

type Banners = {
  pinned?: boolean;
  readOnlySource?: Source;
  changedElsewhere?: boolean;
};

// Renders the page with the banners given, and lets a lazy banner load
async function renderPage({ pinned = false, readOnlySource, changedElsewhere = false }: Banners) {
  act(() =>
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <WithBrickBanner
            functionId="brickutils/txt.uppercase"
            fnInfo={FN_INFO}
            code="def handle(text): ..."
            pinned={pinned}
            readOnlySource={readOnlySource}
            changedElsewhere={changedElsewhere}
            onLoadChanged={vi.fn()}
            onKeepEdits={vi.fn()}
          >
            <Editor />
          </WithBrickBanner>
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

const byTestId = (id: string) => container.querySelector(`[data-testid="${id}"]`);

describe('WithBrickBanner', () => {
  it('keeps the page and its editor mounted as a read-only source’s banner shows over it', async () => {
    await renderPage({});
    const editor = byTestId('editor');
    expect(editor).not.toBeNull();
    expect(byTestId('banner')).toBeNull();

    await renderPage({ readOnlySource: BRICKUTILS });

    expect(byTestId('banner')?.textContent).toBe('read-only');
    expect(byTestId('editor')).toBe(editor);
    expect({ mounts, unmounts }).toEqual({ mounts: 1, unmounts: 0 });
  });

  it('keeps the page and its editor mounted as one banner gives way to another, and as the last goes', async () => {
    await renderPage({});
    const editor = byTestId('editor');

    for (const [banners, shown] of [
      [{ pinned: true }, 'pinned'],
      [{ readOnlySource: BRICKUTILS }, 'read-only'],
      [{ changedElsewhere: true }, 'changed elsewhere'],
      [{}, undefined],
    ] as const) {
      await renderPage(banners);
      expect(byTestId('banner')?.textContent).toBe(shown);
      expect(byTestId('editor')).toBe(editor);
    }
    expect({ mounts, unmounts }).toEqual({ mounts: 1, unmounts: 0 });
  });
});
