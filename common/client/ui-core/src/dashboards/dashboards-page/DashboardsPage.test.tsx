// @vitest-environment jsdom
// jsdom provides the browser globals that React, Mantine and the router read.
//
// The Dagboards page when it lists none: with no dagboards, it says so and where to start;
// with dagboards that the search or the tags picked leave out, it says none matches, and Clear
// shows them all again. Its status region tells screen readers how many a search leaves.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import type { NamedObjectMetadataJson } from '@microquant/api-core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DefaultAppearance } from '../../core/appearance/Appearance.types.ts';
import { AppearanceProvider } from '../../core/appearance/AppearanceProvider.tsx';
import { BackendProvider } from '../../core/backend/BackendProvider.tsx';
import { fakeBackend } from '../../core/backend/fake-backend.ts';
import {
  ShellSlotsProvider,
  type ShellSlots,
} from '../../core/layouts/main-layout/ShellSlots.tsx';
import useLayoutStore from '../../core/hooks/useLayoutStore.ts';
import type { Scope } from '../../core/tenant/scope.ts';
import { TenantProvider } from '../../core/tenant/TenantProvider.tsx';
import { useSearchTermStore } from './components/data-list-processing/hooks/useDBMDListProcessingStore.ts';
import DashboardsPage from './DashboardsPage.tsx';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon() {
    return null;
  }),
}));

// The cards, which aren't what's tested, say which dagboards the list shows
vi.mock('./DashboardList.tsx', () => ({
  DashboardList: ({
    dashboardSearchData,
  }: {
    dashboardSearchData: { dashboardId: string }[];
  }) => (
    <ul>
      {dashboardSearchData.map((d) => (
        <li key={d.dashboardId}>
          <a className="dashboard-card" href={`/dashboards/${d.dashboardId}`}>
            {d.dashboardId}
          </a>
        </li>
      ))}
    </ul>
  ),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// A scope with no orgs, as the single-user edition provides it
const SCOPE: Scope = {
  org: 'local',
  rootOrg: 'local',
  privateBucket: 'mine',
  links: {
    home: () => '/',
    dashboards: () => '/dashboards',
    dashboard: (_org, bucket, dashboardId) =>
      `/dashboards/${bucket}/${dashboardId}`,
    storedDashboard: (_org, bucket, dashboardId) =>
      `/dashboards/${bucket}/${dashboardId}`,
    function: (fnInfo) => `/functions/${fnInfo.bucket}/${fnInfo.name}`,
    pagePath: (pathname) => pathname,
  },
};

const APPEARANCE: DefaultAppearance = {
  fields: [],
  branding: {
    name: 'Edition',
    title: 'Edition',
    logo: { light: '/light.svg', dark: '/dark.svg' },
  },
};

/** A dagboard as the store lists it, with its tags. */
const listed = (name: string, tags: string[] = []): NamedObjectMetadataJson => ({
  org: 'local',
  bucket: 'mine',
  name,
  value: {
    mtimeUtc: '2026-01-01T00:00:00Z',
    searchMetadata: {
      singleValue: {},
      multiValue: { tags: { items: tags } },
    },
  },
});

let container: HTMLDivElement;
let root: Root;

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
  // The router restores the scroll, which jsdom doesn't do
  window.scrollTo = vi.fn();
  // The tag chips' Any and All indicator watches its size
  globalThis.ResizeObserver = vi.fn(
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  ) as unknown as typeof ResizeObserver;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.clear();
  useSearchTermStore.setState({ searchTerm: '' });
  vi.restoreAllMocks();
});

async function renderPage(
  dagboards: NamedObjectMetadataJson[],
  slots: ShellSlots = {}
) {
  const backend = fakeBackend({
    dagboardRepository: { listSummaries: async () => dagboards },
    settingsRepository: {
      getUserSettings: async () => ({}),
      getAppearance: async () => {
        throw new Response('{"code":5}', { status: 404 });
      },
    },
  });
  const rootRoute = createRootRoute();
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({
        path: 'dashboards',
        getParentRoute: () => rootRoute,
        component: DashboardsPage,
      }),
      createRoute({
        path: 'other',
        getParentRoute: () => rootRoute,
        component: () => <p>Another page</p>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ['/dashboards'] }),
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <TenantProvider scope={SCOPE}>
              <BackendProvider backend={backend}>
                <ShellSlotsProvider slots={slots}>
                  <AppearanceProvider defaults={APPEARANCE}>
                    <RouterProvider router={router} />
                  </AppearanceProvider>
                </ShellSlotsProvider>
              </BackendProvider>
            </TenantProvider>
          </MantineEmotionProvider>
        </MantineProvider>
      </QueryClientProvider>
    );
    await router.load();
  });
  // The list's query, then its render
  await settle();
  return router;
}

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const empty = () =>
  container.querySelector<HTMLElement>('[data-testid="dagboards-empty"]');
const heading = () => empty()?.querySelector('h2')?.textContent;
const links = () =>
  [...(empty()?.querySelectorAll('a') ?? [])].map((link) => [
    link.textContent,
    link.getAttribute('href'),
  ]);
const shown = () =>
  [...container.querySelectorAll('li')].map((item) => item.textContent);

describe('the Dagboards page with none to show', () => {
  it('says there are no dagboards yet, with Home and the samples to start from', async () => {
    await renderPage([], {
      home: {
        samples: {
          gallery: { to: '/samples' },
          useCount: () => 3,
          Cards: () => null,
          Chips: () => null,
        },
      },
    });

    expect(heading()).toBe('No dagboards yet');
    expect(links()).toEqual([
      ['Go home', '/'],
      ['See the samples', '/samples'],
    ]);
  });

  it('offers Home alone in an edition with no samples', async () => {
    await renderPage([]);

    expect(heading()).toBe('No dagboards yet');
    expect(links()).toEqual([['Go home', '/']]);
  });

  it('shows the list, and no empty state, while a dagboard matches', async () => {
    await renderPage([listed('prices'), listed('co2')]);

    expect(empty()).toBeNull();
    expect(shown().sort()).toEqual(['co2', 'prices']);
  });

  it('says none matches a search that leaves none, and Clear shows them all again', async () => {
    useSearchTermStore.setState({ searchTerm: 'zzzzqq' });
    await renderPage([listed('prices'), listed('co2')]);

    expect(heading()).toBe('No dagboard matches');
    expect(shown()).toEqual([]);

    const clear = [...empty()!.querySelectorAll('button')].find(
      (button) => button.textContent === 'Clear the search and tags'
    )!;
    await act(async () => clear.click());

    expect(empty()).toBeNull();
    expect(shown().sort()).toEqual(['co2', 'prices']);
    expect(useSearchTermStore.getState().searchTerm).toBe('');
  });

  it("gives the focus to the list's first dagboard as Clear goes", async () => {
    useSearchTermStore.setState({ searchTerm: 'zzzzqq' });
    await renderPage([listed('prices'), listed('co2')]);

    const clear = [...empty()!.querySelectorAll('button')].find(
      (button) => button.textContent === 'Clear the search and tags'
    )!;
    clear.focus();
    await act(async () => clear.click());
    // The focus falls to the page as Clear goes, and is given back within a moment
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
    });

    expect(clear.isConnected).toBe(false);
    expect(document.activeElement).toBe(
      container.querySelector('.dashboard-card')
    );
  });

  it('says none matches the tags picked, and Clear unpicks them', async () => {
    localStorage.setItem(
      'dashboard-filter',
      JSON.stringify({
        favoritesKey: true,
        selectedTags: ['fx', 'rates'],
        tagMatch: 'all',
        sortBy: ['name'],
        sortDir: 'asc',
        groupBy: [],
      })
    );
    await renderPage([listed('prices', ['fx']), listed('co2', ['rates'])]);

    expect(heading()).toBe('No dagboard matches');

    const clear = [...empty()!.querySelectorAll('button')].find(
      (button) => button.textContent === 'Clear the search and tags'
    )!;
    await act(async () => clear.click());

    expect(empty()).toBeNull();
    expect(shown().sort()).toEqual(['co2', 'prices']);
    expect(
      JSON.parse(localStorage.getItem('dashboard-filter')!).selectedTags
    ).toEqual([]);
  });
});

describe("the Dagboards page's search status", () => {
  const said = () =>
    container.querySelector('[data-testid="dagboards-search-status"]');

  it('says nothing with no search and no tags', async () => {
    await renderPage([listed('prices'), listed('co2')]);

    expect(said()?.getAttribute('role')).toBe('status');
    expect(said()?.textContent).toBe('');
  });

  it('says how many dagboards a search leaves, and that none matches, as the search changes', async () => {
    await renderPage([listed('prices'), listed('co2'), listed('co2-daily')]);

    await act(async () => useSearchTermStore.setState({ searchTerm: 'co2' }));
    expect(said()?.textContent).toBe('2 dagboards match');
    await act(async () => useSearchTermStore.setState({ searchTerm: 'pri' }));
    expect(said()?.textContent).toBe('1 dagboard matches');
    await act(async () => useSearchTermStore.setState({ searchTerm: 'zzzzqq' }));
    expect(said()?.textContent).toBe('No dagboard matches');
    await act(async () => useSearchTermStore.setState({ searchTerm: '' }));
    expect(said()?.textContent).toBe('');
  });

  it('says how many the tags picked leave', async () => {
    localStorage.setItem(
      'dashboard-filter',
      JSON.stringify({
        favoritesKey: true,
        selectedTags: ['fx'],
        tagMatch: 'any',
        sortBy: ['name'],
        sortDir: 'asc',
        groupBy: [],
      })
    );
    await renderPage([listed('prices', ['fx']), listed('co2', ['rates'])]);

    expect(said()?.textContent).toBe('1 dagboard matches');
  });
});

describe("the Dagboards page's list controls", () => {
  const controls = () =>
    container.querySelector('[aria-label="Open data processing controls"]');
  /** A screen as narrow as a phone's, or as wide as a desktop's. */
  const screen = (narrow: boolean) => {
    window.matchMedia = vi.fn((query: string) => ({
      matches: narrow ? query.includes('max-width') : query.includes('min-width'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  };

  afterEach(() => {
    useLayoutStore.setState({ header: true });
  });

  it('show on the page where its navbar is in place of the header, on a wide screen', async () => {
    screen(false);
    useLayoutStore.setState({ header: false });
    await renderPage([listed('prices'), listed('co2')]);

    expect(controls()).not.toBeNull();
  });

  it('show on the page where its navbar is in place of the header, on a narrow screen', async () => {
    screen(true);
    useLayoutStore.setState({ header: false });
    await renderPage([listed('prices'), listed('co2')]);

    expect(controls()).not.toBeNull();
  });

  it("are left to the page's own header, which has them", async () => {
    screen(true);
    useLayoutStore.setState({ header: true });
    await renderPage([listed('prices'), listed('co2')]);

    expect(controls()).toBeNull();
  });

  it("show on the page on a phone, where the page's own header leaves them out", async () => {
    screen(true);
    useLayoutStore.setState({ header: true });
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'
    );
    await renderPage([listed('prices'), listed('co2')]);

    expect(controls()).not.toBeNull();
  });
});

describe("the Dagboards page's type-to-search", () => {
  it('gives the focus to the first dagboard a letter typed on the page leaves', async () => {
    await renderPage([listed('prices'), listed('co2')]);

    vi.useFakeTimers();
    try {
      act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true }));
      });
      expect(useSearchTermStore.getState().searchTerm).toBe('p');
      act(() => vi.advanceTimersByTime(10));
      expect(document.activeElement?.textContent).toBe('prices');
    } finally {
      vi.useRealTimers();
    }
  });

  it('moves no focus once the page has gone, on the page shown then', async () => {
    await renderPage([listed('prices'), listed('co2')]);
    // A card of the page shown next, which the search's wait would focus
    const next = document.createElement('a');
    next.className = 'dashboard-card';
    next.href = '/next';

    vi.useFakeTimers();
    try {
      act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true }));
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true }));
      });
      act(() => root.unmount());
      document.body.appendChild(next);
      act(() => vi.advanceTimersByTime(1000));
      expect(document.activeElement).toBe(document.body);
    } finally {
      next.remove();
      vi.useRealTimers();
      root = createRoot(container);
    }
  });
});

describe("the Dagboards page's search, with Back and Forward", () => {
  // A key at a time, as the page reads each one with the search the one before left
  const typeOnPage = (text: string) => {
    for (const key of text) {
      act(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    }
  };

  it('comes back with Back and Forward to the page, and a new visit starts without one', async () => {
    const router = await renderPage([listed('prices'), listed('co2')]);
    typeOnPage('co');
    expect(shown()).toEqual(['co2']);

    await act(async () => {
      void router.navigate({ to: '/other' });
    });
    await settle();
    expect(container.textContent).toContain('Another page');
    expect(useSearchTermStore.getState().searchTerm).toBe('');

    await act(async () => router.history.back());
    await settle();
    expect(useSearchTermStore.getState().searchTerm).toBe('co');
    expect(shown()).toEqual(['co2']);

    await act(async () => router.history.forward());
    await settle();
    await act(async () => router.history.back());
    await settle();
    expect(shown()).toEqual(['co2']);

    // A new visit, as by the sidebar's link
    await act(async () => {
      void router.navigate({ to: '/other' });
    });
    await settle();
    await act(async () => {
      void router.navigate({ to: '/dashboards' });
    });
    await settle();
    expect(useSearchTermStore.getState().searchTerm).toBe('');
    expect(shown()).toEqual(['co2', 'prices']);
  });
});
