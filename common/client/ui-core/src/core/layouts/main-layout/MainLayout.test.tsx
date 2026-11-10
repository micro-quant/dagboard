// @vitest-environment jsdom
// jsdom provides the browser globals that React, Mantine and the router read.
import { act, type ReactNode } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import type { UserSettingsJson } from '@microquant/contracts/shared/settings';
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

import {
  useBrickBarStore,
  type BrickBarActions,
} from '../../../functions/components/brick-bar.ts';
import { BrickBar } from '../../../functions/components/BrickBar.tsx';
import type { DefaultAppearance } from '../../appearance/Appearance.types.ts';
import { AppearanceProvider } from '../../appearance/AppearanceProvider.tsx';
import { BackendProvider } from '../../backend/BackendProvider.tsx';
import { fakeBackend } from '../../backend/fake-backend.ts';
import useOverlayStore from '../../hooks/useOverlayStore.ts';
import useLayoutStore, {
  useInitializedLayoutStore,
  type LayoutStoreState,
} from '../../hooks/useLayoutStore.ts';
import { navigated } from '../../router-testing.ts';
import type { Scope } from '../../tenant/scope.ts';
import { TenantProvider } from '../../tenant/TenantProvider.tsx';
import { fromUserSettings } from '../../user-settings/hooks/converters/user-settings-converter.ts';
import { openSettings } from '../../user-settings/openSettings.ts';
import { queryClient } from '../../utils/queryClient.tsx';
import {
  loadDrawers,
  useLeftDrawer,
  useRightDrawer,
  type DrawerSide,
} from './drawers/drawer-store.ts';
import MainLayout from './MainLayout.tsx';
import { ShellSlotsProvider, type ShellSlots } from './ShellSlots.tsx';

// The overlays this test doesn't use
vi.mock('../../overlays/spotlight/AppSpotlight.tsx', () => ({
  AppSpotlight: () => null,
}));
vi.mock('../../overlays/spotlight/spotlight-context.ts', () => ({
  getSpotlightContext: () => 'dashboards',
  useLinkBrickPages: () => [],
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const NO_ORGS: Scope = {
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

const BACKEND = fakeBackend({
  settingsRepository: {
    getUserSettings: async () => ({}),
    getAppearance: async () => {
      throw new Response('{"code":5}', { status: 404 });
    },
  },
});

// Settings saved while a switch showed the keys, which nothing reads now
const KEYS_SHOWN = fakeBackend({
  settingsRepository: {
    getUserSettings: async () => ({
      siteAppearance: { displayKeyboardShortcuts: true },
    }),
    getAppearance: async () => {
      throw new Response('{"code":5}', { status: 404 });
    },
  },
});

const Navbar = () => <div data-testid="navbar">The navbar</div>;

// What each page sets: a studio page's navbar, which keeps the header, and a page that shows its
// navbar in place of the header, as the single-user app's home does
const STUDIO_PAGE: Partial<LayoutStoreState> = { Navbar };
const SIDEBAR_PAGE: Partial<LayoutStoreState> = {
  Navbar,
  navbarWidth: 272,
  header: false,
};
// And one whose navbar has a rail of icons, as the app's sidebar
const RAIL_PAGE: Partial<LayoutStoreState> = {
  ...SIDEBAR_PAGE,
  navbarRailWidth: 68,
};
const CLEARED: (keyof LayoutStoreState)[] = [
  'Navbar',
  'navbarWidth',
  'navbarRailWidth',
  'header',
  'pageTitle',
];

// Each drawer as the app first opens: the left one open, and the right one closed
function resetDrawers() {
  const fresh = {
    sheet: false,
    hidden: false,
    width: undefined,
    memory: '',
    hasRail: false,
  };
  useLeftDrawer.setState({ ...fresh, state: 'open' });
  useRightDrawer.setState({ ...fresh, state: 'closed' });
}

let container: HTMLDivElement;
let root: Root;

/** A screen as wide as a desktop's, or as narrow as a phone's. */
function screen(phone: boolean) {
  window.matchMedia = vi.fn((query: string) => ({
    matches: phone && query.includes('max-width'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

beforeEach(() => {
  localStorage.clear();
  resetDrawers();
  // No dialog open, as the store starts, whichever test ran before
  useOverlayStore.setState({ activeOverlay: null });
  screen(false);
  globalThis.ResizeObserver = vi.fn(
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  ) as unknown as typeof ResizeObserver;
  queryClient.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

/**
 * Renders the layout at /page, which sets `layout` and shows `content`, with /other beside it,
 * which sets nothing, under the shell's `slots`, on `backend`.
 */
async function renderLayout(
  layout: Partial<LayoutStoreState>,
  content?: ReactNode,
  slots: ShellSlots = {},
  backend = BACKEND
) {
  const Page = () => {
    useInitializedLayoutStore(layout, CLEARED);
    return (
      <>
        <p>The page</p>
        {content}
      </>
    );
  };
  const rootRoute = createRootRoute({
    component: () => (
      <MainLayout>
        <Outlet />
      </MainLayout>
    ),
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({
        path: 'page',
        getParentRoute: () => rootRoute,
        component: Page,
      }),
      createRoute({
        path: 'other',
        getParentRoute: () => rootRoute,
        component: () => <p>Another page</p>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ['/page'] }),
  });
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <TenantProvider scope={NO_ORGS}>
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
  // Once the page has set the layout
  await vi.waitFor(async () => {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(container.textContent).toContain('The page');
    expect(useLayoutStore.getState().Navbar).toBe(Navbar);
  });
  return router;
}

const header = () => document.querySelector('header');
const navbar = () => document.querySelector('[data-testid="navbar"]');
const button = (label: string) =>
  document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);

// The header's and the bars' buttons, in order
const buttons = (within: Element | null) =>
  [
    ...(within?.querySelectorAll('button[aria-label], a[aria-label]') ?? []),
  ].map((element) => element.getAttribute('aria-label'));

describe('the layout', () => {
  it("keeps the header beside a page's navbar unless the page turns it off, so studio's pages don't change", async () => {
    expect(useLayoutStore.getState()).toMatchObject({
      header: true,
      navbarWidth: 335,
    });
    await renderLayout(STUDIO_PAGE);
    expect(navbar()).not.toBeNull();
    expect(header()).not.toBeNull();
    expect(button('Open AI assistant')).not.toBeNull();
  });

  // MainHeader is the AppShell.Header, with no other around it
  it("has one header, a single banner, in studio's layout", async () => {
    await renderLayout(STUDIO_PAGE);
    expect(document.querySelectorAll('header')).toHaveLength(1);
  });

  it('has one header, a single banner, on a phone', async () => {
    screen(true);
    await renderLayout(SIDEBAR_PAGE);
    expect(document.querySelectorAll('header')).toHaveLength(1);
    expect(buttons(header())).toContain('Go Home');
  });

  it('shows the navbar in place of the header on a wide screen, and the header again on a page that sets nothing', async () => {
    const router = await renderLayout(SIDEBAR_PAGE);
    expect(navbar()).not.toBeNull();
    expect(header()).toBeNull();
    expect(container.innerHTML).toContain('17rem');

    await navigated(router, () => router.navigate({ to: '/other' }));
    expect(header()).not.toBeNull();
    expect(useLayoutStore.getState()).toMatchObject({
      Navbar: null,
      header: true,
      navbarWidth: 335,
    });
  });

  it('has, on a phone, the menu button, the whole logo and the assistant, and leaves the search to the navbar', async () => {
    screen(true);
    await renderLayout(SIDEBAR_PAGE);
    expect(button('Go Home')!.querySelector('img')).not.toBeNull();
    expect(buttons(header())).toEqual([
      'Open the menu',
      'Go Home',
      'Open AI assistant',
    ]);
    expect(button('Search for dashboards, Logic Bricks, and more')).toBeNull();
    // Studio's keeps its search
    act(() => useLayoutStore.setState({ header: true }));
    expect(
      button('Search for dashboards, Logic Bricks, and more')
    ).not.toBeNull();
  });

  it("has no keys in studio's search, even for settings saved to show them, which only the shortcuts dialog shows", async () => {
    // Loaded already, as the search's first render would have shown them
    queryClient.setQueryData(
      ['user-settings'],
      fromUserSettings({ siteAppearance: { displayKeyboardShortcuts: true } })
    );
    await renderLayout(STUDIO_PAGE, undefined, {}, KEYS_SHOWN);
    const search = button('Search for dashboards, Logic Bricks, and more')!;
    expect(search.querySelector('kbd')).toBeNull();
    expect(search.textContent).not.toMatch(/⌘|Ctrl/);
  });
});

describe('no menu on the right', () => {
  // The header's last icon, after the search
  const last = () => buttons(header()).at(-1);

  it("ends studio's header with the robot, and has the main menu in the left drawer, above the page's navbar", async () => {
    await renderLayout(STUDIO_PAGE);
    expect(last()).toBe('Open AI assistant');
    expect(button('Open main menu')).toBeNull();
    // Docked, so the header has no menu button
    expect(button('Open the menu')).toBeNull();
    const left = document.querySelector('[data-drawer="left"]')!;
    await vi.waitFor(() =>
      expect(left.querySelector('[data-testid="menu-drawer"]')).not.toBeNull()
    );
    expect(left.querySelector('[data-tour="main-menu-About"]')).not.toBeNull();
    expect(
      left
        .querySelector('[data-testid="menu-drawer"]')!
        .compareDocumentPosition(navbar()!)
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    // Closed, its menu button starts the header
    await act(async () => button('Close the menu')!.click());
    expect(buttons(header())[0]).toBe('Open the menu');
    expect(last()).toBe('Open AI assistant');
  });

  it('has nothing at the end of the header in an edition with no assistant of its own', async () => {
    await renderLayout(STUDIO_PAGE, undefined, { assistant: false });
    expect(button('Open AI assistant')).toBeNull();
    expect(button('Open main menu')).toBeNull();
    expect(document.querySelector('[data-drawer="right"]')).toBeNull();
  });

  it("ends a phone's header with the robot, in studio and the app", async () => {
    screen(true);
    await renderLayout(STUDIO_PAGE);
    expect(buttons(header())[0]).toBe('Open the menu');
    expect(last()).toBe('Open AI assistant');

    act(() => useLayoutStore.setState({ header: false }));
    expect(buttons(header())[0]).toBe('Open the menu');
    expect(last()).toBe('Open AI assistant');
  });

  it('shows the header, with its menu button, while the navbar in its place is closed', async () => {
    await renderLayout(SIDEBAR_PAGE);
    expect(header()).toBeNull();
    await act(async () => button('Close the menu')!.click());
    expect(useLeftDrawer.getState().state).toBe('closed');
    expect(buttons(header())).toEqual([
      'Open the menu',
      'Go Home',
      'Open AI assistant',
    ]);

    await act(async () => button('Open the menu')!.click());
    expect(useLeftDrawer.getState().state).toBe('open');
    expect(header()).toBeNull();
  });
});

describe("a left drawer with a rail, as the app's sidebar", () => {
  const left = () =>
    document.querySelector<HTMLElement>('[data-drawer="left"]')!;
  const closeButton = (side: DrawerSide) =>
    document.querySelector(`[data-drawer="${side}"] .mantine-CloseButton-root`);

  it('has no close button, open or as its rail, and collapses to its rail where it would close, so the header stays away', async () => {
    const router = await renderLayout(RAIL_PAGE);
    expect(useLeftDrawer.getState().hasRail).toBe(true);
    expect(useLeftDrawer.getState().state).toBe('open');
    expect(
      left().querySelector('[data-testid="drawer-resizer"]')
    ).not.toBeNull();
    expect(closeButton('left')).toBeNull();
    expect(button('Close the menu')).toBeNull();

    act(() => useLeftDrawer.getState().close());
    expect(useLeftDrawer.getState().state).toBe('rail');
    expect(localStorage.getItem('drawer-left-state')).toBe('rail');
    expect(left().inert).toBe(false);
    expect(closeButton('left')).toBeNull();
    expect(header()).toBeNull();
    act(() => useLeftDrawer.getState().setState('closed'));
    expect(useLeftDrawer.getState().state).toBe('rail');
    act(() => useLeftDrawer.getState().toggle());
    expect(useLeftDrawer.getState().state).toBe('rail');

    // The assistant has no rail, so its close button closes it
    await act(async () => useRightDrawer.getState().open());
    act(() => (closeButton('right') as HTMLButtonElement).click());
    expect(useRightDrawer.getState().state).toBe('closed');

    // A page whose navbar has none, as studio's, closes it again
    await navigated(router, () => router.navigate({ to: '/other' }));
    expect(useLeftDrawer.getState().hasRail).toBe(false);
    act(() => useLeftDrawer.getState().setState('open'));
    await act(async () => button('Close the menu')!.click());
    expect(useLeftDrawer.getState().state).toBe('closed');
  });

  it("opens a state kept as closed as its rail, from each of the device's memories", async () => {
    // As the page loaded it, before the shell knew of the rail
    localStorage.setItem('drawer-left-state', 'closed');
    useLeftDrawer.setState({ state: 'closed' });
    await renderLayout(RAIL_PAGE);
    expect(useLeftDrawer.getState().state).toBe('rail');
    expect(header()).toBeNull();
    // Read so, and kept so once it changes
    expect(localStorage.getItem('drawer-left-state')).toBe('closed');
    act(() => useLeftDrawer.getState().setState('open'));
    expect(localStorage.getItem('drawer-left-state')).toBe('open');

    localStorage.setItem('drawer-left-state.dagboards', 'closed');
    act(() => useLeftDrawer.getState().remember('dagboards', 'open'));
    expect(useLeftDrawer.getState().state).toBe('rail');

    localStorage.setItem('drawer-left-state', 'closed');
    act(() => loadDrawers());
    expect(useLeftDrawer.getState().state).toBe('rail');
    // The assistant's is closed as it was
    expect(useRightDrawer.getState().state).toBe('closed');
  });

  it('has no close button on a phone either, where the scrim, Escape and a swipe close its sheet', async () => {
    screen(true);
    await renderLayout(RAIL_PAGE);
    const open = () => act(async () => useLeftDrawer.getState().open());
    await open();
    expect(left().getAttribute('data-sheet')).toBe('true');
    expect(closeButton('left')).toBeNull();

    await act(async () =>
      document
        .querySelector<HTMLElement>('[data-testid="drawer-scrim"]')!
        .click()
    );
    expect(useLeftDrawer.getState().sheet).toBe(false);

    await open();
    act(() => {
      left().dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })
      );
    });
    expect(useLeftDrawer.getState().sheet).toBe(false);

    await open();
    act(() => {
      left().dispatchEvent(
        new MouseEvent('pointerdown', {
          bubbles: true,
          clientX: 200,
          clientY: 300,
        })
      );
      left().dispatchEvent(
        new MouseEvent('pointermove', {
          bubbles: true,
          clientX: 120,
          clientY: 310,
        })
      );
    });
    expect(useLeftDrawer.getState().sheet).toBe(false);

    // Closing it there puts the sheet away, and keeps the wide screen's state
    await open();
    act(() => useLeftDrawer.getState().close());
    expect(useLeftDrawer.getState()).toMatchObject({
      sheet: false,
      state: 'open',
    });
  });

  it('puts its sheet away on a phone once it opens a dialog, as Settings, so the dialogs that Settings hands over to show over the page', async () => {
    screen(true);
    await renderLayout(RAIL_PAGE);
    await act(async () => useLeftDrawer.getState().open());
    expect(left().getAttribute('data-sheet')).toBe('true');

    act(() => openSettings('sources'));
    expect(useLeftDrawer.getState().sheet).toBe(false);
    // Settings hands over to Add a source, which a sheet opened since doesn't cover either
    await act(async () => useLeftDrawer.getState().open());
    act(() =>
      useOverlayStore
        .getState()
        .setActiveOverlay({ type: 'addWorkspaceSource' })
    );
    expect(useLeftDrawer.getState().sheet).toBe(false);
    act(() => useOverlayStore.getState().setActiveOverlay(null));
  });
});

describe("a brick's page's top bar", () => {
  const bar = () =>
    document.querySelector<HTMLElement>('[data-testid="brick-bar"]');
  const BRICK_PAGE = { ...SIDEBAR_PAGE, pageTitle: 'times21' };

  it("has its name, after Your bricks, which opens the spotlight on them, and the header's assistant last, and no main menu", async () => {
    await renderLayout(BRICK_PAGE, <BrickBar />);
    expect(bar()!.textContent).toBe('Your bricks/times21');
    expect(buttons(bar()).at(-1)).toBe('Open AI assistant');
    expect(button('Open main menu')).toBeNull();

    await act(async () => bar()!.querySelector('button')!.click());
    expect(useLayoutStore.getState().spotlightSearchType).toBe('functions');
  });

  it('has nothing on its right on a phone, whose header has the menu button and the assistant', async () => {
    screen(true);
    await renderLayout(BRICK_PAGE, <BrickBar />);
    expect(bar()!.querySelector('[aria-label="Open AI assistant"]')).toBeNull();
    expect(buttons(header())[0]).toBe('Open the menu');
    expect(buttons(header()).at(-1)).toBe('Open AI assistant');
  });

  it.each([
    ['in the top bar', false],
    ["in a phone's header", true],
  ])(
    "has the assistant's tooltip %s, which says what a click does and closes once clicked",
    async (_, phone) => {
      screen(phone);
      await renderLayout(BRICK_PAGE, <BrickBar />);
      // Read anew, as opening the drawer may draw it again
      const toggle = () =>
        (phone ? header() : bar())!.querySelector<HTMLElement>(
          '[aria-label="Open AI assistant"]'
        )!;
      const tooltip = () =>
        document.querySelector<HTMLElement>('[role="tooltip"]')?.textContent;
      const hover = () =>
        act(async () => {
          toggle().dispatchEvent(
            new MouseEvent('mouseover', { bubbles: true })
          );
          toggle().dispatchEvent(
            new MouseEvent('mouseenter', { bubbles: false })
          );
        });
      // React hears of a leave from a mouseout to another element
      const leave = () =>
        act(async () =>
          toggle().dispatchEvent(
            new MouseEvent('mouseout', {
              bubbles: true,
              relatedTarget: document.body,
            })
          )
        );

      await hover();
      await vi.waitFor(() => expect(tooltip()).toBe('Open AI assistant'));

      await act(async () => toggle().click());
      expect(toggle().getAttribute('aria-pressed')).toBe('true');
      await vi.waitFor(() => expect(tooltip()).toBeUndefined());

      // Back over it, the tooltip says a click closes the assistant, whose name stays
      await leave();
      await hover();
      await vi.waitFor(() => expect(tooltip()).toBe('Close AI assistant'));
      expect(toggle().getAttribute('aria-label')).toBe('Open AI assistant');
    }
  );

  it("has no assistant's button in an edition with no assistant of its own", async () => {
    await renderLayout(BRICK_PAGE, <BrickBar />, { assistant: false });
    expect(bar()!.textContent).toBe('Your bricks/times21');
    expect(bar()!.querySelector('button[aria-label]')).toBeNull();
  });

  it("has a Link Brick's kind after its name, and a Logic Brick's none", async () => {
    await renderLayout(
      BRICK_PAGE,
      <BrickBar metadata={{ kind: 'link', secrets: ['TWELVEDATA_API_KEY'] }} />
    );
    expect(bar()!.textContent).toBe('Your bricks/times21Link Brick');
    expect(bar()!.querySelector('[data-testid="brick-kind"]')).not.toBeNull();
  });

  it("has no kind for a Logic Brick, or a brick that isn't saved", async () => {
    await renderLayout(BRICK_PAGE, <BrickBar metadata={{ kind: '' }} />);
    expect(bar()!.querySelector('[data-testid="brick-kind"]')).toBeNull();
  });

  it("isn't on a page with the header, as studio's", async () => {
    await renderLayout({ ...STUDIO_PAGE, pageTitle: 'times21' }, <BrickBar />);
    expect(bar()).toBeNull();
  });

  it("has a saved brick's star beside its name, which stars and unstars it in the user settings", async () => {
    let stored: UserSettingsJson = {
      siteAppearance: { styles: { favoriteBricks: ['_private/plus21'] } },
    };
    const saveUserSettings = vi.fn(
      async (_org: string, _bucket: string, settings: UserSettingsJson) => {
        stored = settings;
      }
    );
    const backend = fakeBackend({
      settingsRepository: {
        getUserSettings: async () => stored,
        saveUserSettings,
        getAppearance: async () => {
          throw new Response('{"code":5}', { status: 404 });
        },
      },
    });
    await renderLayout(
      BRICK_PAGE,
      <BrickBar functionId="_private/times21" />,
      {},
      backend
    );
    const star = () =>
      bar()!.querySelector<HTMLButtonElement>('[data-tour="brick-bar-star"]')!;
    await vi.waitFor(() =>
      expect(star().getAttribute('aria-label')).toBe('Add to favorites')
    );
    // Beside the name, before the buttons
    expect(buttons(bar())[0]).toBe('Add to favorites');
    expect(star().hasAttribute('aria-pressed')).toBe(false);

    await act(async () => star().click());
    await vi.waitFor(() =>
      expect(star().getAttribute('aria-label')).toBe('Remove from favorites')
    );
    expect(star().hasAttribute('aria-pressed')).toBe(false);
    expect(stored.siteAppearance?.styles).toEqual(
      expect.objectContaining({
        favoriteBricks: ['_private/plus21', '_private/times21'],
      })
    );

    await act(async () => star().click());
    await vi.waitFor(() =>
      expect(star().getAttribute('aria-label')).toBe('Add to favorites')
    );
    expect(stored.siteAppearance?.styles).toEqual(
      expect.objectContaining({ favoriteBricks: ['_private/plus21'] })
    );
    expect(saveUserSettings).toHaveBeenCalledTimes(2);
  });

  it('has no star for a new brick', async () => {
    await renderLayout(BRICK_PAGE, <BrickBar functionId="" />);
    expect(bar()!.querySelector('[data-tour="brick-bar-star"]')).toBeNull();
  });
});

describe("a brick's top bar's buttons", () => {
  const bar = () =>
    document.querySelector<HTMLElement>('[data-testid="brick-bar"]')!;
  const BRICK_PAGE = { ...SIDEBAR_PAGE, pageTitle: 'times21' };
  const ENABLED = { isDisabled: false, reasons: [] };
  // An edition that puts the workspace in a git repo, as the single-user one does
  const WITH_BUNDLES = fakeBackend({
    settingsRepository: {
      getUserSettings: async () => ({}),
      getAppearance: async () => {
        throw new Response('{"code":5}', { status: 404 });
      },
    },
    bundles: { export: async () => new Uint8Array() },
  });
  const labels = () =>
    [...bar().querySelectorAll('button[aria-label]')].map((b) =>
      b.getAttribute('aria-label')
    );

  function brick(actions: Partial<BrickBarActions> = {}) {
    const given: BrickBarActions = {
      name: 'times21',
      run: ENABLED,
      isComputing: false,
      onRun: vi.fn(),
      onStop: vi.fn(),
      save: ENABLED,
      isSaving: false,
      onSave: vi.fn(),
      remove: ENABLED,
      isDeleting: false,
      onDelete: vi.fn(),
      ...actions,
    };
    act(() => useBrickBarStore.setState({ actions: given }));
    return given;
  }

  afterEach(() => {
    useBrickBarStore.setState({ actions: undefined });
  });

  it('has Run, Save, Share and ⋯, then the assistant, as icons whose names a screen reader reads, each a button the keyboard reaches', async () => {
    await renderLayout(BRICK_PAGE, <BrickBar />, {}, WITH_BUNDLES);
    const given = brick();
    expect(labels()).toEqual([
      'Run',
      'Save',
      'Share',
      'More',
      'Open AI assistant',
    ]);
    for (const label of ['Run', 'Save', 'Share', 'More']) {
      const icon = bar().querySelector<HTMLButtonElement>(
        `[aria-label="${label}"]`
      )!;
      expect(icon.tagName).toBe('BUTTON');
      expect(icon.tabIndex).toBe(0);
      expect(icon.textContent).toBe('');
    }

    await act(async () => button('Run')!.click());
    expect(given.onRun).toHaveBeenCalledOnce();
    await act(async () => button('Save')!.click());
    expect(given.onSave).toHaveBeenCalledOnce();
    await act(async () => button('Share')!.click());
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'shareRepo',
    });
  });

  it('has no keys in its tooltips, which only the shortcuts dialog shows', async () => {
    await renderLayout(BRICK_PAGE, <BrickBar />, {}, KEYS_SHOWN);
    brick();
    const tooltipOf = async (label: string) => {
      await act(async () => {
        button(label)!.dispatchEvent(
          new MouseEvent('mouseover', { bubbles: true })
        );
        button(label)!.dispatchEvent(
          new MouseEvent('mouseenter', { bubbles: false })
        );
      });
      const tooltip = await vi.waitFor(() => {
        const found = [...document.querySelectorAll('[role="tooltip"]')].find(
          (element) => element.textContent?.startsWith(label)
        );
        expect(found).toBeDefined();
        return found!;
      });
      await act(async () =>
        button(label)!.dispatchEvent(
          new MouseEvent('mouseleave', { bubbles: false })
        )
      );
      return tooltip.textContent;
    };

    expect(await tooltipOf('Run')).toBe('Run');
    expect(await tooltipOf('Save')).toBe('Save');
  });

  it("has Share for the brick's share tab where the page gives it, in place of Share via git", async () => {
    await renderLayout(BRICK_PAGE, <BrickBar />, {}, WITH_BUNDLES);
    const given = brick({ onShare: vi.fn() });
    expect(labels()).toEqual([
      'Run',
      'Save',
      'Share',
      'More',
      'Open AI assistant',
    ]);

    await act(async () => button('Share')!.click());
    expect(given.onShare).toHaveBeenCalledOnce();
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
  });

  it('has Stop while the brick computes, and no Share where the edition has no git repo', async () => {
    await renderLayout(BRICK_PAGE, <BrickBar />);
    const given = brick({ isComputing: true });
    expect(labels()).toEqual(['Stop', 'Save', 'More', 'Open AI assistant']);
    await act(async () => button('Stop')!.click());
    expect(given.onStop).toHaveBeenCalledOnce();
    expect(given.onRun).not.toHaveBeenCalled();
  });

  it("has Run and no Save on a pinned git brick's page, which saves nothing", async () => {
    await renderLayout(BRICK_PAGE, <BrickBar />);
    brick({ save: undefined });
    expect(labels()).toEqual(['Run', 'More', 'Open AI assistant']);
  });

  it("does nothing on a disabled button, and its ⋯ has Delete brick, or says why it can't", async () => {
    await renderLayout(BRICK_PAGE, <BrickBar />);
    const given = brick({
      save: { isDisabled: true, reasons: ['Nothing to save'] },
      remove: {
        isDisabled: true,
        reasons: ['A new brick has nothing to delete'],
      },
    });
    expect(button('Save')!.getAttribute('aria-disabled')).toBe('true');
    await act(async () => button('Save')!.click());
    expect(given.onSave).not.toHaveBeenCalled();

    await act(async () => button('More')!.click());
    const menu = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>(
        '[data-tour="brick-bar-more-menu"]'
      );
      expect(found).not.toBeNull();
      return found!;
    });
    expect(menu.textContent).toContain('Delete brick');
    expect(menu.textContent).toContain('A new brick has nothing to delete');
    expect(
      menu
        .querySelector('[data-tour="brick-more-delete"]')!
        .hasAttribute('data-disabled')
    ).toBe(true);
  });

  it('keeps Run, Save, Share and ⋯ on a phone at 390 px, whose header has the assistant', async () => {
    screen(true);
    await renderLayout(BRICK_PAGE, <BrickBar />, {}, WITH_BUNDLES);
    brick();
    expect(labels()).toEqual(['Run', 'Save', 'Share', 'More']);
    expect(
      header()!.querySelector('[aria-label="Open AI assistant"]')
    ).not.toBeNull();
  });
});

// Both drawers, which work the same way: the left one, the menu, and the right one, the
// assistant's
describe.each([
  {
    side: 'left' as DrawerSide,
    store: useLeftDrawer,
    name: 'menu',
    toggle: 'Open the menu',
    // The page's navbar's width until it's resized, and its narrowest
    width: 272,
    min: 240,
    // The key that widens it, towards the page
    wider: 'ArrowRight',
    narrower: 'ArrowLeft',
  },
  {
    side: 'right' as DrawerSide,
    store: useRightDrawer,
    name: 'assistant',
    toggle: 'Open AI assistant',
    width: 360,
    min: 320,
    wider: 'ArrowLeft',
    narrower: 'ArrowRight',
  },
])(
  'the $side drawer',
  ({ side, store, name, toggle, width, min, wider, narrower }) => {
    const shell = side === 'left' ? 'navbar' : 'aside';
    // Mantine's styles for the shell, where the page's room beside each drawer is set
    const shellStyles = () =>
      [...document.querySelectorAll('style')]
        .map((style) => style.textContent ?? '')
        .join('\n');
    const drawer = () =>
      document.querySelector<HTMLElement>(`[data-drawer="${side}"]`)!;
    const resizer = () =>
      drawer().querySelector<HTMLElement>('[data-testid="drawer-resizer"]');
    const close = () =>
      drawer().querySelector<HTMLButtonElement>(
        `[aria-label="Close the ${name}"]`
      );
    const key = (target: Element, init: KeyboardEventInit) =>
      act(() => {
        target.dispatchEvent(
          new KeyboardEvent('keydown', { bubbles: true, ...init })
        );
      });
    const open = () => act(async () => store.getState().open());
    const offset = () =>
      new RegExp(`--app-shell-${shell}-offset:\\s*calc\\(${width / 16}rem`);

    it(`docks, so the page beside it narrows by its width, ${width} px at first, and its close button at its outer top corner closes it`, async () => {
      await renderLayout(SIDEBAR_PAGE);
      if (side === 'right') {
        expect(shellStyles()).toMatch(/--app-shell-aside-offset:\s*0px/);
        await open();
      }
      expect(shellStyles()).toMatch(offset());
      expect(drawer().getAttribute('aria-label')).toBe(
        name.charAt(0).toUpperCase() + name.slice(1)
      );
      expect(close()!.getAttribute('data-side')).toBe(side);

      await act(async () => close()!.click());
      expect(store.getState().state).toBe('closed');
      expect(localStorage.getItem(`drawer-${side}-state`)).toBe('closed');
      expect(shellStyles()).toMatch(
        new RegExp(`--app-shell-${shell}-offset:\\s*0px`)
      );
      expect(drawer().inert).toBe(true);
    });

    it(`resizes from its handle on its inner edge, from ${min} px to half the window, which the device keeps, and a double-click resets it`, async () => {
      await renderLayout(SIDEBAR_PAGE);
      if (side === 'right') {
        expect(resizer()).toBeNull();
        await open();
      }
      const handle = resizer()!;
      expect(handle.getAttribute('role')).toBe('separator');
      expect(handle.getAttribute('aria-label')).toBe(`Resize the ${name}`);
      expect(handle.getAttribute('data-side')).toBe(side);
      expect(handle.getAttribute('aria-valuenow')).toBe(String(width));
      expect(handle.getAttribute('aria-valuemin')).toBe(String(min));
      expect(handle.getAttribute('aria-valuemax')).toBe(
        String(window.innerWidth / 2)
      );

      // Its inner edge's arrow widens it, the other narrows it, Shift by more, Home and End to its ends
      key(handle, { key: wider });
      expect(store.getState().width).toBe(width + 16);
      // With Alt or ⌘, an arrow is the browser's Back or Forward
      key(handle, { key: wider, altKey: true });
      key(handle, { key: wider, metaKey: true });
      expect(store.getState().width).toBe(width + 16);
      key(handle, { key: narrower, shiftKey: true });
      expect(store.getState().width).toBe(Math.max(min, width - 48));
      key(handle, { key: 'Home' });
      expect(store.getState().width).toBe(min);
      key(handle, { key: narrower });
      expect(store.getState().width).toBe(min);
      key(handle, { key: 'End' });
      expect(store.getState().width).toBe(window.innerWidth / 2);
      expect(localStorage.getItem(`drawer-${side}-width`)).toBe(
        String(window.innerWidth / 2)
      );
      expect(resizer()!.getAttribute('aria-valuenow')).toBe(
        String(window.innerWidth / 2)
      );

      act(() => {
        handle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      });
      expect(store.getState().width).toBeUndefined();
      expect(localStorage.getItem(`drawer-${side}-width`)).toBeNull();
      expect(resizer()!.getAttribute('aria-valuenow')).toBe(String(width));
    });

    it('draws a width kept for a wider window at half of a narrower one', async () => {
      store.setState({ state: 'open', width: 2000 });
      await renderLayout(SIDEBAR_PAGE);
      expect(resizer()!.getAttribute('aria-valuenow')).toBe(
        String(window.innerWidth / 2)
      );
    });

    it("takes its state from the device's memory, and keeps each memory's apart", async () => {
      localStorage.setItem(`drawer-${side}-state.dagboards`, 'closed');
      act(() => store.getState().remember('dagboards', 'open'));
      expect(store.getState()).toMatchObject({
        state: 'closed',
        memory: 'dagboards',
      });
      act(() => store.getState().setState('open'));
      expect(localStorage.getItem(`drawer-${side}-state.dagboards`)).toBe(
        'open'
      );
      expect(localStorage.getItem(`drawer-${side}-state`)).toBeNull();

      act(() => store.getState().remember('', 'rail'));
      expect(store.getState().state).toBe('rail');
    });

    it('moves the focus into it as it opens, and back to its toggle as it closes', async () => {
      store.setState({ state: 'closed' });
      // Where the header has both toggles
      await renderLayout(STUDIO_PAGE);
      const opener = button(toggle)!;
      opener.focus();
      await act(async () => opener.click());
      // The drawer itself, or what in it takes the focus as it shows, such as the assistant's input
      // once its lazy panel loads, which can be before or after the drawer takes it
      await vi.waitFor(() =>
        expect(drawer().contains(document.activeElement)).toBe(true)
      );
      expect(drawer().inert).toBe(false);

      await act(async () => close()!.click());
      await vi.waitFor(() =>
        expect(document.activeElement?.getAttribute('aria-label')).toBe(toggle)
      );
    });

    it('keeps the focus with what in it took it next, from a dialog over it that gives it back to the drawer as it closes', async () => {
      store.setState({ state: 'closed' });
      await renderLayout(STUDIO_PAGE);
      await act(async () => button(toggle)!.click());
      await vi.waitFor(() =>
        expect(drawer().contains(document.activeElement)).toBe(true)
      );
      // The dialog takes the focus, then what's in the drawer, as the assistant's input once an AI
      // is linked, then the dialog gives it back to what had it as the dialog opened
      const dialog = document.body.appendChild(
        document.createElement('button')
      );
      act(() => dialog.focus());
      const inside = close()!;
      act(() => inside.focus());
      act(() => drawer().focus());
      expect(document.activeElement).toBe(inside);
      dialog.remove();
    });

    it("is hidden by the dagboard's full view, which keeps what the user chose, and its toggle opens it there", async () => {
      store.setState({ state: 'open' });
      await renderLayout(SIDEBAR_PAGE);
      expect(shellStyles()).toMatch(offset());
      act(() => {
        useLayoutStore.setState({ dashboardFullView: true });
        store.getState().hide();
      });
      expect(shellStyles()).not.toMatch(offset());
      expect(store.getState().state).toBe('open');

      act(() => store.getState().toggle());
      expect(shellStyles()).toMatch(offset());
      act(() => store.getState().hide());
      act(() => {
        useLayoutStore.setState({ dashboardFullView: false });
        store.getState().show();
      });
      expect(shellStyles()).toMatch(offset());
    });

    describe('on a phone', () => {
      const scrim = () =>
        document.querySelector<HTMLElement>('[data-testid="drawer-scrim"]');
      const sheet = () => store.getState().sheet;

      it("is a sheet over the page, with no handle, that its toggle opens and the scrim and its close button close, which the device doesn't keep", async () => {
        screen(true);
        await renderLayout(SIDEBAR_PAGE);
        const state = store.getState().state;
        expect(scrim()).toBeNull();
        await act(async () => button(toggle)!.click());
        expect(sheet()).toBe(true);
        expect(drawer().getAttribute('data-sheet')).toBe('true');
        expect(resizer()).toBeNull();
        expect(scrim()).not.toBeNull();

        await act(async () => scrim()!.click());
        expect(sheet()).toBe(false);
        expect(scrim()).toBeNull();

        await open();
        await act(async () => close()!.click());
        expect(sheet()).toBe(false);
        expect(store.getState().state).toBe(state);
        expect(localStorage.getItem(`drawer-${side}-state`)).toBeNull();
      });

      it("closes with Escape and with a swipe towards its edge, and not with a swipe along it, which doesn't drag what it starts on", async () => {
        screen(true);
        await renderLayout(SIDEBAR_PAGE);
        await open();
        key(drawer(), { key: 'Escape' });
        expect(sheet()).toBe(false);

        await open();
        const outwards = side === 'left' ? -1 : 1;
        // jsdom has no PointerEvent, and React reads a mouse event's position for it
        const swipe = (dx: number, dy: number) =>
          act(() => {
            drawer().dispatchEvent(
              new MouseEvent('pointerdown', {
                bubbles: true,
                clientX: 200,
                clientY: 300,
              })
            );
            drawer().dispatchEvent(
              new MouseEvent('pointermove', {
                bubbles: true,
                clientX: 200 + dx,
                clientY: 300 + dy,
              })
            );
            drawer().dispatchEvent(
              new MouseEvent('pointerup', { bubbles: true })
            );
          });
        swipe(80 * outwards, 120);
        expect(sheet()).toBe(true);
        swipe(-80 * outwards, 0);
        expect(sheet()).toBe(true);
        const drag = new Event('dragstart', {
          bubbles: true,
          cancelable: true,
        });
        act(() => void drawer().dispatchEvent(drag));
        expect(drag.defaultPrevented).toBe(true);
        swipe(80 * outwards, 10);
        expect(sheet()).toBe(false);
      });

      it('keeps the page and the header under it inert while it is open, so the focus stays in it, and gives them back as it closes', async () => {
        screen(true);
        await renderLayout(SIDEBAR_PAGE);
        // React sets the attribute, which jsdom keeps without the property
        const inert = (selector: string) =>
          document.querySelector(selector)!.hasAttribute('inert');
        const page = () => inert('.mantine-AppShell-main');
        const header = () => inert('.mantine-AppShell-header');
        expect(page()).toBe(false);
        expect(header()).toBe(false);

        await open();
        expect(page()).toBe(true);
        expect(header()).toBe(true);
        expect(drawer().inert).toBe(false);

        key(drawer(), { key: 'Escape' });
        expect(sheet()).toBe(false);
        expect(page()).toBe(false);
        expect(header()).toBe(false);
      });

      it('is the only sheet: opening it closes the other side', async () => {
        screen(true);
        await renderLayout(SIDEBAR_PAGE);
        const other = side === 'left' ? useRightDrawer : useLeftDrawer;
        act(() => other.getState().open());
        await open();
        expect(sheet()).toBe(true);
        expect(other.getState().sheet).toBe(false);
      });
    });
  }
);

describe("the assistant's drawer", () => {
  const key = (target: Element, init: KeyboardEventInit) =>
    act(() => {
      target.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, ...init })
      );
    });
  const shown = () => useRightDrawer.getState().state === 'open';

  it('opens and closes with Ctrl/⌘+I, but not while the focus is in a field', async () => {
    await renderLayout(SIDEBAR_PAGE);
    key(document.body, { key: 'i', ctrlKey: true });
    expect(shown()).toBe(true);
    key(document.body, { key: 'i', ctrlKey: true });
    expect(shown()).toBe(false);

    const field = document.createElement('input');
    container.appendChild(field);
    field.focus();
    key(field, { key: 'i', ctrlKey: true });
    expect(shown()).toBe(false);
  });

  it('has no shortcut in an edition with no assistant', async () => {
    await renderLayout(SIDEBAR_PAGE, undefined, { assistant: false });
    key(document.body, { key: 'i', ctrlKey: true });
    expect(shown()).toBe(false);
  });

  it('a link in the left sheet closes it, and the assistant stays as it was', async () => {
    screen(true);
    const router = await renderLayout(SIDEBAR_PAGE);
    act(() => useLeftDrawer.getState().open());
    expect(useLeftDrawer.getState().sheet).toBe(true);
    await navigated(router, () => router.navigate({ to: '/other' }));
    expect(useLeftDrawer.getState().sheet).toBe(false);
  });
});
