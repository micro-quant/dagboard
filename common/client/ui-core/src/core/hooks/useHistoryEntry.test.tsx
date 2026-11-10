// @vitest-environment jsdom
// A page in a scroll area of its own comes back where it was scrolled when Back or Forward shows
// its history entry again, once its content shows; a new visit to it starts at the top.
import { act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { historyEntryMemory, useScrollKeptOnBack } from './useHistoryEntry.ts';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // The router restores the window's scroll, which jsdom doesn't do
  window.scrollTo = vi.fn();
});

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

/** A list page whose content shows once it's ready, as a list's query answers */
const startsReady = { now: true };
let setReady: (ready: boolean) => void = () => {};
function ListPage() {
  const viewport = useRef<HTMLDivElement>(null);
  const [ready, set] = useState(startsReady.now);
  setReady = set;
  useScrollKeptOnBack(viewport, ready);
  return <div data-testid="viewport" ref={viewport} />;
}

async function renderApp() {
  const rootRoute = createRootRoute();
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({ path: 'list', getParentRoute: () => rootRoute, component: ListPage }),
      createRoute({ path: 'other', getParentRoute: () => rootRoute, component: () => <p>Another page</p> }),
    ]),
    history: createMemoryHistory({ initialEntries: ['/list'] }),
  });
  const container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  await act(async () => {
    root!.render(<RouterProvider router={router} />);
    await router.load();
  });
  return router;
}

const viewport = () => document.querySelector<HTMLElement>('[data-testid="viewport"]');

function scrollTo(top: number) {
  act(() => {
    viewport()!.scrollTop = top;
    viewport()!.dispatchEvent(new Event('scroll'));
  });
}

async function go(router: Awaited<ReturnType<typeof renderApp>>, move: 'back' | 'forward' | '/list' | '/other') {
  await act(async () => {
    if (move === 'back' || move === 'forward') {
      router.history[move]();
    } else {
      void router.navigate({ to: move });
    }
  });
  await settle();
}

describe("a page's own scroll area, with Back and Forward", () => {
  it('scrolls back where it was in the entry Back and Forward show, and a new visit starts at the top', async () => {
    const router = await renderApp();
    scrollTo(600);

    await go(router, '/other');
    expect(viewport()).toBeNull();
    await go(router, 'back');
    expect(viewport()!.scrollTop).toBe(600);

    scrollTo(250);
    await go(router, 'forward');
    await go(router, 'back');
    expect(viewport()!.scrollTop).toBe(250);

    // A new visit, as by a link
    await go(router, '/other');
    await go(router, '/list');
    expect(viewport()!.scrollTop).toBe(0);
  });

  it('waits until the content shows to scroll back', async () => {
    const router = await renderApp();
    scrollTo(400);
    await go(router, '/other');

    startsReady.now = false;
    try {
      await go(router, 'back');
      expect(viewport()!.scrollTop).toBe(0);
      act(() => setReady(true));
      expect(viewport()!.scrollTop).toBe(400);
    } finally {
      startsReady.now = true;
    }
  });
});

describe('historyEntryMemory', () => {
  it('keeps the latest 50 entries, dropping the one kept longest ago', () => {
    const memory = historyEntryMemory<number>();
    for (let entry = 0; entry < 51; entry++) {
      memory.set(`entry ${entry}`, entry);
    }
    expect(memory.get('entry 0')).toBeUndefined();
    expect(memory.get('entry 1')).toBe(1);
    expect(memory.get('entry 50')).toBe(50);
  });
});
