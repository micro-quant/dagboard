// @vitest-environment jsdom
// The spotlight's categories: Dagboards, Logic Bricks and Link Bricks, each with its count,
// its View More and its icon, Link Bricks hidden while there are none and nothing is searched; the
// New buttons in studio, and none in an edition whose own actions, such as Make…, create; the
// edition's own results after the categories; and the page's own category, Link Bricks on
// a Link Brick's page, a new one's too; and the bricks list's signatures, type filters and places; and the
// dialog's and its search box's names for screen readers; and the Dagboards tags filter,
// which applies only where it shows and keeps a tag no dagboard has any more; and Ctrl/⌘+K, which
// opens it, but not over a dialog, a menu or a list.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { spotlight } from '@mantine/spotlight';
import type { FunctionsMetadataJson } from '@microquant/contracts/shared/faasd';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BRICK_KINDS } from '../../../functions/utils/fn-utils.ts';
import { BackendProvider } from '../../backend/BackendProvider.tsx';
import { fakeBackend } from '../../backend/fake-backend.ts';
import useLayoutStore from '../../hooks/useLayoutStore.ts';
import {
  ShellSlotsProvider,
  type ButtonMenuItem,
  type ShellSlots,
} from '../../layouts/main-layout/ShellSlots.tsx';
import type { Scope } from '../../tenant/scope.ts';
import { TenantProvider } from '../../tenant/TenantProvider.tsx';
import { queryClient } from '../../utils/queryClient.tsx';
import { AppSpotlight } from './AppSpotlight.tsx';
import { RESULTS_SAID_AFTER_MS } from './SearchBox.tsx';
import { getSpotlightContext } from './spotlight-context.ts';
import { useOpenSearch } from './useOpenSearch.ts';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon({ icon }: { icon: string }, _ref) {
    return <svg data-iconify={icon} />;
  }),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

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

// Two Logic Bricks and, unless left out, a Link Brick
const LOGIC: FunctionsMetadataJson['items'] = {
  'mine/double': { doc: 'Doubles a number' },
  'mine/upper': { doc: 'Upper case', kind: '' },
};
const LINK: FunctionsMetadataJson['items'] = {
  'mine/prices': { doc: 'Prices from Twelve Data', kind: 'link' },
};

// The single-user app's Make…, as its own action
const MAKE: ButtonMenuItem = {
  title: 'Make…',
  icon: 'tabler:plus',
  description: 'A dagboard or a brick',
  type: 'button',
  onClick: () => undefined,
  disabled: false,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  // jsdom has no media queries, scrolling or resize observers, which Mantine's modal reads
  window.matchMedia = vi.fn((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView = vi.fn();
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
  useLayoutStore.setState({ spotlightSearchType: null });
});

afterEach(() => {
  act(() => {
    useLayoutStore.getState().setSpotlightSearchType(null);
    root.unmount();
  });
  container.remove();
  queryClient.clear();
  localStorage.clear();
  document.body.innerHTML = '';
});

/** A dagboard of the workspace, with its description and its tags. */
interface Dagboard {
  name: string;
  description: string;
  tags?: string[];
}

/**
 * Renders the spotlight at `path`, on a workspace with `dagboards` and `bricks`, under `slots`,
 * with the user's `spotlightResults` and `favoriteDashboards`, and a button that opens it as the header's search does.
 */
async function renderSpotlight({
  path = '/dashboards',
  bricks = { ...LOGIC, ...LINK },
  dagboards = [{ name: 'Prices', description: 'Closes' }],
  slots = {},
  spotlightResults = 'global',
  favoriteDashboards = [],
  failing = {},
}: {
  path?: string;
  bricks?: FunctionsMetadataJson['items'];
  dagboards?: Dagboard[];
  slots?: ShellSlots;
  spotlightResults?: 'global' | 'contextual';
  favoriteDashboards?: string[];
  /**
   * The lists whose reads fail while it says so, as when the service that keeps them can't be
   * reached: a test changes it as the service comes back.
   */
  failing?: { bricks?: boolean; dagboards?: boolean };
} = {}) {
  const unreachable = () => new Error('The service can’t be reached right now');
  const backend = fakeBackend({
    functionCatalog: {
      list: async () => {
        if (failing.bricks) {
          throw unreachable();
        }
        return { items: bricks };
      },
    },
    dagboardRepository: {
      listSummaries: async () => {
        if (failing.dagboards) {
          throw unreachable();
        }
        return dagboards.map(({ name, description, tags }) => ({
          org: 'local',
          bucket: 'mine',
          name,
          value: {
            mtimeUtc: '2026-10-21T12:00:00Z',
            searchMetadata: {
              singleValue: { description },
              ...(tags && { multiValue: { tags: { items: tags } } }),
            },
          },
        }));
      },
    },
    settingsRepository: {
      getUserSettings: async () => ({
        siteAppearance: { styles: { spotlightResults } },
      }),
    },
  });
  const Search = () => {
    const openSearch = useOpenSearch();
    return (
      <button type="button" data-testid="search" onClick={openSearch}>
        Search
      </button>
    );
  };
  const rootRoute = createRootRoute({
    component: () => (
      <>
        <AppSpotlight favoriteDashboards={favoriteDashboards} />
        <Search />
        <Outlet />
      </>
    ),
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({
        path: '$',
        getParentRoute: () => rootRoute,
        component: () => <p>The page</p>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <TenantProvider scope={SCOPE}>
              <BackendProvider backend={backend}>
                <ShellSlotsProvider slots={slots}>
                  <RouterProvider router={router} />
                </ShellSlotsProvider>
              </BackendProvider>
            </TenantProvider>
          </MantineEmotionProvider>
        </MantineProvider>
      </QueryClientProvider>
    );
    await router.load();
  });
  // Once the bricks, or their failure, and the settings are read
  await vi.waitFor(async () => {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(queryClient.getQueryState(['functions'])?.status).not.toBe(
      'pending'
    );
    expect(queryClient.getQueryData(['user-settings'])).toBeDefined();
  });
}

/** Opens the spotlight as the header's search does, and waits for its categories. */
async function openSearch() {
  await act(async () => {
    document
      .querySelector<HTMLButtonElement>('[data-testid="search"]')!
      .click();
  });
  await vi.waitFor(() =>
    expect(document.querySelector('[data-testid="spotlight-category"]')).not
      .toBeNull()
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

const categories = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      '[data-testid="spotlight-category"]'
    ),
  ].map((it) => it.dataset.category);

const category = (name: string) =>
  document.querySelector<HTMLElement>(
    `[data-testid="spotlight-category"][data-category="${name}"]`
  )!;

// A category's View More button's text: its name and its count
const header = (name: string) =>
  category(name)
    .querySelector(`button[data-category="${name}"]`)
    ?.textContent?.trim();

// The buttons in the categories' headers that aren't View More: their New buttons
const newButtons = () =>
  [
    ...document.querySelectorAll<HTMLButtonElement>(
      '[data-testid="spotlight-category"] button'
    ),
  ]
    .map((it) => it.textContent)
    .filter((text) => text?.startsWith('New '));

const rows = (name: string) =>
  [
    ...category(name).querySelectorAll<HTMLElement>(
      '.mantine-Spotlight-action'
    ),
  ].map((it) => it.textContent);

async function search(text: string) {
  const input = document.querySelector<HTMLInputElement>(
    'input[placeholder="Search..."]'
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    )!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('the spotlight', () => {
  it('names its dialog Search, and its search box apart from the placeholder', async () => {
    await renderSpotlight();
    await openSearch();

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const titleId = dialog.getAttribute('aria-labelledby');
    expect(titleId).toBeTruthy();
    expect(document.getElementById(titleId!)?.textContent).toBe('Search');
    const input = dialog.querySelector<HTMLInputElement>('input')!;
    expect(input.getAttribute('aria-label')).toBe(
      'Search dagboards and bricks'
    );
    expect(input.placeholder).toBe('Search...');
  });

  it('has Dagboards, Logic Bricks and Link Bricks, each with its count, its icon and its own bricks', async () => {
    await renderSpotlight();
    await openSearch();

    expect(categories()).toEqual(['dashboards', 'functions', 'links']);
    expect(header('dashboards')).toBe('Dashboards1 / 1');
    expect(header('functions')).toBe('Logic Bricks2 / 2');
    expect(header('links')).toBe('Link Bricks1 / 1');
    expect(rows('functions').join(' ')).toContain('double');
    expect(rows('functions').join(' ')).not.toContain('prices');
    expect(rows('links').join(' ')).toContain('prices');
    expect(
      Object.fromEntries(
        ['dashboards', 'functions', 'links'].map((name) => [
          name,
          category(name)
            .querySelector(`button[data-category="${name}"] svg`)
            ?.getAttribute('data-iconify'),
        ])
      )
    ).toEqual({
      dashboards: 'tabler:layout-dashboard',
      functions: BRICK_KINDS.logic.icon,
      links: BRICK_KINDS.link.icon,
    });
  });

  it('ignores the spaces around the search, such as the one a phone adds after a word', async () => {
    await renderSpotlight({
      dagboards: [
        { name: 'Portfolio and PnL', description: 'Positions' },
        { name: 'Prices', description: 'Closes' },
      ],
    });
    await openSearch();

    await search('pnl ');
    expect(rows('dashboards').join(' ')).toContain('Portfolio and PnL');
    expect(rows('dashboards').join(' ')).not.toContain('Prices');
    await search('  double ');
    expect(rows('functions').join(' ')).toContain('double');
    await search('   ');
    expect(header('dashboards')).toBe('Dashboards2 / 2');
  });

  it('shows only Link Bricks once its View More is chosen', async () => {
    await renderSpotlight();
    await openSearch();
    await act(async () => {
      category('links')
        .querySelector<HTMLButtonElement>('button[data-category="links"]')!
        .click();
    });

    expect(categories()).toEqual(['links']);
    expect(useLayoutStore.getState().spotlightSearchType).toBe('links');
  });

  it('leaves out Link Bricks while there are none, until a search, which says none matches', async () => {
    await renderSpotlight({ bricks: LOGIC });
    await openSearch();
    expect(categories()).toEqual(['dashboards', 'functions']);

    await search('double');
    expect(categories()).toEqual(['dashboards', 'functions', 'links']);
    expect(category('links').textContent).toContain(
      'No results in this category...'
    );
  });

  it("says a list didn't load, with Try again, rather than that nothing matches, and reads it again", async () => {
    // The reads fail at once here, where the app tries them again first
    queryClient.setQueryDefaults(['functions'], { retry: false });
    queryClient.setQueryDefaults(['dashboard-search-data'], { retry: false });
    try {
      const failing = { bricks: true, dagboards: true };
      await renderSpotlight({ failing });
      await openSearch();
      await vi.waitFor(() =>
        expect(category('dashboards').textContent).toContain("Didn't load")
      );
      // Link Bricks shows too, though nothing is searched, so the failure isn't hidden
      expect(categories()).toEqual(['dashboards', 'functions', 'links']);
      for (const name of ['dashboards', 'functions', 'links']) {
        expect(category(name).textContent).toContain("Didn't load");
        expect(category(name).textContent).not.toContain('No results');
        // No count, which a list that didn't load hasn't got
        expect(header(name)).not.toMatch(/\d+ \/ \d+/);
      }

      // The service is back
      failing.bricks = false;
      failing.dagboards = false;
      await act(async () => {
        [...category('functions').querySelectorAll('button')]
          .find((it) => it.textContent === 'Try again')!
          .click();
      });
      await vi.waitFor(() =>
        expect(rows('functions').join(' ')).toContain('double')
      );
      expect(rows('dashboards').join(' ')).toContain('Prices');
      expect(header('functions')).toMatch(/2 \/ 2/);
      expect(category('links').textContent).not.toContain("Didn't load");
    } finally {
      queryClient.setQueryDefaults(['functions'], {});
      queryClient.setQueryDefaults(['dashboard-search-data'], {});
    }
  });

  it('says "No Link Bricks yet" when the user chooses Link Bricks and there are none', async () => {
    await renderSpotlight({ bricks: LOGIC });
    await act(async () => {
      useLayoutStore.getState().openSpotlight('links');
    });
    await vi.waitFor(() => expect(categories()).toEqual(['links']));
    expect(category('links').textContent).toContain('No Link Bricks yet');
  });

  it("has studio's New buttons on Dagboards and Logic Bricks, and none on Link Bricks", async () => {
    await renderSpotlight();
    await openSearch();
    expect(newButtons()).toEqual(['New Dashboard', 'New Logic Brick']);
    expect(
      [...category('links').querySelectorAll('button')].map(
        (it) => it.textContent
      )
    ).toEqual([header('links')]);
  });

  it("keeps studio's Dagboards and Logic Bricks with their New buttons when they have nothing in them", async () => {
    await renderSpotlight({ bricks: {} });
    await openSearch();
    expect(categories()).toEqual(['dashboards', 'functions']);
    expect(newButtons()).toEqual(['New Dashboard', 'New Logic Brick']);
  });

  it('has no New button where the edition creates with Make…, which stays at the top', async () => {
    await renderSpotlight({ slots: { spotlightActions: [MAKE] } });
    await openSearch();
    expect(newButtons()).toEqual([]);
    expect(
      document.querySelector('[data-testid="spotlight-edition-actions"]')
        ?.textContent
    ).toContain('Make…');
    expect(categories()).toEqual(['dashboards', 'functions', 'links']);
  });

  it("has the edition's own results after the categories, given the search, until a category is chosen", async () => {
    const Results = ({ query }: { query: string }) => (
      <p data-testid="edition-results">Results for {query}</p>
    );
    await renderSpotlight({ slots: { SpotlightResults: Results } });
    await openSearch();
    await search('prices');
    const results = document.querySelector('[data-testid="edition-results"]');
    expect(results?.textContent).toBe('Results for prices');
    expect(
      category('links').compareDocumentPosition(results!) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    await act(async () => {
      category('links')
        .querySelector<HTMLButtonElement>('button[data-category="links"]')!
        .click();
    });
    expect(document.querySelector('[data-testid="edition-results"]')).toBeNull();
  });

  it("takes the edition's words for Link Bricks", async () => {
    await renderSpotlight({
      slots: {
        searchWords: { categories: { links: { name: 'API bricks' } } },
      },
    });
    await openSearch();
    expect(header('links')).toBe('API bricks1 / 1');
  });

  it("starts on the page's own category, Link Bricks on a Link Brick's page", async () => {
    await renderSpotlight({ path: '/functions/mine/prices' });
    await openSearch();
    expect(categories()).toEqual(['links', 'dashboards', 'functions']);
  });

  it("opens on Link Bricks alone from a Link Brick's page when the results are contextual", async () => {
    await renderSpotlight({
      path: '/functions/mine/prices',
      spotlightResults: 'contextual',
    });
    await openSearch();
    expect(categories()).toEqual(['links']);
    expect(useLayoutStore.getState().spotlightSearchType).toBe('links');
  });

  it("opens on Link Bricks from a new Link Brick's page, which has no metadata yet", async () => {
    await renderSpotlight({
      path: '/functions/mine/_new?kind=link',
      spotlightResults: 'contextual',
    });
    await openSearch();
    expect(categories()).toEqual(['links']);
    expect(useLayoutStore.getState().spotlightSearchType).toBe('links');
  });

  it("opens on Logic Bricks from a new Logic Brick's page", async () => {
    await renderSpotlight({
      path: '/functions/mine/_new',
      spotlightResults: 'contextual',
    });
    await openSearch();
    expect(categories()).toEqual(['functions']);
  });
});

// Bricks with inputs and outputs: two of the user's own, in a module and not, and two of
// the app's built-ins
const series = { series: { values: 'FLOAT', container: 'SERIES' } } as const;
const TYPED: FunctionsMetadataJson['items'] = {
  '_root.lib/brickutils/txt.uppercase': {
    doc: 'Upper case',
    inputs: [{ name: 'text', spec: { dataType: { scalar: 'STRING' } } }],
    outputs: [{ name: 'upper', dataType: { scalar: 'STRING' } }],
  },
  '_root.lib/brickutils/ts.smooth': {
    doc: 'A moving average',
    inputs: [
      { name: 'values', spec: { dataType: series } },
      { name: 'window', spec: { dataType: { scalar: 'INT' } } },
    ],
    outputs: [{ name: 'smoothed', dataType: series }],
  },
  'mine/trend.decompose': {
    doc: 'Trend and cycle',
    inputs: [
      { name: 'ts', spec: { dataType: series } },
      { name: 'period', spec: { dataType: { scalar: 'INT' } } },
    ],
    outputs: [
      { name: 'trend', dataType: series },
      { name: 'cycle', dataType: series },
    ],
  },
  'mine/double': {
    doc: 'Doubles a number',
    inputs: [{ name: 'x', spec: { dataType: { scalar: 'FLOAT' } } }],
    outputs: [{ name: 'y', dataType: { scalar: 'FLOAT' } }],
  },
};

/** Opens the spotlight on Logic Bricks alone, as a brick's page's top bar does. */
async function openLogicBricks() {
  await act(async () => {
    useLayoutStore.getState().openSpotlight('functions');
  });
  await vi.waitFor(() => expect(categories()).toEqual(['functions']));
}

// The rows' brick names, as they show them, under their places' headers
const listed = () =>
  [
    ...category('functions').querySelectorAll<HTMLElement>(
      '[data-testid="brick-place"], .mantine-Spotlight-action .mantine-Text-root:first-child'
    ),
  ].map((it) =>
    it.dataset.testid === 'brick-place' ? `[${it.textContent}]` : it.textContent
  );

const typeFilter = (label: string) =>
  document.querySelector<HTMLInputElement>(
    `input[data-testid="brick-type-filter"][aria-label="${label}"]`
  )!;

/** Opens the filter by the type bricks take, or give, and gives its options. */
async function typeOptions(label: 'Inputs' | 'Outputs') {
  await act(async () => {
    typeFilter(label).click();
  });
  return vi.waitFor(() => {
    const list = document.getElementById(
      typeFilter(label).getAttribute('aria-controls') ?? ''
    );
    expect(list).not.toBeNull();
    return [...list!.querySelectorAll<HTMLElement>('[role="option"]')];
  });
}

/** Picks `type` in the filter by the type bricks take, or give. */
async function pickType(label: 'Inputs' | 'Outputs', type: string) {
  const option = (await typeOptions(label)).find(
    (option) => option.textContent === type
  );
  await act(async () => {
    option!.click();
  });
}

describe('the bricks list', () => {
  it("shows each brick's inputs and outputs with their types, in full in its tooltip", async () => {
    await renderSpotlight({ bricks: TYPED });
    await openLogicBricks();
    const signatures = [
      ...category('functions').querySelectorAll<HTMLElement>(
        '[data-testid="brick-signature"]'
      ),
    ].map((it) => it.textContent);
    expect(signatures).toContain(
      'ts: float series, period: int → trend: float series, cycle: float series'
    );
    expect(signatures).toContain('text: str → upper: str');
  });

  it("groups the bricks by where they're kept, the user's own first, rather than by an inline label", async () => {
    await renderSpotlight({ bricks: TYPED });
    await openLogicBricks();
    expect(listed()).toEqual([
      '[Your bricks]',
      'double',
      '[Your bricks › trend]',
      'decompose',
      '[microquant › brickutils › ts]',
      'smooth',
      '[microquant › brickutils › txt]',
      'uppercase',
    ]);
  });

  it("moves from brick to brick with the keyboard, past the places' headers", async () => {
    await renderSpotlight({ bricks: TYPED });
    await openLogicBricks();
    const input = document.querySelector<HTMLInputElement>(
      'input[placeholder="Search..."]'
    )!;
    const selected = () =>
      document.querySelector<HTMLElement>(
        '[data-action][data-selected="true"] .mantine-Text-root'
      )?.textContent;
    const press = (key: string) =>
      act(async () => {
        input.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true }));
      });
    await press('ArrowDown');
    expect(selected()).toBe('double');
    await press('ArrowDown');
    expect(selected()).toBe('decompose');
    await press('ArrowDown');
    expect(selected()).toBe('smooth');
  });

  it('says the result ↑/↓ selected, and where it is, in a live region a screen reader hears', async () => {
    await renderSpotlight({ bricks: TYPED });
    await openLogicBricks();
    const input = document.querySelector<HTMLInputElement>(
      'input[placeholder="Search..."]'
    )!;
    const said = () =>
      document.querySelector('[role="dialog"] [role="status"][aria-live="polite"]')
        ?.textContent;
    const press = (key: string) =>
      act(async () => {
        input.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true }));
      });
    expect(said()).toBe('');
    await press('ArrowDown');
    expect(said()).toBe('double, 1 of 4');
    await press('ArrowDown');
    expect(said()).toBe('decompose, 2 of 4');
    await press('ArrowUp');
    expect(said()).toBe('double, 1 of 4');
  });

  it('says how many results the search finds, or that it finds none, once typing stops', async () => {
    await renderSpotlight({
      dagboards: [
        { name: 'Prices', description: 'Closes' },
        { name: 'Price spreads', description: 'Spreads' },
      ],
    });
    await openSearch();
    const said = () =>
      document.querySelector('[role="dialog"] [role="status"][aria-live="polite"]')
        ?.textContent;
    // Opening on the empty search says nothing
    await act(() => new Promise((resolve) => setTimeout(resolve, RESULTS_SAID_AFTER_MS + 50)));
    expect(said()).toBe('');

    await search('price');
    // Not at each key
    expect(said()).toBe('');
    // The two dagboards and the Link Brick prices
    await vi.waitFor(() => expect(said()).toBe('3 results'), { timeout: 2000 });
    await search('upper');
    await vi.waitFor(() => expect(said()).toBe('1 result'), { timeout: 2000 });
    await search('zzzz');
    await vi.waitFor(() => expect(said()).toBe('No results'), { timeout: 2000 });
    await search('');
    expect(said()).toBe('');
  });

  it('finds bricks by the names of their inputs and outputs', async () => {
    await renderSpotlight({ bricks: TYPED });
    await openLogicBricks();
    await search('period');
    expect(listed()).toEqual(['[Your bricks › trend]', 'decompose']);
    await search('smoothed');
    expect(listed()).toEqual(['[microquant › brickutils › ts]', 'smooth']);
  });

  it('finds bricks by their ids as the list shows them, never by the internal names the app hides', async () => {
    await renderSpotlight({ bricks: TYPED });
    await openLogicBricks();
    await search('microquant');
    expect(listed()).toEqual([
      '[microquant › brickutils › ts]',
      'smooth',
      '[microquant › brickutils › txt]',
      'uppercase',
    ]);
    await search('trend.decompose');
    expect(listed()).toEqual(['[Your bricks › trend]', 'decompose']);
    // The library's internal bucket, _root.lib, and the private bucket's name
    for (const hidden of ['lib', 'root', 'mine']) {
      await search(hidden);
      expect(listed()).toEqual([]);
    }
  });

  it('filters by the type a brick takes and the type it gives, with the text filter', async () => {
    await renderSpotlight({ bricks: TYPED });
    await openLogicBricks();
    await pickType('Inputs', 'float series');
    expect(listed()).toEqual([
      '[Your bricks › trend]',
      'decompose',
      '[microquant › brickutils › ts]',
      'smooth',
    ]);

    await search('cycle');
    expect(listed()).toEqual(['[Your bricks › trend]', 'decompose']);

    await search('');
    await pickType('Outputs', 'str');
    expect(listed()).toEqual([]);
    expect(category('functions').textContent).toContain(
      'No results in this category...'
    );
  });

  it('offers only the types the bricks of the category take and give', async () => {
    await renderSpotlight({ bricks: TYPED });
    await openLogicBricks();
    expect(
      (await typeOptions('Inputs')).map((it) => it.textContent)
    ).toEqual(['float', 'float series', 'int', 'str']);
    expect(
      (await typeOptions('Outputs')).map((it) => it.textContent)
    ).toEqual(['float', 'float series', 'str']);
  });

  it('has no type filters while every category shows', async () => {
    await renderSpotlight({ bricks: TYPED });
    await openSearch();
    expect(
      document.querySelector('[data-testid="brick-type-filter"]')
    ).toBeNull();
  });
});

describe('the Dagboards tags filter', () => {
  const DAGBOARDS: Dagboard[] = [
    { name: 'CO2 at Mauna Loa', description: 'Keeling curve' },
    { name: 'Portfolio and PnL', description: 'Positions', tags: ['portfolio'] },
  ];

  /** Opens the spotlight on Dagboards alone, as its View More does. */
  async function openDagboards() {
    await act(async () => {
      useLayoutStore.getState().openSpotlight('dashboards');
    });
    await vi.waitFor(() => expect(categories()).toEqual(['dashboards']));
  }

  const tagsFilter = () =>
    document.querySelector<HTMLElement>(
      '[data-testid="dagboard-tags-filter"]'
    );

  // The tags the filter has picked, as its pills show them
  const pickedTags = () =>
    [
      ...(tagsFilter()
        ?.closest('.mantine-MultiSelect-root')
        ?.querySelectorAll<HTMLElement>('.mantine-Pill-root') ?? []),
    ].map((it) => it.textContent);

  const dagboardNames = () =>
    rows('dashboards').filter((row) =>
      DAGBOARDS.some(({ name }) => row?.includes(name))
    );

  it('filters only Dagboards alone, where it shows, and every dagboard in all categories, even after a reload', async () => {
    // A tag picked under Dagboards in an earlier session
    localStorage.setItem('tags-filter', JSON.stringify(['portfolio']));
    await renderSpotlight({ dagboards: DAGBOARDS });
    await openSearch();
    expect(tagsFilter()).toBeNull();
    expect(header('dashboards')).toBe('Dashboards2 / 2');
    expect(dagboardNames()).toHaveLength(2);

    await search('CO2');
    expect(header('dashboards')).toBe('Dashboards1 / 2');
    expect(rows('dashboards')[0]).toContain('CO2 at Mauna Loa');

    await search('');
    await openDagboards();
    expect(pickedTags()).toEqual(['portfolio']);
    expect(dagboardNames()).toHaveLength(1);
    expect(rows('dashboards')[0]).toContain('Portfolio and PnL');
  });

  it('shows a tag no dagboard has any more, so it can be cleared', async () => {
    localStorage.setItem('tags-filter', JSON.stringify(['gone']));
    await renderSpotlight({ dagboards: DAGBOARDS });
    await openSearch();
    await openDagboards();
    expect(pickedTags()).toEqual(['gone']);
    expect(dagboardNames()).toHaveLength(0);

    await act(async () => {
      tagsFilter()!
        .closest('.mantine-MultiSelect-root')!
        .querySelector<HTMLButtonElement>('[aria-label="Clear selection"]')!
        .click();
    });
    expect(pickedTags()).toEqual([]);
    expect(dagboardNames()).toHaveLength(2);
    expect(JSON.parse(localStorage.getItem('dagboard-tags-filter')!)).toEqual(
      []
    );
  });

  describe('with favorites', () => {
    const WITH_FAVORITES: Dagboard[] = [
      ...DAGBOARDS,
      { name: 'Football', description: 'Premier League', tags: ['favorites'] },
    ];
    const FAVORITES = ['dashboard:local.mine.CO2 at Mauna Loa'];

    const names = () =>
      rows('dashboards')
        .map((row) => WITH_FAVORITES.find(({ name }) => row?.includes(name)))
        .filter((it) => it !== undefined)
        .map(({ name }) => name);

    /** Opens Search on Dagboards alone, with `picked` stored under `key`. */
    async function openWithPicked(key: string, picked: string[]) {
      localStorage.setItem(key, JSON.stringify(picked));
      await renderSpotlight({
        dagboards: WITH_FAVORITES,
        favoriteDashboards: FAVORITES,
      });
      await openSearch();
      await openDagboards();
    }

    it('lists only the dagboards with the tag picked, not the favorites too', async () => {
      await openWithPicked('dagboard-tags-filter', ['portfolio']);
      expect(names()).toEqual(['Portfolio and PnL']);
    });

    it('lists the favorites for the favorites picked before, and not a dagboard tagged favorites', async () => {
      await openWithPicked('tags-filter', ['favorites']);
      expect(pickedTags()).toEqual(['Favorites']);
      expect(names()).toEqual(['CO2 at Mauna Loa']);
    });

    it('lists the dagboards with their own tag favorites for that tag', async () => {
      await openWithPicked('dagboard-tags-filter', ['favorites']);
      expect(pickedTags()).toEqual(['favorites']);
      expect(names()).toEqual(['Football']);
    });

    it('offers the favorites first, under their name, then each tag', async () => {
      await openWithPicked('dagboard-tags-filter', []);
      await act(async () => {
        tagsFilter()!.click();
      });
      await vi.waitFor(() =>
        expect(
          [...document.querySelectorAll('[role="option"]')].map(
            (it) => it.textContent
          )
        ).toEqual(['Favorites', 'portfolio', 'favorites'])
      );
    });
  });
});

describe("a page's category", () => {
  it('is Link Bricks for a Link Brick\'s page, Logic Bricks for another brick\'s, and Dagboards for the rest', () => {
    const links = ['/functions/mine/prices'];
    expect(getSpotlightContext('/functions/mine/prices', SCOPE, links)).toBe(
      'links'
    );
    expect(getSpotlightContext('/functions/mine/double', SCOPE, links)).toBe(
      'functions'
    );
    expect(getSpotlightContext('/functions/mine/prices', SCOPE)).toBe(
      'functions'
    );
    expect(getSpotlightContext('/dashboards/mine/Prices', SCOPE, links)).toBe(
      'dashboards'
    );
    expect(getSpotlightContext('/settings', SCOPE, links)).toBe('dashboards');
  });
});

describe('Ctrl/⌘+K', () => {
  // The spotlight's store outlives each test's page
  beforeEach(() => {
    act(() => spotlight.close());
  });

  /** Presses Ctrl+K on the page, and says whether the browser's own Ctrl+K would run. */
  async function pressSearchKey(): Promise<boolean> {
    const event = new KeyboardEvent('keydown', {
      key: 'k',
      code: 'KeyK',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      document.body.dispatchEvent(event);
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    return !event.defaultPrevented;
  }

  const searchShown = () =>
    document.querySelector('input[placeholder="Search..."]') !== null;

  it('opens Search when nothing is over the page', async () => {
    await renderSpotlight();

    expect(await pressSearchKey()).toBe(false);
    await vi.waitFor(() => expect(searchShown()).toBe(true));
  });

  it("doesn't open Search under a dialog, a menu or a list, and still keeps the browser's own key", async () => {
    await renderSpotlight();

    for (const role of ['dialog', 'menu', 'listbox']) {
      const over = document.createElement('div');
      over.setAttribute('role', role);
      document.body.appendChild(over);

      expect(await pressSearchKey()).toBe(false);
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(searchShown()).toBe(false);
      over.remove();
    }
  });
});
