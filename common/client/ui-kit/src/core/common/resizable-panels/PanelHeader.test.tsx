// @vitest-environment jsdom
// A panel's title is a heading, level 2 unless the panel says another, so the panels of a page,
// such as a brick's Code, Inputs, Outputs and Console, can be found as its parts.
import { act, forwardRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';

import { PanelHeader } from './PanelHeader.tsx';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no matchMedia, which Mantine reads for the color scheme
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
});

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

test("makes each panel's title a heading, at the level it's given", () => {
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <PanelHeader title="Code" />
          <PanelHeader title="Inputs" titleOrder={3} />
        </MantineEmotionProvider>
      </MantineProvider>
    )
  );
  const headings = [...container.querySelectorAll('h1, h2, h3, h4, h5, h6')].map(
    (heading) => `${heading.tagName} ${heading.textContent}`
  );
  expect(headings).toEqual(['H2 Code', 'H3 Inputs']);
});
