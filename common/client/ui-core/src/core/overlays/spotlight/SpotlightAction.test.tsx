// @vitest-environment jsdom
// A search result, a link or a button: the selected one's second line in the fill's text colour, as
// its label, rather than dimmed, which is under 2:1 on the fill, and its outline in forced colours,
// which paint over the fill.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react';
import { MantineProvider } from '@mantine/core';
import { Spotlight } from '@mantine/spotlight';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';

import { SpotlightAction } from './SpotlightAction.tsx';
import classes from './SpotlightAction.module.css';

// A link result reaches the router only once it's chosen
vi.mock('../../hooks/useAppRouter.tsx', () => ({
  default: () => ({ push: vi.fn() }),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
});

it("marks a selected link's and button's lines, in the fill's text colour and in forced colours", async () => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
  // The list scrolls, and watches its size
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  );
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <MantineProvider>
        <Spotlight.Root forceOpened>
          <Spotlight.ActionsList>
            <SpotlightAction
              id="doc"
              label="Bundles and export"
              description="Export your workspace as a bundle"
              onTrigger={vi.fn()}
            />
            <SpotlightAction
              id="dagboard"
              label="Prices"
              description="A dagboard"
              href="/dagboards/Prices"
            />
          </Spotlight.ActionsList>
        </Spotlight.Root>
      </MantineProvider>
    );
  });

  // Both kinds of result carry the module's class, on the element Mantine marks as selected
  const actions = [
    ...document.querySelectorAll<HTMLElement>('.mantine-Spotlight-action'),
  ];
  expect(actions.map((action) => action.tagName)).toEqual(['BUTTON', 'A']);
  expect(classes.action).toBeTruthy();
  for (const action of actions) {
    expect(action.classList).toContain(classes.action);
  }

  // Its rules: every line of the selected result in the fill's text colour, and an outline in
  // forced colours
  const css = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), 'SpotlightAction.module.css'),
    'utf8'
  );
  expect(css).toMatch(
    /\.action\[data-selected\] \* \{\s*color: var\(--mantine-primary-color-contrast, var\(--mantine-color-white\)\) !important;/
  );
  const forced = css.slice(css.indexOf('@media (forced-colors: active) {'));
  expect(forced).toMatch(
    /\.action\[data-selected\] \{\s*outline: 2px solid Highlight;/
  );
});
