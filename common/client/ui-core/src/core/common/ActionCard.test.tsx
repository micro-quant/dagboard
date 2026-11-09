// @vitest-environment jsdom
// A dagboard's card on the Dagboards page: its link, named by its title alone, with the star and
// the tag chips beside it rather than inside it, and its star's name, which says what a click
// does to which dagboard. Its title wraps a long word inside the card.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AnimatedCard } from './ActionCard.tsx';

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
  // The router scrolls to the top on a navigation
  window.scrollTo = vi.fn();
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

async function renderCard(isFavorite: boolean, addFavorite = vi.fn(), onTag = vi.fn()) {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <AnimatedCard
          href="/dagboards/Prices"
          className="dashboard-card"
          {...{ 'data-list-index': 0, 'data-card-index': 2 }}
          title="Prices"
          description="Daily closes"
          isFavorite={isFavorite}
          addFavorite={addFavorite}
          tags={
            <button type="button" onClick={() => onTag('finance')}>
              finance
            </button>
          }
        />
      ),
    }),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  await act(async () => {
    root.render(
      <MantineProvider stylesTransform={emotionTransform}>
        <MantineEmotionProvider>
          <RouterProvider router={router} />
        </MantineEmotionProvider>
      </MantineProvider>
    );
    await router.load();
  });
  return router;
}

const link = () => container.querySelector<HTMLAnchorElement>('a[href]')!;
const star = () => container.querySelector<HTMLButtonElement>('button[data-star]')!;

describe("a dagboard's card", () => {
  it('is a link named by its title, with no button inside it, and the indexes the arrow keys use', async () => {
    await renderCard(false);
    expect(link().getAttribute('href')).toBe('/dagboards/Prices');
    expect(link().textContent).toBe('Prices');
    expect(link().querySelector('button')).toBeNull();
    expect(link().classList.contains('dashboard-card')).toBe(true);
    expect(link().dataset.cardIndex).toBe('2');
    // The star and the tag are in the card, beside the link
    expect(container.querySelectorAll('button')).toHaveLength(2);
  });

  it("names its star by what a click does to the dagboard, and a click on it or a tag doesn't open it", async () => {
    const addFavorite = vi.fn();
    const onTag = vi.fn();
    const router = await renderCard(false, addFavorite, onTag);
    expect(star().getAttribute('aria-label')).toBe('Add Prices to favorites');
    act(() => star().click());
    expect(addFavorite).toHaveBeenCalledTimes(1);
    act(() => container.querySelector<HTMLButtonElement>('button:not([data-star])')!.click());
    expect(onTag).toHaveBeenCalledWith('finance');
    expect(router.state.location.pathname).toBe('/');

    await renderCard(true);
    expect(star().getAttribute('aria-label')).toBe('Remove Prices from favorites');
  });

  it('wraps a long word in its title inside the card, rather than running past both of its edges', async () => {
    await renderCard(false);
    const title = link().querySelector<HTMLElement>('p')!;
    expect(title.textContent).toBe('Prices');
    expect(getComputedStyle(title).overflowWrap).toBe('anywhere');
    expect(getComputedStyle(title).maxWidth).toBe('100%');
  });
});
