// @vitest-environment jsdom
// jsdom provides the browser globals that React, Mantine and the router read.
import { act, createContext, forwardRef, useContext } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { ModalsProvider, useModals } from '@mantine/modals';
import {
  createBrowserHistory,
  createMemoryHistory,
  createRootRoute,
  createRouter,
  Link,
  RouterProvider,
  type RouterHistory,
} from '@tanstack/react-router';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import useAppRouter, {
  forcedRoute,
  hasUnsavedChanges,
  leaveAppDiscarding,
  leaveAppThen,
} from './useAppRouter.tsx';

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
// The modals Mantine keeps open, of which it shows only the newest
let open: string[] = [];
let push: ReturnType<typeof useAppRouter>['push'];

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

function OpenModals() {
  open = useModals().modals.map((modal) => String(modal.props.title));
  return null;
}

// A page with unsaved changes, as DashboardRouterBlocker is
function Warning() {
  useAppRouter(true);
  return null;
}

// The warning pages' keys, which the test changes
const Warnings = createContext<string[]>([]);

function Pusher() {
  push = useAppRouter().push;
  return null;
}

function Page() {
  return (
    <>
      {useContext(Warnings).map((key) => (
        <Warning key={key} />
      ))}
      <Pusher />
      {/* A router link, such as the sidebar's Home */}
      <Link to="/" data-testid="home">
        Home
      </Link>
    </>
  );
}

async function renderPage(
  warnings: string[],
  history: RouterHistory = createMemoryHistory({
    initialEntries: ['/dagboards/prices'],
  })
) {
  const router = createRouter({
    routeTree: createRootRoute({ component: Page }),
    history,
  });
  // Only the first render loads the router: once it shows a page, a load waits for React to render,
  // which act() holds back until its callback ends
  const render = async (keys: string[], load = false) => {
    await act(async () => {
      root.render(
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <ModalsProvider>
              <OpenModals />
              <Warnings.Provider value={keys}>
                <RouterProvider router={router} />
              </Warnings.Provider>
            </ModalsProvider>
          </MantineEmotionProvider>
        </MantineProvider>
      );
      if (load) await router.load();
    });
  };
  await render(warnings, true);
  return { router, rerender: render };
}

// The prompt's button, once its transition shows it
async function button(label: string) {
  const find = () =>
    [
      ...document.querySelectorAll<HTMLButtonElement>(
        '.mantine-Modal-content button'
      ),
    ].find((b) => b.textContent === label);
  for (let i = 0; i < 100 && !find(); i++) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
  return find()!;
}

describe('leaving a page with unsaved changes', () => {
  it('asks once, however many pushes come while it asks, and Cancel leaves no prompt and the page where it is', async () => {
    const { router } = await renderPage(['page']);

    act(() => push('/'));
    act(() => push('/'));
    act(() => push('/dagboards'));
    expect(open).toEqual(['Unsaved changes']);

    const cancel = await button('Cancel');
    await act(async () => cancel.click());
    expect(open).toEqual([]);
    expect(router.state.location.pathname).toBe('/dagboards/prices');

    // and asks again on the next push
    act(() => push('/'));
    expect(open).toEqual(['Unsaved changes']);
  });

  it('asks once while two pages warn, or the page remounts while it asks, and Discard Changes goes where the last push asked', async () => {
    const { router, rerender } = await renderPage(['page', 'other']);

    act(() => push('/'));
    expect(open).toEqual(['Unsaved changes']);

    // the page, mounted again
    await rerender(['page again']);
    act(() => push('/dagboards'));
    expect(open).toEqual(['Unsaved changes']);

    const discard = await button('Discard changes');
    await act(async () => discard.click());
    expect(open).toEqual([]);
    expect(router.state.location.pathname).toBe('/dagboards');
  });

  it('goes at once when no page warns, or the push forces it', async () => {
    const { router, rerender } = await renderPage([]);

    await act(async () => push('/dagboards'));
    expect(open).toEqual([]);
    expect(router.state.location.pathname).toBe('/dagboards');

    await rerender(['page']);
    await act(async () => push('/?f'));
    expect(open).toEqual([]);
    expect(router.state.location.pathname).toBe('/');
  });
});

describe("leaving the app's document, as a sign-out does", () => {
  // Whether the warning pages' beforeunload asks the browser to ask
  const browserAsks = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it('asks first where a page warns, leaves only after Discard changes, and then the browser asks no more', async () => {
    const { rerender } = await renderPage(['page']);
    const leave = vi.fn();
    expect(browserAsks()).toBe(true);

    act(() => leaveAppThen(leave));
    expect(open).toEqual(['Unsaved changes']);
    await act(async () => (await button('Cancel')).click());
    expect(leave).not.toHaveBeenCalled();
    expect(browserAsks()).toBe(true);

    act(() => leaveAppThen(leave));
    await act(async () => (await button('Discard changes')).click());
    expect(leave).toHaveBeenCalledOnce();
    expect(browserAsks()).toBe(false);

    // A page that starts warning after that asks again
    await rerender(['page', 'other']);
    expect(browserAsks()).toBe(true);
  });

  it('leaves at once where no page warns', async () => {
    await renderPage([]);
    const leave = vi.fn();
    act(() => leaveAppThen(leave));
    expect(open).toEqual([]);
    expect(leave).toHaveBeenCalledOnce();
  });
  it("tells whether a page has unsaved changes, and leaves without asking once the app's own prompt has discarded them", async () => {
    const { rerender } = await renderPage(['page']);
    expect(hasUnsavedChanges()).toBe(true);
    const leave = vi.fn();

    act(() => leaveAppDiscarding(leave));
    expect(open).toEqual([]);
    expect(leave).toHaveBeenCalledOnce();
    expect(browserAsks()).toBe(false);

    await rerender([]);
    expect(hasUnsavedChanges()).toBe(false);
  });
});

describe('a push that replaces the page', () => {
  it("takes the open page's place in the history, so Back goes to the page before it, as a plain push doesn't", async () => {
    const history = createMemoryHistory({ initialEntries: ['/dagboards', '/dagboards/_new'], initialIndex: 1 });
    const { router } = await renderPage([], history);

    await act(async () => push('/dagboards/rates?f', { replace: true }));
    expect(router.state.location.pathname).toBe('/dagboards/rates');
    await act(async () => history.back());
    expect(router.state.location.pathname).toBe('/dagboards');

    await act(async () => push('/dagboards/rates'));
    await act(async () => push('/dagboards/copy'));
    await act(async () => history.back());
    expect(router.state.location.pathname).toBe('/dagboards/rates');
  });
});

describe("a forced push's address", () => {
  it('takes the f parameter out of the route, keeping the others', () => {
    expect(forcedRoute('/dagboards/prices?f')).toEqual({ to: '/dagboards/prices', force: true });
    expect(forcedRoute('/bricks/a?x=1&f')).toEqual({ to: '/bricks/a?x=1', force: true });
    expect(forcedRoute('/bricks/a?f&x=1')).toEqual({ to: '/bricks/a?x=1', force: true });
    expect(forcedRoute('/bricks/a?x=1')).toEqual({ to: '/bricks/a?x=1', force: false });
    expect(forcedRoute('/bricks/a?fx=1')).toEqual({ to: '/bricks/a?fx=1', force: false });
    expect(forcedRoute('/dagboards')).toEqual({ to: '/dagboards', force: false });
  });

  it("leaves no f in the address once the page changes its own search, as a dagboard's layout does", async () => {
    const { router } = await renderPage([]);

    await act(async () => push('/dagboards/copy?f'));
    await act(async () => {
      // As the page's useNavigate does: its own path, with another search
      void router.navigate({
        to: router.state.location.pathname,
        search: (prev: Record<string, unknown>) => ({ ...prev, layout: 'xl' }),
        replace: true,
      } as never);
    });
    expect(router.state.location.pathname).toBe('/dagboards/copy');
    expect(router.history.location.search).toBe('?layout=xl');
  });
});

describe('leaving a page with unsaved changes by a link or the browser', () => {
  const home = () =>
    document.querySelector<HTMLAnchorElement>('[data-testid="home"]')!;
  const clickHome = () =>
    act(async () => {
      home().dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
      );
    });
  // Lets the router settle, and a popstate's blocker run
  const settle = () =>
    act(() => new Promise((resolve) => setTimeout(resolve, 20)));

  it('asks on a router link, where Cancel keeps the page and Discard changes goes', async () => {
    const { router } = await renderPage(['page']);

    await clickHome();
    expect(open).toEqual(['Unsaved changes']);
    await act(async () => (await button('Cancel')).click());
    await settle();
    expect(open).toEqual([]);
    expect(router.state.location.pathname).toBe('/dagboards/prices');

    await clickHome();
    expect(open).toEqual(['Unsaved changes']);
    await act(async () => (await button('Discard changes')).click());
    await settle();
    expect(open).toEqual([]);
    expect(router.state.location.pathname).toBe('/');
  });

  it('asks once on a link while two pages warn, and not at all with none', async () => {
    const { router, rerender } = await renderPage(['page', 'other']);

    await clickHome();
    expect(open).toEqual(['Unsaved changes']);
    await act(async () => (await button('Cancel')).click());
    await settle();

    await rerender([]);
    await clickHome();
    await settle();
    expect(open).toEqual([]);
    expect(router.state.location.pathname).toBe('/');
  });

  it("doesn't ask on a change of the page's own search, such as its tab or layout", async () => {
    const { router } = await renderPage(['page']);

    act(() => {
      void router.navigate({
        to: '/dagboards/prices',
        search: { layout: 'md' } as never,
      });
    });
    await settle();
    expect(open).toEqual([]);
    expect(router.state.location.searchStr).toBe('?layout=md');
  });

  it("asks on the browser's Back, where Cancel keeps the page and Discard changes goes back", async () => {
    window.history.replaceState(null, '', '/');
    const history = createBrowserHistory();
    const { router, rerender } = await renderPage([], history);
    act(() => {
      void router.navigate({ to: '/dagboards/prices' });
    });
    await settle();
    await rerender(['page']);

    await act(async () => window.history.back());
    await settle();
    expect(open).toEqual(['Unsaved changes']);
    await act(async () => (await button('Cancel')).click());
    await settle();
    expect(open).toEqual([]);
    expect(router.state.location.pathname).toBe('/dagboards/prices');
    expect(window.location.pathname).toBe('/dagboards/prices');

    await act(async () => window.history.back());
    await settle();
    expect(open).toEqual(['Unsaved changes']);
    await act(async () => (await button('Discard changes')).click());
    await settle();
    expect(router.state.location.pathname).toBe('/');
    expect(window.location.pathname).toBe('/');
    history.destroy();
  });
  it("keeps the page and its address where Back is pressed again while it asks, and Cancel answers", async () => {
    window.history.replaceState(null, '', '/');
    const history = createBrowserHistory();
    const { router, rerender } = await renderPage([], history);
    for (const to of ['/dagboards', '/dagboards/prices']) {
      act(() => {
        void router.navigate({ to });
      });
      await settle();
    }
    await rerender(['page']);

    await act(async () => window.history.back());
    await settle();
    await act(async () => window.history.back());
    await settle();
    expect(open).toEqual(['Unsaved changes']);
    await act(async () => (await button('Cancel')).click());
    await settle();
    expect(open).toEqual([]);
    expect(router.state.location.pathname).toBe('/dagboards/prices');
    expect(window.location.pathname).toBe('/dagboards/prices');

    // Discard changes goes where the Backs went
    await act(async () => window.history.back());
    await settle();
    await act(async () => window.history.back());
    await settle();
    expect(open).toEqual(['Unsaved changes']);
    await act(async () => (await button('Discard changes')).click());
    await settle();
    expect(router.state.location.pathname).toBe('/');
    expect(window.location.pathname).toBe('/');
    history.destroy();
  });
  it('closes the prompt where Forward comes back to the page while it asks, and the page stays at its address', async () => {
    window.history.replaceState(null, '', '/');
    const history = createBrowserHistory();
    const { router, rerender } = await renderPage([], history);
    for (const to of ['/dagboards/prices', '/dagboards/next']) {
      act(() => {
        void router.navigate({ to });
      });
      await settle();
    }
    await act(async () => window.history.back());
    await settle();
    await rerender(['page']);

    await act(async () => window.history.back());
    await settle();
    expect(open).toEqual(['Unsaved changes']);
    await act(async () => window.history.forward());
    await settle();
    expect(open).toEqual([]);
    expect(router.state.location.pathname).toBe('/dagboards/prices');
    expect(window.location.pathname).toBe('/dagboards/prices');

    // And it asks again as before
    await act(async () => window.history.back());
    await settle();
    expect(open).toEqual(['Unsaved changes']);
    await act(async () => (await button('Cancel')).click());
    await settle();
    expect(router.state.location.pathname).toBe('/dagboards/prices');
    expect(window.location.pathname).toBe('/dagboards/prices');
    history.destroy();
  });
});
