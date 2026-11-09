// The dagboard page's tests' own setup, which DashboardPage*.test.tsx share: Iconify's mock,
// a new root on a wide screen for each test, renderPage, which renders the page with the providers
// an edition's root mounts, waitForPage, and the toolbar's helpers. Vitest runs each test file in
// its own module graph, so each gets this module, and its hooks, anew. A test file imports it
// first, as its mock of Iconify applies only to the modules imported after it.
import { act, forwardRef } from 'react';
import { ModalsProvider } from '@mantine/modals';
import type { DagCompute } from '@microquant/api-core';
import type { DagboardJson } from '@microquant/contracts/shared/dagboard';
import type { UserSettingsJson } from '@microquant/contracts/shared/settings';
import settingsAndLayouts from '@microquant/model/dashboards/utils/converters/dashboard-converter/mocks/lossless/settings-and-layouts.json';
import { modals as contextModals } from '@microquant/ui-kit/core/common/modals/types/ContextModals.tsx';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  type RouterHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';

import type { DefaultAppearance } from '../core/appearance/Appearance.types.ts';
import { AppearanceProvider } from '../core/appearance/AppearanceProvider.tsx';
import { BackendProvider } from '../core/backend/BackendProvider.tsx';
import { fakeBackend, type FakePorts } from '../core/backend/fake-backend.ts';
import { fakeComputeStream } from '../core/backend/fake-compute-stream.ts';
import UntrustedPreviewPage from '../core/bundles/untrusted/UntrustedPreviewPage.tsx';
import useLayoutStore, {
  GRAPH_SHOWN_KEY,
} from '../core/hooks/useLayoutStore.ts';
import {
  drawerShown,
  useLeftDrawer,
  useRightDrawer,
} from '../core/layouts/main-layout/drawers/drawer-store.ts';
import {
  ShellSlotsProvider,
  type ShellSlots,
} from '../core/layouts/main-layout/ShellSlots.tsx';
import ThemeProvider from '../core/providers/ThemeProvider.tsx';
import type { Scope } from '../core/tenant/scope.ts';
import { TenantProvider } from '../core/tenant/TenantProvider.tsx';
import DashboardPage from './DashboardPage.tsx';
import { preloadGraph } from './graph/LazyDashboardGraph.tsx';
import { dashboardQueryOptions } from './hooks/useDashboard.ts';
import { useViewSwitch } from './toolbar/view-switch.ts';
import {
  defaultWidgetRegistry,
  WidgetRegistryProvider,
  type AppWidgetRegistry,
} from './widgets/widgetRegistry.ts';

// Iconify fetches icons over the network, so an icon is an empty svg that names it, the assistant's
// robot as "assistant"
vi.mock('@iconify/react', async () => {
  const { ASSISTANT_ICON } =
    await import('@microquant/ui-kit/core/utils/constants.ts');
  const name = (icon: unknown) =>
    typeof icon === 'string'
      ? icon
      : icon === ASSISTANT_ICON
        ? 'assistant'
        : 'object';
  return {
    Icon: forwardRef(function Icon({ icon }: { icon: unknown }) {
      return <svg data-icon={name(icon)} />;
    }),
  };
});

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Once no press of the toolbar's Edit or Graph is pending
export const switched = () =>
  new Promise<void>((resolve) => {
    if (!useViewSwitch.getState().pending) {
      resolve();
      return;
    }
    const stop = useViewSwitch.subscribe(({ pending }) => {
      if (!pending) {
        stop();
        resolve();
      }
    });
  });

// A scope with no orgs, as the single-user edition provides it. Its values differ from the
// multi-user ones, so a hard-coded value shows up.
export const NO_ORGS: Scope = {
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

// An edition's appearance, with no settings
const APPEARANCE: DefaultAppearance = {
  fields: [],
  branding: {
    name: 'Edition',
    title: 'Edition',
    logo: { light: '/light.svg', dark: '/dark.svg' },
  },
};

// Each test renders the whole page and waits on it, which takes up to 4 s here and more on a busy CI
// runner, past Vitest's 5 s (run)
vi.setConfig({ testTimeout: 15_000 });

export let container: HTMLDivElement;
export let root: Root;
// The running test's signal, which Vitest aborts when the test times out. Such a test would go on in
// the background, on the next test's page, so its next wait stops it (waitForPage)
let signal: AbortSignal | undefined;

// The graph's code, which the page loads as it first shows the graph, so each test's graph
// renders as soon as it shows
beforeAll(() => preloadGraph());

beforeEach(async (context) => {
  // A test that timed out reaches its next wait, and stops, before the next one renders
  if (signal?.aborted) {
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  signal = context.signal;
  // a wide screen
  window.matchMedia = vi.fn((query: string) => ({
    matches: query.includes('min-width'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  // The graph laid out, where jsdom lays out nothing: its pane at its size, so it opens fitted, each
  // box where the layer's transform and its place put it, and each handle on its box's edge, a row
  // apart, so the editor measures its boxes and draws its wires
  layOutGraph();
  // The panels and the grid watch their size
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
  );
  localStorage.clear();
  // Graph off as the viewer last left it, as each dagboard opens then, but for the first run's tests
  //
  localStorage.setItem(GRAPH_SHOWN_KEY, 'false');
  // as the store starts with it, where the last test's page left what it kept
  useLayoutStore.setState({ dashboardGraphShown: false });
  sessionStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

// The graph's layout's sizes: its pane's, a box's, and a handle's row on its box
export const GRAPH_PANE = { width: 800, height: 400 };
const GRAPH_BOX = { width: 200, height: 120 };
const HANDLE_ROW = { top: 30, height: 20, dot: 14 };

// jsdom's, which lays nothing out
const laidOut = Element.prototype.getBoundingClientRect;

function layOutGraph() {
  const rect = (x: number, y: number, width: number, height: number) =>
    ({
      x,
      y,
      width,
      height,
      left: x,
      top: y,
      right: x + width,
      bottom: y + height,
    }) as DOMRect;
  // Not a spy, so a test can still spy on one element's
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const element = this as HTMLElement;
    if (element.dataset?.tour === 'graph-view-pane') {
      return rect(0, 0, GRAPH_PANE.width, GRAPH_PANE.height);
    }
    const place = element.closest?.<HTMLElement>('[data-box-place]');
    if (!place || (element !== place && !element.dataset.handleType)) {
      return laidOut.call(this);
    }
    const [, x = 0, y = 0, zoom = 1] =
      /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([-\d.]+)\)/
        .exec((place.parentElement as HTMLElement).style.transform)
        ?.map(Number) ?? [];
    const type = element.dataset.handleType;
    const row = [
      ...place.querySelectorAll(`[data-handle-type='${type}']`),
    ].indexOf(element);
    const [left, top, width, height] =
      element === place
        ? [0, 0, GRAPH_BOX.width, GRAPH_BOX.height]
        : [
            type === 'target'
              ? -HANDLE_ROW.dot / 2
              : GRAPH_BOX.width - HANDLE_ROW.dot / 2,
            HANDLE_ROW.top + row * HANDLE_ROW.height,
            HANDLE_ROW.dot,
            HANDLE_ROW.dot,
          ];
    return rect(
      x + (parseFloat(place.style.left) + left) * zoom,
      y + (parseFloat(place.style.top) + top) * zoom,
      width * zoom,
      height * zoom
    );
  };
  for (const [side, size] of [
    ['offsetWidth', GRAPH_BOX.width],
    ['offsetHeight', GRAPH_BOX.height],
  ] as const) {
    vi.spyOn(HTMLElement.prototype, side, 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.matches('[data-box-place]') ? size : 0;
    });
  }
}

afterEach(() => {
  act(() => root.unmount());
  Element.prototype.getBoundingClientRect = laidOut;
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Renders the dagboard page with the providers an edition's root mounts, over the backend's
// dagCompute, and its snapshots, storage, bundles, brick catalog and code review when given,
// viewOnly or not, or the preview of the bundle from outside the app holds. The dagboard is
// settings-and-layouts, the widgets are the default ones and the shell has no slots, unless others
// are given.
export async function renderPage(
  dagCompute: {
    computeStream: DagCompute['computeStream'];
  },
  {
    snapshots,
    viewOnly,
    dagboard = settingsAndLayouts as unknown as DagboardJson,
    widgets = defaultWidgetRegistry,
    slots = {},
    storage,
    bundles,
    functionCatalog,
    codeReview,
    installed,
    workspaceSources,
    preview = false,
    dagboardRepository,
    history,
    userSettings = {},
  }: {
    snapshots?: FakePorts['snapshots'];
    viewOnly?: boolean;
    dagboard?: DagboardJson;
    widgets?: AppWidgetRegistry;
    slots?: ShellSlots;
    /** The single-user edition's storage port. */
    storage?: FakePorts['storage'];
    /** The single-user edition's bundles port. */
    bundles?: FakePorts['bundles'];
    functionCatalog?: FakePorts['functionCatalog'];
    /** The single-user edition's checks of code from outside. */
    codeReview?: FakePorts['codeReview'];
    /** The outside widget packages installed. */
    installed?: FakePorts['widgets'];
    /** The single-user edition's sources side by side. */
    workspaceSources?: FakePorts['workspaceSources'];
    /** Renders the preview of the bundle from outside in place of the stored dagboard. */
    preview?: boolean;
    /** The repository's other methods, such as put. */
    dagboardRepository?: FakePorts['dagboardRepository'];
    /** The page's history, the router's own in memory unless given, such as the browser's. */
    history?: RouterHistory;
    /** The user settings stored, none unless given. */
    userSettings?: UserSettingsJson;
  } = {}
) {
  const get = vi.fn().mockResolvedValue({ dagboard });
  const saveUserSettings = vi.fn(async () => undefined);
  const backend = fakeBackend({
    dagboardRepository: { get, ...dagboardRepository },
    dagCompute,
    ...(snapshots && { snapshots }),
    ...(storage && { storage }),
    ...(bundles && { bundles }),
    ...(functionCatalog && { functionCatalog }),
    ...(codeReview && { codeReview }),
    ...(installed && { widgets: installed }),
    ...(workspaceSources && { workspaceSources }),
    settingsRepository: {
      getUserSettings: async () => userSettings,
      saveUserSettings,
      // Nothing stored, so the edition's appearance applies
      getAppearance: async () => {
        throw new Response('{"code":5}', { status: 404 });
      },
    },
  });
  // The page reads what the route loaded, with no refetch
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity } },
  });
  // The edition's route: it reads where the dagboard is from its URL, and loads it first. It
  // matches every path, as an edition's dagboard route matches the page's own, so a navigation
  // that changes only the search stays on the path it's at
  const rootRoute = createRootRoute();
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({
        path: '$',
        getParentRoute: () => rootRoute,
        loader: () =>
          queryClient.ensureQueryData(
            dashboardQueryOptions(
              backend.dagboardRepository,
              'local',
              'mine',
              'prices'
            )
          ),
        component: () =>
          preview ? (
            <UntrustedPreviewPage dashboardId="prices" />
          ) : (
            <DashboardPage
              org="local"
              bucket="mine"
              dashboardId="prices"
              viewOnly={viewOnly}
            />
          ),
      }),
    ]),
    history:
      history ?? createMemoryHistory({ initialEntries: ['/?layout=xl'] }),
    // Inside the router, as the editions' InnerWrap has them, so a dialog can use the router
    InnerWrap: ({ children }) => (
      <ModalsProvider modals={contextModals}>{children}</ModalsProvider>
    ),
  });

  // The providers an edition's root mounts
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <BackendProvider backend={backend}>
          <TenantProvider scope={NO_ORGS}>
            <ShellSlotsProvider slots={slots}>
              <AppearanceProvider defaults={APPEARANCE}>
                <ThemeProvider router={router}>
                  <WidgetRegistryProvider value={widgets}>
                    <RouterProvider router={router} />
                  </WidgetRegistryProvider>
                </ThemeProvider>
              </AppearanceProvider>
            </ShellSlotsProvider>
          </TenantProvider>
        </BackendProvider>
      </QueryClientProvider>
    );
    await router.load();
  });
  return { get, router, saveUserSettings, queryClient };
}

// Waits for what `check` expects, letting the page render and its timers fire in between, all
// within act. It returns as soon as `check` passes, so its 3 s only matter on a busy CI runner,
// where the page's first compute call has come after more than 1 s (run)
export async function waitForPage(check: () => void, timeout = 3000) {
  const test = signal;
  const deadline = Date.now() + timeout;
  for (;;) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    if (test?.aborted) {
      throw test.reason;
    }
    try {
      check();
      return;
    } catch (e) {
      if (Date.now() > deadline) {
        throw e;
      }
    }
  }
}

// Whether the assistant's drawer shows on this wide screen
export const assistantShown = () =>
  drawerShown(useRightDrawer.getState(), true);

// Both drawers as the app first opens: the menu open and the assistant closed
export function closeAssistant() {
  const fresh = { sheet: false, hidden: false };
  useRightDrawer.setState({ ...fresh, state: 'closed' });
  useLeftDrawer.setState(fresh);
}

// A new root in the container, for a test that unmounted the page to render it again: the tests
// can't assign root, which this module exports
export function renewRoot() {
  root = createRoot(container);
}

// The toolbar's tests: Graph off after each, the toolbar's parts, and the page as the
// shell shows it
export const graphOff = () =>
  act(() => useLayoutStore.getState().setDashboardGraphShown(false));

/** A phone's screen, under 48em and 37.5em, for the rest of the test: each test starts wide. */
export function phoneScreen() {
  window.matchMedia = vi.fn((query: string) => ({
    matches: query.includes('max-width'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

export const toolbar = () =>
  document.querySelector<HTMLElement>("[data-tour='dagboard-toolbar']");
export const button = (label: string) =>
  toolbar()!.querySelector<HTMLButtonElement>(
    `[data-tour='dagboard-toolbar-${label.toLowerCase()}']`
  )!;
export const pressed = (label: string) =>
  button(label).getAttribute('aria-pressed') === 'true';
export const graph = () =>
  document.querySelector("[data-tour='dagboard-graph']");
// What the page shows: the dagboard, the graph, or both split
export const shownView = () =>
  document
    .querySelector("[data-tour='dagboard-split']")
    ?.getAttribute('data-view');
// The graph's control, in the split, which expands it and back
export const expandButton = () =>
  document.querySelector<HTMLButtonElement>(
    "[data-tour='dagboard-graph-expand']"
  );
// Graph, a toggle, opens the graph as it was closed, split or expanded, or a phone's graph
// alone, and the graph's control expands the split's graph and back
export const showView = async (label: 'Dagboard' | 'Graph' | 'Split') => {
  if ((label === 'Dagboard') === pressed('Graph')) {
    await click(button('Graph'));
  }
  if (shownView() === label.toLowerCase()) {
    return;
  }
  await waitForPage(() => expect(expandButton()).not.toBeNull());
  await click(expandButton()!);
  expect(shownView()).toBe(label.toLowerCase());
};
// The graph in view: once it has shown, Graph off keeps it, out of sight
export const graphShown = () =>
  graph() !== null &&
  graph()!.closest<HTMLElement>("[data-tour='dagboard-graph-pane']")?.style
    .visibility !== 'hidden';
export const editMode = () => useLayoutStore.getState().dashboardEditMode;
// The toolbar's unsaved changes, which show once the dagboard has some
export const unsaved = () =>
  toolbar()!.querySelector<HTMLElement>("[data-tour='dagboard-unsaved']");
export const isDirty = () => unsaved() !== null;
// And once a press of Edit or Graph has made its switch, after the frame that paints it
export const click = async (element: Element) => {
  await act(async () => (element as HTMLElement).click());
  await act(() => switched());
};
// A graph node's handle: an input's, as a target, or an output's, as a source
export const handle = (nodeId: number, type: 'source' | 'target') =>
  document.querySelector(
    `[data-box-place='${nodeId}'] [data-handle-type='${type}']`
  )!;

// A wire drawn from a node's output to another's input: a drag from one's handle that ends on the
// other's
export const connect = async (source: number, target: number) => {
  for (const [nodeId, type, event] of [
    [source, 'source', 'pointerdown'],
    [target, 'target', 'pointerup'],
  ] as const) {
    await act(async () => {
      handle(nodeId, type).dispatchEvent(
        Object.assign(
          new MouseEvent(event, { bubbles: true, cancelable: true }),
          { pointerId: 1 }
        )
      );
    });
  }
};

// The single-user edition's storage, which says where a dagboard lives, for Share
export const SHARING: FakePorts['storage'] = {
  share: async () => ({ where: 'browser' }),
};

// Renders the page with the shell's slots, the app's unless others are given, and waits for its
// dagboard, settings-and-layouts unless another is given, to show. The storage port is the
// single-user edition's unless another is given.
export const openPage = async ({
  slots = { dagboardToolbar: true },
  viewOnly,
  dagboard,
  storage = SHARING,
  functionCatalog,
  dagboardRepository,
  history,
  workspaceSources,
  userSettings,
}: {
  slots?: ShellSlots;
  viewOnly?: boolean;
  dagboard?: DagboardJson;
  storage?: FakePorts['storage'];
  functionCatalog?: FakePorts['functionCatalog'];
  dagboardRepository?: FakePorts['dagboardRepository'];
  history?: RouterHistory;
  workspaceSources?: FakePorts['workspaceSources'];
  userSettings?: UserSettingsJson;
} = {}) => {
  const { computeStream, calls } = fakeComputeStream();
  const { router, saveUserSettings, queryClient } = await renderPage(
    { computeStream },
    {
      slots,
      viewOnly,
      dagboard,
      storage,
      functionCatalog,
      dagboardRepository,
      history,
      workspaceSources,
      userSettings,
    }
  );
  await waitForPage(() => expect(calls).toHaveLength(1));
  // node 2 picks the subdagboard
  act(() => {
    calls[0]!.send({ computationUuid: 'c-1' }, { results: { id: 2 } });
    calls[0]!.end();
  });
  await waitForPage(() =>
    expect(container.textContent).toContain('Upper case')
  );
  return { router, calls, saveUserSettings, queryClient };
};

// The Share dialog, its tabs, and its PDF tab's controls
export const shareDialog = () =>
  document.querySelector<HTMLElement>('[role="dialog"]');
export const tab = (name: 'link' | 'pdf') =>
  document.querySelector<HTMLElement>(`[data-tour='share-dialog-${name}']`);
export const dialog = () =>
  document.querySelector<HTMLElement>("[data-tour='pdf-dialog']");
export const dialogPart = (part: string) =>
  dialog()!.querySelector<HTMLElement>(`[data-tour='pdf-dialog-${part}']`)!;
export const pickPaper = (paper: string) =>
  act(() => {
    const select = dialogPart('paper') as HTMLSelectElement;
    // React reads a change it didn't make itself through the value's own setter
    Object.getOwnPropertyDescriptor(
      HTMLSelectElement.prototype,
      'value'
    )!.set!.call(select, paper);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
// Share, then its PDF tab
export const openPdf = async () => {
  await click(button('Share'));
  await waitForPage(() => expect(tab('pdf')).not.toBeNull());
  await click(tab('pdf')!);
  await waitForPage(() => expect(dialog()).not.toBeNull());
};
