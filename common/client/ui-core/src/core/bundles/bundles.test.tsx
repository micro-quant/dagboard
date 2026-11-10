// @vitest-environment jsdom
// jsdom provides the browser globals that React, Mantine and the router read.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { notifications } from '@mantine/notifications';
import {
  Code,
  errorResponse,
  type AssistantKeyStatus,
  type BundleImport,
  type BundleOrigin,
  type BundlePreview,
  type Bundles,
  type BundleWidget,
  type UntrustedFile,
  type CodeReview,
  type CodeReviewResult,
  type CodeScan,
  type NamedObjectMetadataJson,
} from '@microquant/api-core';
import { LIBRARY_BUCKET, ROOT_ORG } from '@microquant/contracts/names';
import type {
  AppearanceJson,
  UserSettingsJson,
} from '@microquant/contracts/shared/settings';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  type AnyRouter,
} from '@tanstack/react-router';
import { createRoot, type Root } from 'react-dom/client';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';

import DashboardsPage from '../../dashboards/dashboards-page/DashboardsPage.tsx';
import useDashboardSaver from '../../dashboards/hooks/useDashboardSaver.ts';
import type { DefaultAppearance } from '../appearance/Appearance.types.ts';
import {
  AppearanceProvider,
  useAppearanceStore,
} from '../appearance/AppearanceProvider.tsx';
import { BackendProvider } from '../backend/BackendProvider.tsx';
import { fakeBackend, type FakePorts } from '../backend/fake-backend.ts';
import {
  blurWhenDisabled,
  focusFromKeyboard,
  stopBlurring,
} from '../hooks/useBusyFocus.testing.ts';
import useOverlayStore from '../hooks/useOverlayStore.ts';
import MenuDrawer from '../layouts/main-layout/drawers/MenuDrawer.tsx';
import {
  ShellSlotsProvider,
  type ShellSlots,
} from '../layouts/main-layout/ShellSlots.tsx';
import { CombinedOverlays } from '../overlays/CombinedOverlays.tsx';
import type { Scope } from '../tenant/scope.ts';
import { TenantProvider } from '../tenant/TenantProvider.tsx';
import { queryClient } from '../utils/queryClient.tsx';
import { openSource } from './sources/sources.ts';
import { useUntrustedStore } from './untrusted/untrusted-store.ts';
import { useBundleExport, useBundleStore } from './useBundleExport.ts';

// Iconify fetches icons over the network, so a test sees each one it would load, and where
const icons: string[] = [];
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon({ icon }: { icon: string }, _ref) {
    icons.push(icon);
    return <svg data-iconify={icon} />;
  }),
}));

// The overlays these tests don't use
vi.mock('./../overlays/spotlight/AppSpotlight.tsx', () => ({
  AppSpotlight: () => null,
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// A scope with no orgs, as the single-user edition provides it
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
    untrustedPreview: (dashboardId) => `/preview/${dashboardId}`,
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

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) =>
  new Date(Date.now() - days * DAY).toISOString();
const today = () => {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

const ZIP = new Uint8Array([80, 75, 3, 4, 1, 2, 3]);

/** A dagboard as the store lists it. */
const listed = (name: string, savedAt: string): NamedObjectMetadataJson => ({
  org: 'local',
  bucket: 'mine',
  name,
  value: {
    mtimeUtc: savedAt,
    searchMetadata: { singleValue: {}, multiValue: {} },
  },
});

// A backup of the user's workspace, which imports as it is
const PREVIEW: BundlePreview = {
  formatVersion: 1,
  readable: true,
  edition: 'single-user',
  build: 'dev',
  backup: true,
  runtimes: [],
  dagboards: [
    {
      id: 'prices',
      searchMetadata: {
        singleValue: { description: 'Daily prices', icon: 'tabler:coin' },
        multiValue: { tags: { items: ['markets', 'daily'] } },
      },
      snapshot: true,
      exists: true,
    },
    { id: 'rates', searchMetadata: null, snapshot: false, exists: false },
  ],
  functions: [
    { id: 'mine/clean', exists: false },
    { id: 'mine/load', exists: true },
  ],
  data: [
    { path: 'a.csv', exists: false },
    { path: 'b.csv', exists: true },
    { path: 'c.csv', exists: false },
  ],
  settings: [
    { type: 'mq.settings.Appearance', id: 'studio.settings', exists: false },
    { type: 'mq.settings.UserSettings', id: 'studio.settings', exists: true },
  ],
  missingRuntimes: [{ org: ROOT_ORG, bucket: LIBRARY_BUCKET, name: 'r-4' }],
  missingBricks: [`${ROOT_ORG}.${LIBRARY_BUCKET}/plots/plot.line`],
};

const IMPORTED: BundleImport = {
  imported: {
    dagboards: ['rates'],
    functions: ['mine/clean'],
    data: [],
    settings: [],
  },
  skipped: {
    dagboards: ['prices'],
    functions: ['mine/load'],
    data: [],
    settings: ['mq.settings.UserSettings'],
  },
  missingRuntimes: [],
  missingBricks: [`${ROOT_ORG}.${LIBRARY_BUCKET}/plots/plot.line`],
};

// The outside widget packages a bundle carries: one of them is installed, and the other
// can't be, since an installed package has its widget's type
const WIDGETS: BundleWidget[] = [
  {
    name: '@acme/candlestick',
    version: '1.2.0',
    sha256: 'ab'.repeat(32),
    license: 'MIT',
    repository: 'https://github.com/acme/candlestick',
    kind: 'visualization',
    subType: 'Candlestick',
    exists: true,
  },
  {
    name: '@acme/symbol',
    version: '0.3.0',
    sha256: 'cd'.repeat(32),
    license: 'Apache-2.0',
    repository: 'https://github.com/acme/symbol',
    kind: 'input',
    subType: 'Symbol Input',
    exists: false,
    refused:
      "its widget's type, Symbol Input, is @other/symbol's, which is installed",
  },
];

// The overlays load lazily: their modules load once, before the tests, so they appear at once
beforeAll(async () => {
  await import('../user-settings/SettingsDialog.tsx');
  await import('./BundleOverlays.tsx');
});

let container: HTMLDivElement;
let root: Root;
let router: AnyRouter;
let dagboards: NamedObjectMetadataJson[];
let stored: UserSettingsJson | null;
let appearance: AppearanceJson | null;
let clicked: { download: string; href: string }[];
let blobs: Blob[];

beforeEach(() => {
  globalThis.ResizeObserver = vi.fn(
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  ) as unknown as typeof ResizeObserver;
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
  // Mantine's scroll areas scroll into view
  Element.prototype.scrollIntoView = vi.fn();
  // jsdom has no object URLs
  blobs = [];
  Object.assign(URL, {
    createObjectURL: vi.fn((blob: Blob) => {
      blobs.push(blob);
      return `blob:${blobs.length}`;
    }),
    revokeObjectURL: vi.fn(),
  });
  clicked = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    if (this.download) {
      clicked.push({ download: this.download, href: this.href });
    }
  });
  icons.length = 0;
  dagboards = [];
  stored = null;
  appearance = null;
  queryClient.clear();
  useOverlayStore.setState({ activeOverlay: null });
  useBundleStore.setState({ status: null });
  useUntrustedStore.getState().discard();
  // Mantine keeps its notifications between renders
  act(() => notifications.clean());
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  stopBlurring();
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  // @ts-expect-error the tests add them
  delete URL.createObjectURL;
  // @ts-expect-error as above
  delete URL.revokeObjectURL;
});

/** The bundles port of a test, faked. */
type FakeBundles = { [M in keyof Bundles]: Mock<Bundles[M]> };

function fakeBundles(methods: Partial<FakeBundles> = {}): FakeBundles {
  return {
    export: vi.fn<Bundles['export']>(async () => ZIP),
    exportRepo: vi.fn<Bundles['exportRepo']>(async () => ZIP),
    preview: vi.fn<Bundles['preview']>(async () => PREVIEW),
    import: vi.fn<Bundles['import']>(async () => IMPORTED),
    source: vi.fn<Bundles['source']>(async () => null),
    trust: vi.fn<Bundles['trust']>(async () => {
      throw new Error('not trusted here');
    }),
    listSources: vi.fn<Bundles['listSources']>(async () => []),
    update: vi.fn<Bundles['update']>(async () => {
      throw new Error('not updated here');
    }),
    openSandbox: vi.fn<Bundles['openSandbox']>(async () => {
      throw new Error('no sandbox here');
    }),
    pushRepo: vi.fn<Bundles['pushRepo']>(async () => {
      throw new Error('not pushed here');
    }),
    ...methods,
  };
}

/**
 * Renders the open main menu, the page at `path` (the dagboards' list at /dashboards) and the
 * overlays, over a backend with the bundles given, if any, and the other ports given.
 */
async function render(
  path: string,
  bundles?: Partial<Bundles>,
  slots: ShellSlots = {},
  ports: FakePorts = {}
) {
  const backend = fakeBackend({
    ...ports,
    ...(bundles && { bundles }),
    dagboardRepository: {
      listSummaries: async () => [...dagboards],
      put: async () => undefined,
      ...ports.dagboardRepository,
    },
    settingsRepository: {
      getUserSettings: async () => stored ?? {},
      saveUserSettings: async (_org, _bucket, settings) => {
        stored = settings;
      },
      getAppearance: async () => {
        if (appearance === null) {
          throw new Response('{"code":5}', { status: 404 });
        }
        return appearance;
      },
    },
  });
  const rootRoute = createRootRoute({
    component: () => (
      <>
        <MenuDrawer />
        <Saver />
        <Outlet />
        <CombinedOverlays />
      </>
    ),
  });
  router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({
        path: '/',
        getParentRoute: () => rootRoute,
        component: Home,
      }),
      createRoute({
        path: 'dashboards',
        getParentRoute: () => rootRoute,
        component: DashboardsPage,
      }),
      createRoute({
        path: 'dashboards/$bucket/$dashboardId',
        getParentRoute: () => rootRoute,
        component: () => <p>a dagboard</p>,
      }),
      createRoute({
        path: 'preview/$dashboardId',
        getParentRoute: () => rootRoute,
        component: () => <p>a preview</p>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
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
  await settle();
}

// The dagboard saver, as the dagboard page saves with it
let saver: ReturnType<typeof useDashboardSaver>;
function Saver() {
  saver = useDashboardSaver();
  return null;
}

/** Saves a dagboard as the dagboard page does, and lets the warning settle. */
async function saveDagboard() {
  await act(async () => {
    await saver.mutateAsync({
      org: 'local',
      bucket: 'mine',
      dashboardId: 'prices',
      dashboard: { dag: { arcs: [], nodes: {} } },
      searchMetadata: { singleValue: {}, multiValue: {} },
    });
  });
  await settle();
}

/** The home page, with the appearance's primary colour. */
function Home() {
  const primaryColor = useAppearanceStore((state) => state.state.primaryColor);
  return <p data-testid="home">home {String(primaryColor ?? '')}</p>;
}

/** Lets the lazy overlays load and the queries answer. */
async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
}

const menuLabels = () =>
  [...container.querySelectorAll('[data-menu-label]')].map(
    (label) => label.textContent
  );

const menuItems = () =>
  [...container.querySelectorAll('[data-tour^="main-menu-"]')].map(
    (item) => item.textContent
  );

const menuItem = (title: string) =>
  container.querySelector<HTMLButtonElement>(
    `[data-tour="main-menu-${title}"]`
  )!;

/** A button anywhere in the document, the portals included, by its text. */
const button = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent === text
  );

async function click(element: HTMLElement | undefined) {
  expect(element).toBeDefined();
  await act(async () => element!.click());
  await settle();
}

const modal = () => document.querySelector('.mantine-Modal-content');
const screenText = (testId: string) =>
  document.querySelector(`[data-testid="${testId}"]`)?.textContent;
/** The first save's warning, a notification. */
const warning = () =>
  [...document.querySelectorAll('.mantine-Notification-root')].find((n) =>
    n.textContent?.includes('kept only in this browser')
  ) ?? null;
/** The export reminder's state, as last saved. */
const savedReminder = () =>
  (
    stored?.siteAppearance?.styles as {
      exportReminder: { lastExport?: string; firstSaveWarning?: string };
    }
  ).exportReminder;

/** Opens the Settings dialog from the main menu, at Storage: the first, with no storage. */
async function openYourData() {
  await click(menuItem('User Settings'));
  expect(
    document
      .querySelector('[data-section="storage"]')
      ?.getAttribute('aria-current')
  ).toBe('true');
}

/** Opens the import modal, Restore from a backup, which Settings doesn't offer, from the overlay store. */
async function restore() {
  await act(async () =>
    useOverlayStore.getState().setActiveOverlay({ type: 'importBundle' })
  );
  await settle();
}

/** Picks a file in the import modal's file button. */
async function pickFile(name: string, bytes: Uint8Array) {
  const input = document.querySelector<HTMLInputElement>(
    '.mantine-Modal-content input[type="file"]'
  )!;
  expect(input.accept).toBe('.zip,application/zip');
  // jsdom's File has no arrayBuffer()
  const file = Object.assign(
    new File([bytes as Uint8Array<ArrayBuffer>], name),
    {
      arrayBuffer: async () => bytes.slice().buffer,
    }
  );
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
}

describe('without bundles', () => {
  it("shows no Workspace group, settings section or first save's warning", async () => {
    await render('/dashboards/mine/prices');
    await saveDagboard();

    expect(menuLabels()).toEqual([
      'Dagboards',
      'Logic Bricks',
      'Help & Settings',
    ]);
    expect(warning()).toBeNull();
    expect(stored).toBeNull();

    await click(menuItem('User Settings'));
    // No Data, so it opens at Appearance
    expect(
      [...document.querySelectorAll('[data-section]')].map((section) =>
        section.getAttribute('data-section')
      )
    ).toEqual(['appearance']);
    expect(document.body.textContent).not.toContain('Last export');
    expect(button('Export workspace')).toBeUndefined();
    expect(button('Restore from a backup')).toBeUndefined();
  });
});

describe('the entry points', () => {
  it("are no Workspace group, and no dagboard's export", async () => {
    await render('/dashboards/mine/prices', fakeBundles());

    // The workspace's export and import are in Settings' Storage
    expect(menuLabels()).toEqual([
      'Dagboards',
      'Logic Bricks',
      'Help & Settings',
    ]);
    expect(menuItems()).toEqual([
      'New Dagboard',
      'View Dagboard',
      'Edit Dagboard',
      'New Logic Brick',
      'Hide tips',
      'Keyboard shortcuts',
      'About',
      'User Settings',
    ]);
    expect(icons).not.toContain('tabler:file-export');
  });

  it('have no buttons of the workspace on the list', async () => {
    await render('/dashboards', fakeBundles());
    expect(menuItems()).toContain('New Dagboard');
    expect(button('Export workspace')).toBeUndefined();
    expect(button('Import a bundle')).toBeUndefined();
  });

  it("are no Export workspace or Restore from a backup in Settings' Storage", async () => {
    await render('/', fakeBundles());

    await openYourData();

    const text = document.querySelector(
      '[data-testid="settings-section"]'
    )!.textContent!;
    expect(text).not.toContain('Last export');
    expect(text).not.toContain('Remind me to export');
    // The workspace's download is the edition's, and a workspace comes back from the repo or
    // folder it's kept in
    expect(button('Export workspace')).toBeUndefined();
    expect(button('Restore from a backup')).toBeUndefined();
    expect(icons).not.toContain('tabler:file-export');
    expect(icons).not.toContain('tabler:file-import');
  });
});

/** An edition's section that downloads the workspace, as the single-user edition's Privacy does. */
const DOWNLOAD: ShellSlots = {
  settingsSections: [
    {
      id: 'privacy',
      label: 'Privacy',
      icon: 'tabler:lock',
      Component: function Download() {
        const exportBundle = useBundleExport();
        return (
          <button type="button" onClick={() => void exportBundle()}>
            Download
          </button>
        );
      },
    },
  ],
};

describe('export', () => {
  it('downloads the workspace as a zip named for today, and records the export', async () => {
    const bundles = fakeBundles();
    await render('/', bundles, DOWNLOAD);

    await click(menuItem('User Settings'));
    await click(button('Download'));

    expect(bundles.export).toHaveBeenCalledWith();
    expect(clicked).toEqual([
      { download: `workspace-${today()}.zip`, href: 'blob:1' },
    ]);
    expect(blobs[0]!.type).toBe('application/zip');
    expect(blobs[0]!.size).toBe(ZIP.length);
    const { lastExport } = savedReminder();
    expect(Date.now() - Date.parse(lastExport!)).toBeLessThan(60_000);
    expect(useBundleStore.getState().status).toBeNull();
  });

  it("keeps the backend's message when the workspace's export fails, and records none", async () => {
    const bundles = fakeBundles({
      export: vi.fn<Bundles['export']>(async () => {
        throw errorResponse({
          code: Code.INTERNAL,
          message: 'the store is closed',
          details: [],
        });
      }),
    });
    await render('/', bundles, DOWNLOAD);

    await click(menuItem('User Settings'));
    await click(button('Download'));

    expect(clicked).toHaveLength(0);
    expect(useBundleStore.getState().status).toEqual({
      failed: 'the store is closed',
    });
    expect(stored).toBeNull();
  });
});

describe('import', () => {
  it('previews the bundle, with what exists marked and what is missing, and imports it keeping mine', async () => {
    const bundles = fakeBundles();
    await render('/dashboards', bundles);

    await restore();
    // The modal alone, with no dialog behind it
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'importBundle',
    });
    expect(document.querySelector('[data-section]')).toBeNull();
    expect(document.querySelector('.mantine-Modal-title')!.textContent).toBe(
      'Restore from a backup'
    );
    expect(modal()!.textContent).toContain('Choose a backup');

    await pickFile('backup.zip', ZIP);

    expect(bundles.preview).toHaveBeenCalledWith(ZIP);
    const shown = [
      ...document.querySelectorAll('[data-testid="bundle-dagboard"]'),
    ].map((dagboard) => dagboard.textContent);
    expect(shown).toEqual([
      'priceswith resultsin your workspaceDaily pricesmarketsdaily',
      'rates',
    ]);
    const bricks = [
      ...document.querySelectorAll('[data-testid="bundle-brick"]'),
    ].map((brick) => brick.textContent);
    expect(bricks).toEqual(['mine/clean', 'mine/loadin your workspace']);
    expect(
      document.querySelector('[data-testid="bundle-data"]')!.textContent
    ).toBe('3 data files, 1 already in your workspace');
    expect(
      document.querySelector('[data-testid="bundle-settings"]')!.textContent
    ).toBe('Settings and appearancein your workspace');
    const missing = document.querySelector(
      '[data-testid="bundle-missing"]'
    )!.textContent;
    expect(missing).toContain('the runtime microquant/r-4');
    expect(missing).toContain('microquant/plots/plot.line');
    expect(missing).toContain("doesn't stop the import");
    // No Iconify icon in the modal, the dagboard's own included
    expect(icons).not.toContain('tabler:coin');
    expect(modal()!.querySelector('[data-iconify]')).toBeNull();

    const keepMine = document.querySelector<HTMLInputElement>(
      '.mantine-Modal-content input[value="skip"]'
    )!;
    expect(keepMine.checked).toBe(true);

    // The import adds rates to the workspace
    bundles.import.mockImplementation(async () => {
      dagboards = [listed('rates', new Date().toISOString())];
      return IMPORTED;
    });
    await click(button('Import'));

    expect(bundles.import).toHaveBeenCalledWith(ZIP, 'skip');
    expect(
      document.querySelector('[data-testid="bundle-imported"]')!.textContent
    ).toBe('Imported1 dagboard: rates1 Logic Brick: mine/clean');
    expect(
      document.querySelector('[data-testid="bundle-skipped"]')!.textContent
    ).toBe(
      "Kept yours, and skipped the backup's1 dagboard: prices1 Logic Brick: mine/loadSettings"
    );
    // The list behind the modal reads the workspace again
    expect(
      [...container.querySelectorAll('.dashboard-card')].map(
        (card) => card.textContent
      )
    ).toEqual([expect.stringContaining('rates')]);

    await click(button('Open rates'));
    expect(router.state.location.pathname).toBe('/dashboards/mine/rates');
    // The modal is closing
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
  });

  it('passes Replace mine to the import', async () => {
    const bundles = fakeBundles();
    await render('/', bundles);
    await restore();
    await pickFile('backup.zip', ZIP);

    await click(
      document.querySelector<HTMLInputElement>(
        '.mantine-Modal-content input[value="replace"]'
      )!
    );
    await click(button('Import'));

    expect(bundles.import).toHaveBeenCalledWith(ZIP, 'replace');
  });

  it('offers no choice when nothing exists', async () => {
    const bundles = fakeBundles({
      preview: vi.fn<Bundles['preview']>(async () => ({
        ...PREVIEW,
        dagboards: [
          { id: 'rates', searchMetadata: null, snapshot: false, exists: false },
        ],
        functions: [],
        data: [],
        settings: [
          {
            type: 'mq.settings.Appearance',
            id: 'studio.settings',
            exists: false,
          },
        ],
        missingRuntimes: [],
        missingBricks: [],
      })),
    });
    await render('/', bundles);
    await restore();
    await pickFile('rates.zip', ZIP);

    expect(document.querySelector('input[value="skip"]')).toBeNull();
    expect(document.querySelector('[data-testid="bundle-missing"]')).toBeNull();
    expect(
      document.querySelector('[data-testid="bundle-settings"]')!.textContent
    ).toBe('Appearance');
    expect(button('Import')).toBeDefined();
  });

  it("lists the outside widget packages it carries, with what's installed and what can't be, and refreshes the installed ones once it has imported them", async () => {
    const bundles = fakeBundles({
      preview: vi.fn<Bundles['preview']>(async () => ({
        ...PREVIEW,
        widgets: WIDGETS,
      })),
      import: vi.fn<Bundles['import']>(async () => ({
        ...IMPORTED,
        imported: { ...IMPORTED.imported, widgets: [] },
        skipped: {
          ...IMPORTED.skipped,
          widgets: ['@acme/candlestick', '@acme/symbol'],
        },
      })),
    });
    await render('/', bundles);
    await restore();
    await pickFile('backup.zip', ZIP);

    expect(screenText('bundle-widgets')).toContain(
      "Each runs in a sandboxed frame of its own: it gets only its own slot's values, and can't reach your data, your AI key or the network."
    );
    const shown = [
      ...document.querySelectorAll('[data-testid="bundle-widget"]'),
    ];
    expect(shown.map((widget) => widget.textContent)).toEqual([
      `@acme/candlestick 1.2.0in your workspaceCandlestick, a visualization. Licence: MIT. Source SHA-256 ${'ab'.repeat(6)}…`,
      `@acme/symbol 0.3.0Symbol Input, an input. Licence: Apache-2.0. Source SHA-256 ${'cd'.repeat(6)}…Won't be installed: its widget's type, Symbol Input, is @other/symbol's, which is installed`,
    ]);
    expect(shown[0]!.querySelector('a')!.getAttribute('href')).toBe(
      'https://github.com/acme/candlestick'
    );
    expect(
      shown[0]!.querySelector(`[title="${'ab'.repeat(32)}"]`)
    ).not.toBeNull();
    // The installed one makes a choice
    expect(
      document.querySelector<HTMLInputElement>('input[value="skip"]')!.checked
    ).toBe(true);

    // What the app's registry reads, dropped once it has imported, since nothing shows it here
    queryClient.setQueryData(['installed-widgets'], []);
    await click(button('Import'));

    expect(screenText('bundle-skipped')).toContain(
      '2 outside widgets: @acme/candlestick, @acme/symbol'
    );
    expect(queryClient.getQueryData(['installed-widgets'])).toBeUndefined();
  });

  it('reads the settings and the appearance again once it has imported them, so the new look shows at once', async () => {
    stored = { siteAppearance: { colorScheme: 'light' } };
    const bundles = fakeBundles({
      import: vi.fn<Bundles['import']>(async () => {
        stored = { siteAppearance: { colorScheme: 'dark' } };
        appearance = { styles: { primaryColor: 'teal' } };
        return {
          ...IMPORTED,
          imported: {
            ...IMPORTED.imported,
            settings: ['mq.settings.Appearance', 'mq.settings.UserSettings'],
          },
          skipped: { ...IMPORTED.skipped, settings: [] },
        };
      }),
    });
    await render('/', bundles);
    expect(queryClient.getQueryData(['user-settings'])).toMatchObject({
      colorScheme: 'light',
    });
    expect(screenText('home')).toBe('home ');

    await restore();
    await pickFile('backup.zip', ZIP);
    await click(button('Import'));

    expect(
      document.querySelector('[data-testid="bundle-imported"]')!.textContent
    ).toBe(
      'Imported1 dagboard: rates1 Logic Brick: mine/cleanSettings and appearance'
    );
    expect(queryClient.getQueryData(['user-settings'])).toMatchObject({
      colorScheme: 'dark',
    });
    expect(screenText('home')).toBe('home teal');
  });

  it('reads neither again after an import that wrote no settings', async () => {
    stored = { siteAppearance: { colorScheme: 'light' } };
    const bundles = fakeBundles({
      import: vi.fn<Bundles['import']>(async () => {
        // As another tab might have, meanwhile
        stored = { siteAppearance: { colorScheme: 'dark' } };
        appearance = { styles: { primaryColor: 'teal' } };
        return IMPORTED;
      }),
    });
    await render('/', bundles);
    await restore();
    await pickFile('backup.zip', ZIP);
    await click(button('Import'));

    expect(
      document.querySelector('[data-testid="bundle-imported"]')
    ).not.toBeNull();
    expect(queryClient.getQueryData(['user-settings'])).toMatchObject({
      colorScheme: 'light',
    });
    expect(screenText('home')).toBe('home ');
  });

  it('says a newer format needs an updated app, with no import', async () => {
    const bundles = fakeBundles({
      preview: vi.fn<Bundles['preview']>(async () => ({
        ...PREVIEW,
        formatVersion: 2,
        readable: false,
        build: '2.0.0',
        dagboards: [],
        functions: [],
        data: [],
        settings: [],
        missingRuntimes: [],
        missingBricks: [],
      })),
    });
    await render('/', bundles);
    await restore();
    await pickFile('new.zip', ZIP);

    expect(modal()!.textContent).toContain(
      'new.zip has backup format 2, from single-user 2.0.0, which is newer than this app reads. Open it in an updated app.'
    );
    expect(button('Import')).toBeUndefined();
    expect(button('Choose another file')).toBeDefined();
  });

  it("says a malformed file isn't a backup, with the backend's message, and takes another", async () => {
    const bundles = fakeBundles({
      preview: vi
        .fn()
        .mockRejectedValueOnce(
          errorResponse({
            code: Code.INVALID_ARGUMENT,
            message: 'the file is not a zip',
            details: [],
          })
        )
        .mockResolvedValueOnce(PREVIEW),
    });
    await render('/', bundles);
    await restore();
    await pickFile('notes.zip', new Uint8Array([1, 2, 3]));

    expect(modal()!.textContent).toContain(
      "This file isn't a backup this app reads"
    );
    expect(modal()!.textContent).toContain('notes.zip: the file is not a zip');
    expect(button('Import')).toBeUndefined();

    await pickFile('backup.zip', ZIP);
    expect(button('Import')).toBeDefined();
  });

  it("refuses a file that isn't a backup of the workspace, and offers to add a source instead", async () => {
    const bundles = fakeBundles({
      preview: vi.fn<Bundles['preview']>(async () => ({
        ...PREVIEW,
        backup: false,
      })),
    });
    await render('/', bundles, {}, { sources: {} });
    await restore();
    await pickFile('shared.zip', ZIP);

    expect(screenText('bundle-outside')).toBe(
      "This file isn't a backup of your workspace" +
        "shared.zip isn't a backup that Export workspace wrote, so it isn't restored. Dagboards and Logic Bricks from somewhere else open from a repo on GitHub or GitLab, or a folder, where they can be traced back to: add one as a source."
    );
    expect(button('Import')).toBeUndefined();
    expect(button('Open')).toBeUndefined();
    expect(button('Review and trust…')).toBeUndefined();
    await click(button('Import from a repo or folder…'));

    expect(bundles.import).not.toHaveBeenCalled();
    expect(useUntrustedStore.getState().bundle).toBeNull();
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'addSource',
    });
  });

  it('previews again when another tab saved one of its ids meanwhile', async () => {
    const bundles = fakeBundles({
      import: vi.fn<Bundles['import']>(async () => {
        throw errorResponse({
          code: Code.ALREADY_EXISTS,
          message: 'rates was saved meanwhile',
          details: [],
        });
      }),
    });
    await render('/', bundles);
    await restore();
    await pickFile('backup.zip', ZIP);
    bundles.preview.mockResolvedValueOnce({
      ...PREVIEW,
      dagboards: PREVIEW.dagboards.map((d) => ({ ...d, exists: true })),
    });

    await click(button('Import'));

    expect(bundles.preview).toHaveBeenCalledTimes(2);
    expect(modal()!.textContent).toContain(
      'saved in another tab during the import, so nothing was imported'
    );
    expect(
      [...document.querySelectorAll('[data-testid="bundle-dagboard"]')].every(
        (d) => d.textContent!.includes('in your workspace')
      )
    ).toBe(true);
  });

  it("shows the backend's message for any other failure, and can try again", async () => {
    const bundles = fakeBundles({
      import: vi
        .fn()
        .mockRejectedValueOnce(
          errorResponse({
            code: Code.INTERNAL,
            message: 'the store is full',
            details: [],
          })
        )
        .mockResolvedValueOnce(IMPORTED),
    });
    await render('/', bundles);
    await restore();
    await pickFile('backup.zip', ZIP);

    await click(button('Import'));
    expect(modal()!.textContent).toContain('the store is full');

    await click(button('Import'));
    expect(
      document.querySelector('[data-testid="bundle-imported"]')
    ).not.toBeNull();
  });

  it('gives Import back the focus that the browser took from it where the import fails', async () => {
    let fail = () => {};
    const bundles = fakeBundles({
      import: vi.fn(
        () =>
          new Promise<never>((_resolve, reject) => {
            fail = () =>
              reject(
                errorResponse({
                  code: Code.INTERNAL,
                  message: 'the store is full',
                  details: [],
                })
              );
          })
      ),
    });
    await render('/', bundles);
    await restore();
    await pickFile('backup.zip', ZIP);
    const blurred = blurWhenDisabled();
    const importButton = button('Import')!;
    focusFromKeyboard(importButton);
    await click(importButton);
    expect(blurred()).toBe(1);
    // Meanwhile the focus waits on the dialog, inside its focus trap
    expect(document.activeElement).toBe(importButton.closest('[role="dialog"]'));

    await act(async () => fail());
    await settle();
    expect(modal()!.textContent).toContain('the store is full');
    expect(document.activeElement).toBe(importButton);
  });
});

describe('a source from outside', () => {
  // A folder the user added, and the bundle it was read into, which isn't a backup
  const SHARED: BundleOrigin = { kind: 'folder', name: 'shared' };
  const OUTSIDE: BundlePreview = {
    ...PREVIEW,
    backup: false,
    runtimes: [
      {
        id: { org: 'local', bucket: 'lib', name: 'pyodide' },
        language: 'python',
        languageVersion: '3.13.2',
        dependencies: [{ name: 'pandas', version: '2.2.3' }],
      },
    ],
  };
  const CLEAN = 'def handle(x):\n    return x\n';
  const LOAD =
    'import requests\n\ndef handle():\n    return requests.get("https://example.com")\n';
  // What its untrusted import answers
  const UNTRUSTED: BundleImport = {
    ...IMPORTED,
    untrusted: {
      dagboards: [
        {
          id: 'prices',
          dagboard: { tabs: [{ name: 'Main' }] },
          searchMetadata: null,
          snapshot: null,
        },
        {
          id: 'rates',
          dagboard: { tabs: [{ name: 'Main' }] },
          searchMetadata: null,
          snapshot: null,
        },
      ],
      files: [
        {
          path: 'dagboards/prices.dgb',
          kind: 'dagboard',
          id: 'prices',
          text: '{"format": "dgb/1"}\n',
        },
        {
          path: 'dagboards/rates.dgb',
          kind: 'dagboard',
          id: 'rates',
          text: '{"format": "dgb/1"}\n',
        },
        {
          path: 'workspace/clean.py',
          kind: 'brick',
          id: 'mine/clean',
          text: CLEAN,
        },
        {
          path: 'workspace/load.py',
          kind: 'brick',
          id: 'mine/load',
          text: LOAD,
        },
      ],
      // A default source's library's, by its short id, and another library's, by its stored id
      libraryBricks: ['brickutils/txt.uppercase', `${ROOT_ORG}.${LIBRARY_BUCKET}/examples/math.sqrt`],
    },
  };
  const outsideBundles = () =>
    fakeBundles({
      preview: vi.fn<Bundles['preview']>(async () => OUTSIDE),
      import: vi.fn<Bundles['import']>(async (_bundle, _conflicts, options) =>
        options?.untrusted ? UNTRUSTED : IMPORTED
      ),
    });
  const titles = () =>
    [...document.querySelectorAll('.mantine-Modal-title')].map(
      (title) => title.textContent
    );
  const trustFiles = () => [
    ...document.querySelectorAll<HTMLElement>('[data-testid="trust-file"]'),
  ];
  /** Opens the folder as Import from a repo or folder does, then its trust dialog, as its preview's banner does. */
  async function review(bundles: Bundles) {
    await act(async () => {
      await openSource(bundles, { origin: SHARED, bundle: ZIP, skipped: [] });
      useUntrustedStore.getState().openReview();
    });
    await settle();
  }

  it("isn't imported as it is: the trust dialog shows its code beside the warning, and trusting it imports it with where it came from", async () => {
    const bundles = outsideBundles();
    await render('/dashboards', bundles);
    await review(bundles);

    // Read for the dialog, writing nothing
    expect(bundles.import.mock.calls).toEqual([
      [ZIP, 'skip', { untrusted: true }],
    ]);
    expect(titles()).toContain('Review and trust shared');
    const text = document.body.textContent!;
    expect(text).toContain(
      'The Logic Bricks in shared are Python code that runs on this computer and can reach the internet. Run them only if you trust their author.'
    );
    // They run apart from the workspace
    expect(text).toContain(
      "They run apart from the rest of the app, so they can't read or change the workspace, but they get the inputs and data files their dagboards give them."
    );
    // Its bricks, then its dagboards, with the first brick's code shown
    expect(trustFiles().map((file) => file.textContent)).toEqual([
      'workspace/clean.py',
      'workspace/load.py',
      'dagboards/prices.dgb',
      'dagboards/rates.dgb',
    ]);
    expect(screenText('trust-code')).toBe(CLEAN);
    // Long lines wrap, so none of the code sits behind a horizontal scroll
    expect(
      document.querySelector<HTMLElement>("[data-testid='trust-code']")!.style
        .whiteSpace
    ).toBe('pre-wrap');
    // A link, whose click() the downloads' spy takes
    await act(async () => {
      trustFiles()[1]!.dispatchEvent(
        new MouseEvent('click', { bubbles: true })
      );
    });
    expect(screenText('trust-code')).toBe(LOAD);
    const parts = screenText('trust-app-parts');
    expect(parts).toContain("the app's own Logic Bricks brickutils/txt.uppercase and microquant/examples/math.sqrt");
    expect(parts).toContain('Python 3.13.2, with pandas 2.2.3');
    expect(screenText('bundle-missing')).toContain('microquant/r-4');
    // It has some of the workspace's ids
    expect(
      document.querySelector<HTMLInputElement>('input[value="skip"]')!.checked
    ).toBe(true);
    // No Iconify icon in the dialog
    expect(
      document.querySelector('.mantine-Modal-content [data-iconify]')
    ).toBeNull();

    await click(button('Trust and keep'));

    expect(bundles.import).toHaveBeenLastCalledWith(ZIP, 'skip', {
      source: SHARED,
    });
    // It opens the bundle's first dagboard, now in the workspace, and holds the bundle no more
    expect(router.state.location.pathname).toBe('/dashboards/mine/prices');
    expect(useUntrustedStore.getState()).toMatchObject({
      bundle: null,
      review: null,
    });
  });

  it('starts each review with Keep mine, so a Replace mine picked in a review the user cancelled overwrites nothing', async () => {
    const bundles = outsideBundles();
    await render('/dashboards', bundles);
    await review(bundles);
    const replace = () =>
      document.querySelector<HTMLInputElement>('input[value="replace"]')!;
    const keep = () =>
      document.querySelector<HTMLInputElement>('input[value="skip"]')!;
    await click(replace());
    expect(replace().checked).toBe(true);
    await click(button('Cancel'));

    // The same file reviewed again, then another file held in its place
    await act(async () => useUntrustedStore.getState().openReview());
    await settle();
    expect(keep().checked).toBe(true);
    await click(replace());
    await click(button('Cancel'));
    await act(async () => useUntrustedStore.getState().discard());
    await review(bundles);
    expect(keep().checked).toBe(true);

    await click(button('Trust and keep'));
    expect(bundles.import).toHaveBeenLastCalledWith(ZIP, 'skip', {
      source: SHARED,
    });
  });

  it('lists the outside widget packages that trusting it installs in the trust dialog, with their files to read and scan', async () => {
    // The candlestick's files, as a widget's folder holds them
    const widgetFiles: UntrustedFile[] = [
      {
        path: 'widgets/Candlestick/widget.js',
        kind: 'widget',
        id: '@acme/candlestick',
        text: 'connect(draw);\n',
      },
      {
        path: 'widgets/Candlestick/widget.json',
        kind: 'widget',
        id: '@acme/candlestick',
        text: '{"name": "@acme/candlestick"}\n',
      },
    ];
    const scan = vi.fn<CodeReview['scan']>(async () => ({
      schemaVersion: 1,
      files: [],
      hosts: [],
    }));
    const bundles = fakeBundles({
      preview: vi.fn<Bundles['preview']>(async () => ({
        ...OUTSIDE,
        widgets: WIDGETS,
      })),
      import: vi.fn<Bundles['import']>(async (_bundle, _conflicts, options) =>
        options?.untrusted
          ? {
              ...UNTRUSTED,
              untrusted: {
                ...UNTRUSTED.untrusted!,
                files: [...UNTRUSTED.untrusted!.files, ...widgetFiles],
                widgets: WIDGETS,
              },
            }
          : {
              ...IMPORTED,
              imported: {
                ...IMPORTED.imported,
                widgets: ['@acme/candlestick'],
              },
              skipped: { ...IMPORTED.skipped, widgets: ['@acme/symbol'] },
            }
      ),
    });
    await render('/dashboards', bundles, {}, { codeReview: { scan, review: vi.fn() } });
    await review(bundles);

    const dialog = document
      .querySelector('[data-testid="trust-files"]')!
      .closest('.mantine-Modal-content')!;
    // Its widgets' files, in a group of their own, which the scan reads with the bricks
    expect(trustFiles().map((file) => file.textContent).slice(4)).toEqual([
      'widgets/Candlestick/widget.js',
      'widgets/Candlestick/widget.json',
    ]);
    expect(dialog.textContent).toContain('Widgets');
    await act(async () => {
      trustFiles()[4]!.dispatchEvent(
        new MouseEvent('click', { bubbles: true })
      );
    });
    expect(screenText('trust-code')).toBe('connect(draw);\n');
    expect(scan.mock.calls).toEqual([
      [
        [
          { path: 'workspace/clean.py', text: CLEAN },
          { path: 'workspace/load.py', text: LOAD },
          { path: 'widgets/Candlestick/widget.js', text: 'connect(draw);\n' },
        ],
        undefined,
        expect.any(AbortSignal),
      ],
    ]);
    // Named as files, since a widget's script is among them
    await settle();
    expect(screenText('code-findings')).toContain(
      'It found nothing to flag in its files.'
    );
    const listed = [
      ...dialog.querySelectorAll('[data-testid="bundle-widget"]'),
    ].map((widget) => widget.textContent);
    expect(listed).toEqual([
      expect.stringContaining('@acme/candlestick 1.2.0in your workspace'),
      expect.stringContaining(
        "Won't be installed: its widget's type, Symbol Input, is @other/symbol's"
      ),
    ]);

    await click(button('Trust and keep'));

    expect(bundles.import).toHaveBeenLastCalledWith(ZIP, 'skip', {
      source: SHARED,
    });
  });

  it('Cancel trusts nothing, and keeps the bundle for its preview', async () => {
    const bundles = outsideBundles();
    await render('/', bundles);
    await review(bundles);
    await click(button('Cancel'));

    expect(bundles.import.mock.calls).toEqual([
      [ZIP, 'skip', { untrusted: true }],
    ]);
    expect(useUntrustedStore.getState()).toMatchObject({
      bundle: {
        name: 'shared',
        origin: SHARED,
        bytes: ZIP,
        untrusted: UNTRUSTED.untrusted,
      },
      review: null,
    });
  });

  describe('with checks of its code', () => {
    // Its first dagboard says what it does
    const DESCRIBED: BundleImport = {
      ...UNTRUSTED,
      untrusted: {
        ...UNTRUSTED.untrusted!,
        dagboards: UNTRUSTED.untrusted!.dagboards.map((dagboard) =>
          dagboard.id === 'prices'
            ? {
                ...dagboard,
                searchMetadata: {
                  singleValue: { description: 'Daily prices' },
                  multiValue: {},
                },
              }
            : dagboard
        ),
      },
    };
    const SCAN: CodeScan = {
      schemaVersion: 1,
      files: [
        { file: 'workspace/clean.py', hosts: [], findings: [] },
        {
          file: 'workspace/load.py',
          hosts: ['example.com'],
          findings: [
            {
              rule: 'network',
              name: 'requests.get',
              line: 4,
              column: 12,
              message: 'Calls requests.get, which contacts example.com',
              hosts: ['example.com'],
            },
          ],
        },
      ],
      hosts: ['example.com'],
    };
    const REVIEW: CodeReviewResult = {
      summary: 'One brick returns its input, and the other fetches a page.',
      bricks: [
        {
          file: 'workspace/clean.py',
          summary: 'Returns its input as it is.',
          hosts: [],
          mismatches: [],
        },
        {
          file: 'workspace/load.py',
          summary: 'Fetches example.com.',
          hosts: [
            { host: 'example.com', why: 'It downloads the page it returns.' },
          ],
          mismatches: ['The description says prices, but it fetches a page.'],
        },
      ],
      concerns: [
        {
          severity: 'medium',
          file: 'workspace/load.py',
          line: 4,
          concern: "It contacts a host the description doesn't name.",
        },
      ],
      commits: null,
    };
    const KEY: AssistantKeyStatus = {
      vendor: 'anthropic',
      model: 'claude-test',
      set: true,
      remember: false,
    };
    // The bricks the checks get, with their code
    const BRICKS = [
      { path: 'workspace/clean.py', text: CLEAN },
      { path: 'workspace/load.py', text: LOAD },
    ];
    const texts = (testId: string) =>
      [...document.querySelectorAll(`[data-testid="${testId}"]`)].map(
        (element) => element.textContent
      );

    /** Opens the trust dialog of the folder shared, over a backend with the ports given. */
    async function openDialog(ports: FakePorts) {
      const bundles = fakeBundles({
        preview: vi.fn<Bundles['preview']>(async () => OUTSIDE),
        import: vi.fn<Bundles['import']>(
          async (_bundle, _conflicts, options) =>
            options?.untrusted ? DESCRIBED : IMPORTED
        ),
      });
      await render('/', bundles, {}, ports);
      await review(bundles);
      return bundles;
    }

    it('shows what a check of its Logic Bricks found at once, and without a key offers no AI review', async () => {
      const scan = vi.fn<CodeReview['scan']>(async () => SCAN);
      const review = vi.fn<CodeReview['review']>();
      await openDialog({
        codeReview: { scan, review },
        assistantKey: { status: async () => ({ ...KEY, set: false }) },
      });

      expect(scan.mock.calls).toEqual([
        [BRICKS, undefined, expect.any(AbortSignal)],
      ]);
      const findings = screenText('code-findings')!;
      expect(findings).toContain(
        'It flagged 1 thing in 1 of its 2 Logic Bricks. Their code names the host example.com.'
      );
      expect(findings).toContain(
        "A flag isn't always harmful, and it can miss what is, so a clean check doesn't make the code safe."
      );
      expect(texts('code-findings-file')).toEqual([
        'workspace/load.pyNetworkLine 4: Calls requests.get, which contacts example.com',
      ]);
      expect(screenText('code-review-offer')).toBe(
        'Link an AI key for the assistant to have Anthropic review this code too.'
      );
      expect(button('Ask Anthropic to review it')).toBeUndefined();
      expect(review).not.toHaveBeenCalled();
      // It neither enables nor blocks trusting
      expect(button('Trust and keep')!.disabled).toBe(false);
      expect(
        document.querySelector('.mantine-Modal-content [data-iconify]')
      ).toBeNull();
    });

    it('with a key, sends the code to the AI vendor only once the user asks, and shows its review as its opinion', async () => {
      const scan = vi.fn<CodeReview['scan']>(async () => SCAN);
      const review = vi.fn<CodeReview['review']>(async () => REVIEW);
      const bundles = await openDialog({
        codeReview: { scan, review },
        assistantKey: { status: async () => KEY },
      });

      expect(screenText('code-review-offer')).toContain(
        "Anthropic can review this code too. Asking it sends Anthropic the code of these Logic Bricks, the dagboards' descriptions and the findings above, with your AI key."
      );
      expect(review).not.toHaveBeenCalled();
      await click(button('Ask Anthropic to review it'));

      expect(review.mock.calls).toEqual([
        [
          {
            title: 'shared',
            description: 'prices: Daily prices\nrates',
            files: BRICKS,
            findings: SCAN,
          },
          expect.any(AbortSignal),
        ],
      ]);
      const answer = screenText('code-review')!;
      expect(answer).toContain("Anthropic's review");
      expect(answer).toContain(
        "This is Anthropic's opinion, from an AI model that read the code. It can be wrong, and it doesn't make the code safe."
      );
      expect(answer).toContain(REVIEW.summary);
      expect(texts('code-review-concern')).toEqual([
        "workspace/load.py:4 It contacts a host the description doesn't name.",
      ]);
      expect(texts('code-review-brick')).toEqual([
        'workspace/clean.pyReturns its input as it is.',
        'workspace/load.pyFetches example.com.It contacts example.com: It downloads the page it returns.Not as described: The description says prices, but it fetches a page.',
      ]);
      expect(button('Ask Anthropic to review it')).toBeUndefined();
      expect(
        document.querySelector('.mantine-Modal-content [data-iconify]')
      ).toBeNull();

      // Trusting is as before
      await click(button('Trust and keep'));
      expect(bundles.import).toHaveBeenLastCalledWith(ZIP, 'skip', {
        source: SHARED,
      });
    });

    it('says why a review failed, and Try again asks again; Stop the review cancels one, and drops its answer', async () => {
      const scan = vi.fn<CodeReview['scan']>(async () => SCAN);
      const review = vi
        .fn<CodeReview['review']>()
        .mockRejectedValueOnce(
          errorResponse({
            code: Code.INVALID_ARGUMENT,
            message: 'This code is too long for a review',
            details: [],
          })
        )
        .mockImplementationOnce(
          (_request, signal) =>
            new Promise((_resolve, reject) =>
              signal!.addEventListener('abort', () => reject(signal!.reason))
            )
        )
        .mockResolvedValue(REVIEW);
      await openDialog({
        codeReview: { scan, review },
        assistantKey: { status: async () => KEY },
      });

      await click(button('Ask Anthropic to review it'));
      expect(document.body.textContent).toContain(
        'Review failedThis code is too long for a review'
      );
      await click(button('Try again'));
      expect(document.body.textContent).toContain(
        'Anthropic is reviewing the code…'
      );
      await click(button('Stop review'));
      expect(review.mock.calls[1]![1]!.aborted).toBe(true);
      expect(screenText('code-review')).toBeUndefined();
      expect(document.body.textContent).not.toContain('Review failed');
      await click(button('Ask Anthropic to review it'));

      expect(review).toHaveBeenCalledTimes(3);
      expect(screenText('code-review')).toContain(REVIEW.summary);
    });

    it("says when its code couldn't be checked, and offers no review", async () => {
      const review = vi.fn<CodeReview['review']>();
      await openDialog({
        codeReview: {
          scan: vi.fn<CodeReview['scan']>(async () => {
            throw errorResponse({
              code: Code.UNAVAILABLE,
              message: 'The app has no Python runtime to check the code in',
              details: [],
            });
          }),
          review,
        },
        assistantKey: { status: async () => KEY },
      });

      expect(screenText('code-findings')).toContain(
        "Couldn't check the code: The app has no Python runtime to check the code in"
      );
      expect(button('Ask Anthropic to review it')).toBeUndefined();
      expect(review).not.toHaveBeenCalled();
      expect(button('Trust and keep')!.disabled).toBe(false);
    });
  });
});

describe("the first save's warning", () => {
  it('says once, on the first save of a dagboard, that the dagboards are kept only in this browser, and stays', async () => {
    dagboards = [listed('prices', daysAgo(30))];
    await render('/', fakeBundles());
    // Not before a save, however old the dagboards
    expect(warning()).toBeNull();

    await saveDagboard();

    expect(warning()!.textContent).toBe(
      'Warning: Your dagboards are kept only in this browserBack up in Storage'
    );
    // Yellow, as the app's warnings are, with its link and its close button
    expect(warning()!.getAttribute('style')).toContain('yellow');
    expect(
      [...warning()!.querySelectorAll('button')].map((b) => b.textContent)
    ).toEqual(['Back up in Storage', '']);
    const { firstSaveWarning } = savedReminder();
    expect(Date.now() - Date.parse(firstSaveWarning!)).toBeLessThan(60_000);

    // Past the 3 seconds after which the app's other warnings close
    await act(() => new Promise((resolve) => setTimeout(resolve, 3_500)));
    expect(warning()).not.toBeNull();
  });

  it('shows once: not again on a later save, once closed', async () => {
    await render('/', fakeBundles());
    await saveDagboard();
    await click(
      warning()!.querySelector<HTMLButtonElement>(
        '.mantine-Notification-closeButton'
      )!
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(warning()).toBeNull();
    const shown = savedReminder().firstSaveWarning;

    await saveDagboard();

    expect(warning()).toBeNull();
    expect(savedReminder().firstSaveWarning).toBe(shown);
  });

  it('opens Settings at Storage from its link, which closes it', async () => {
    await render('/', fakeBundles(), {
      // An edition's section comes first, so the link must ask for Data
      settingsSections: [
        {
          id: 'link-ai',
          label: 'Link AI',
          icon: 'tabler:cpu',
          Component: () => <p>Link AI</p>,
        },
      ],
    });
    await saveDagboard();

    await click(button('Back up in Storage'));

    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'settings',
      section: 'storage',
    });
    expect(
      document
        .querySelector('[data-section="storage"]')!
        .getAttribute('aria-current')
    ).toBe('true');
    expect(
      document.querySelector('[data-testid="storage-advanced"]')
    ).not.toBeNull();
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(warning()).toBeNull();
  });

  it('stays away once another tab has shown it, reading the settings again', async () => {
    const shown = new Date(Date.now() - DAY).toISOString();
    await render('/', fakeBundles());
    // Another tab shows it after this one read the settings
    stored = {
      siteAppearance: {
        styles: { exportReminder: { firstSaveWarning: shown } },
      },
    };

    await saveDagboard();

    expect(warning()).toBeNull();
    expect(savedReminder().firstSaveWarning).toBe(shown);
  });

  it('keeps the last export when it records the warning', async () => {
    const lastExport = daysAgo(3);
    stored = {
      siteAppearance: { styles: { exportReminder: { lastExport } } },
    };
    await render('/', fakeBundles());

    await saveDagboard();

    expect(warning()).not.toBeNull();
    expect(savedReminder()).toEqual({
      lastExport,
      firstSaveWarning: expect.any(String),
    });
  });

  it("doesn't show after a save that fails", async () => {
    await render('/', fakeBundles(), {}, {
      dagboardRepository: {
        listSummaries: async () => [],
        put: async () => {
          throw new Response(null, { status: 500 });
        },
      },
    });

    await expect(saveDagboard()).rejects.toBeInstanceOf(Response);
    await settle();

    expect(warning()).toBeNull();
    expect(stored).toBeNull();
  });
});
