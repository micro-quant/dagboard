// @vitest-environment jsdom
// The conversion's modal over a fake backend: where it opens, the key form first, the
// pick and its limits, a workbook's, a CSV file's alone, the operations as they
// end, Cancel, the review and the import, and what closing, giving up and failing leave, a
// refused key's setup over the same pick; the review
// of what the assistant's panel converted; a public GitHub repo's, by its URL, on a backend
// that reads repos. On a backend without drafts: the review of what it saved,
// Keep and Discard.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import {
  Code,
  errorResponse,
  type AssistantKey,
  type BundleImport,
  type BundlePreview,
  type Bundles,
  type CodeImport,
  type CodeImportOperation,
  type CodeImportResult,
  type CodeImportSaved,
} from '@microquant/api-core';
import {
  AI_KEY_ERROR_DOMAIN,
  AI_KEY_REFUSED,
} from '@microquant/contracts/assistant';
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
import { create } from 'zustand';

import type { DefaultAppearance } from '../appearance/Appearance.types.ts';
import { AppearanceProvider } from '../appearance/AppearanceProvider.tsx';
import { BackendProvider } from '../backend/BackendProvider.tsx';
import { fakeBackend } from '../backend/fake-backend.ts';
import { WorkspaceButtons } from '../bundles/WorkspaceButtons.tsx';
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
import { usePanelConversion } from './usePanelConversion.ts';

// Iconify fetches icons over the network, so a test sees each one it would load
const icons: string[] = [];
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon({ icon }: { icon: string }, _ref) {
    icons.push(icon);
    return <svg data-iconify={icon} />;
  }),
}));

// The overlays these tests don't use
vi.mock('../overlays/spotlight/AppSpotlight.tsx', () => ({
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

const NOTEBOOK = 'sales_report.ipynb';
const BUNDLE = new Uint8Array([80, 75, 3, 4, 1, 2, 3]);

const OPERATIONS: CodeImportOperation[] = [
  { agent: 'notebook', operation: 'analyze_code', target: NOTEBOOK },
  {
    agent: 'notebook',
    operation: 'create_function',
    target: '_private/weekly_sales',
    error: 'line 3: invalid syntax',
  },
  {
    agent: 'notebook',
    operation: 'create_function',
    target: '_private/weekly_sales',
  },
  { agent: 'coordinator', operation: 'ask_specialist', target: 'notebook' },
  {
    agent: 'coordinator',
    operation: 'save_dagboard',
    target: 'mq.dagboard.Dagboard/_root/_private/Weekly sales',
  },
];

const RESULT: CodeImportResult = {
  answer: 'Here is your dagboard.',
  bundle: BUNDLE,
  report: {
    dagboard: 'Weekly sales',
    summary: 'The weekly units and revenue of one region.',
    map: [
      {
        file: NOTEBOOK,
        step: 'summary',
        bricks: ['_private/weekly_sales'],
        widgets: ['3', '4'],
        note: null,
      },
      {
        file: NOTEBOOK,
        step: 'plot',
        bricks: [],
        widgets: [],
        note: 'The chart is a Table: no widget draws it',
      },
    ],
    checks: [
      {
        step: 'summary',
        output: 0,
        node: '2',
        status: 'matched',
        expected: null,
        actual: null,
        note: null,
      },
      {
        step: 'rolling',
        output: 1,
        node: '5',
        status: 'differed',
        expected: '545',
        actual: '546',
        note: 'Rounded differently',
      },
      {
        step: 'plot',
        output: 0,
        node: null,
        status: 'unchecked',
        expected: null,
        actual: null,
        note: 'A chart has no saved data',
      },
    ],
    missingPackages: ['seaborn'],
  },
};

const PREVIEW: BundlePreview = {
  formatVersion: 1,
  readable: true,
  edition: 'single-user',
  build: 'dev',
  // A conversion's bundle is the app's own, as the conversion modal imports it
  backup: false,
  runtimes: [],
  dagboards: [
    {
      id: 'Weekly sales',
      searchMetadata: null,
      snapshot: false,
      exists: false,
    },
  ],
  functions: [{ id: '_private/weekly_sales', exists: false }],
  data: [],
  settings: [],
  missingRuntimes: [],
  missingBricks: [],
};

const IMPORTED: BundleImport = {
  imported: {
    dagboards: ['Weekly sales'],
    functions: ['_private/weekly_sales'],
    data: [],
    settings: [],
  },
  skipped: { dagboards: [], functions: [], data: [], settings: [] },
  missingRuntimes: [],
  missingBricks: [],
};

// The edition's key, which its dialog's form sets
const useKeyStore = create<{ set: boolean }>(() => ({ set: false }));
const KEY_SETUP: ShellSlots['assistantSetup'] = {
  useReady: () => useKeyStore((state) => state.set),
  Setup: () => null,
  dialog: {
    title: 'Link AI',
    Form: ({ action, dismiss, onDismiss, onLinked }) => (
      <>
        <button
          onClick={() => {
            useKeyStore.setState({ set: true });
            onLinked?.();
          }}
        >
          {action}
        </button>
        <button onClick={onDismiss}>{dismiss}</button>
      </>
    ),
  },
};

beforeAll(async () => {
  // The overlays load lazily: their modules load once, before the tests, so they appear at once
  await import('../user-settings/SettingsDialog.tsx');
  await import('../bundles/BundleOverlays.tsx');
  await import('./ConvertCodeModal.tsx');
});

let container: HTMLDivElement;
let root: Root;
let router: AnyRouter;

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
  Element.prototype.scrollIntoView = vi.fn();
  icons.length = 0;
  queryClient.clear();
  useOverlayStore.setState({ activeOverlay: null });
  useKeyStore.setState({ set: true });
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
  usePanelConversion.getState().clear();
});

type FakeBundles = { [M in keyof Bundles]: Mock<Bundles[M]> };
type FakeConvert = Mock<CodeImport['convert']>;

function fakeBundles(): FakeBundles {
  return {
    export: vi.fn<Bundles['export']>(async () => BUNDLE),
    exportRepo: vi.fn<Bundles['exportRepo']>(async () => BUNDLE),
    preview: vi.fn<Bundles['preview']>(async () => PREVIEW),
    import: vi.fn<Bundles['import']>(async () => IMPORTED),
    source: vi.fn<Bundles['source']>(async () => null),
    trust: vi.fn<Bundles['trust']>(),
    listSources: vi.fn<Bundles['listSources']>(async () => []),
    update: vi.fn<Bundles['update']>(),
    openSandbox: vi.fn<Bundles['openSandbox']>(),
    pushRepo: vi.fn<Bundles['pushRepo']>(),
  };
}

/** A conversion that gives the operations, then the result. */
const converting = (
  operations = OPERATIONS,
  result: CodeImportResult = RESULT
): FakeConvert =>
  vi.fn<CodeImport['convert']>(async (_request, onOperation) => {
    for (const operation of operations) onOperation(operation);
    return result;
  });

const KEY_STATUS: Partial<AssistantKey> = {
  status: async () => ({
    vendor: 'anthropic',
    model: 'claude-test',
    set: true,
    remember: true,
  }),
};

/**
 * Renders the open main menu, the page at `path` and the overlays, over a backend with bundles,
 * unless they're null, the user's key, unless it's null, and, unless it's null, the conversion,
 * with the rest of `codeImport`.
 */
async function render(
  path: string,
  {
    convert = converting(),
    codeImport = {},
    bundles = fakeBundles(),
    assistantKey = KEY_STATUS,
    scope = NO_ORGS,
    slots = {},
  }: {
    convert?: FakeConvert | null;
    codeImport?: Omit<Partial<CodeImport>, 'convert'>;
    bundles?: FakeBundles | null;
    assistantKey?: Partial<AssistantKey> | null;
    scope?: Scope;
    slots?: ShellSlots;
  } = {}
) {
  const backend = fakeBackend({
    ...(bundles && { bundles }),
    ...(assistantKey && { assistantKey }),
    ...(convert && { codeImport: { convert, ...codeImport } }),
    dagboardRepository: { listSummaries: async () => [] },
    settingsRepository: {
      getUserSettings: async () => ({}),
      getAppearance: async () => {
        throw new Response('{"code":5}', { status: 404 });
      },
    },
  });
  const rootRoute = createRootRoute({
    component: () => (
      <>
        <MenuDrawer />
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
        component: () => <p>home</p>,
      }),
      createRoute({
        path: 'dashboards',
        getParentRoute: () => rootRoute,
        component: WorkspaceButtons,
      }),
      createRoute({
        path: 'dashboards/$bucket/$dashboardId',
        getParentRoute: () => rootRoute,
        component: () => <p>a dagboard</p>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });

  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <TenantProvider scope={scope}>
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
  return { bundles: bundles!, convert };
}

/** Lets the lazy overlays load and the queries answer. */
async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
}

const menuItems = () =>
  [...container.querySelectorAll('[data-tour^="main-menu-"]')].map(
    (item) => item.textContent
  );

/** A button anywhere in the document, the portals included, by its text. */
const button = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent === text
  );

async function click(element: HTMLElement | undefined | null) {
  expect(element).toBeTruthy();
  await act(async () => element!.click());
  await settle();
}

const modal = () => document.querySelector('.mantine-Modal-content');
const modalTitles = () =>
  [...document.querySelectorAll('.mantine-Modal-title')].map(
    (title) => title.textContent
  );
const texts = (testId: string) =>
  [...document.querySelectorAll(`[data-testid="${testId}"]`)].map(
    (element) => element.textContent
  );

/** A file, with the arrayBuffer() jsdom's lacks, of `size` bytes when given. */
function file(name: string, text = '{}', size?: number): File {
  const bytes = new TextEncoder().encode(text);
  const made = Object.assign(new File([bytes], name), {
    arrayBuffer: async () => bytes.slice().buffer,
  });
  if (size !== undefined) {
    Object.defineProperty(made, 'size', { value: size });
  }
  return made;
}

/** Picks files in the modal's code input, or its data files' input. */
async function pick(which: 'code' | 'data', files: File[]) {
  const input = document.querySelector<HTMLInputElement>(
    which === 'code'
      ? '.mantine-Modal-content input[type="file"]:not([multiple])'
      : '.mantine-Modal-content input[type="file"][multiple]'
  )!;
  expect(input).not.toBeNull();
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
}

async function typePrompt(text: string) {
  const prompt = document.querySelector<HTMLTextAreaElement>(
    '.mantine-Modal-content textarea'
  )!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value'
    )!.set!;
    setter.call(prompt, text);
    prompt.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const problem = () =>
  document.querySelector('.mantine-Modal-content [role="alert"]')?.textContent;

const repoInput = () =>
  document.querySelector<HTMLInputElement>(
    '.mantine-Modal-content input[data-testid="code-import-repo"]'
  );

async function typeRepo(url: string) {
  const input = repoInput()!;
  expect(input).not.toBeNull();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    )!.set!;
    setter.call(input, url);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Opens the modal from the list, and picks the notebook and its data. */
async function openAndPick() {
  await click(button('Convert a notebook or code'));
  await pick('code', [file(NOTEBOOK, '{"cells": []}')]);
  await pick('data', [file('sales.csv', 'date,units\n')]);
}

describe('where it opens', () => {
  it('opens from the main menu and above the list, for a backend that converts code', async () => {
    await render('/dashboards');
    // Alone in the Workspace group, since backup and restore are in Settings' Your data.
    // It's there once the lazy modal has mounted and said the backend converts code.
    await vi.waitFor(() =>
      expect(menuItems()).toContain('Convert a notebook or code')
    );
    expect(menuItems()).not.toContain('Export workspace');
    expect(menuItems()).not.toContain('Import a bundle');
    await click(
      container.querySelector<HTMLElement>(
        '[data-tour="main-menu-Convert a notebook or code"]'
      )
    );
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'convertCode',
    });
    expect(modal()!.textContent).toContain(
      'Choose a notebook, a module, a zip, a workbook, or a CSV file'
    );
    expect(icons).toContain('tabler:file-code');
    // The modal draws no Iconify icon
    expect(modal()!.querySelector('[data-iconify]')).toBeNull();
  });

  it("isn't there without the conversion", async () => {
    await render('/dashboards', { convert: null });
    expect(menuItems()).not.toContain('Convert a notebook or code');
    expect(button('Convert a notebook or code')).toBeUndefined();
    act(() =>
      useOverlayStore.setState({ activeOverlay: { type: 'convertCode' } })
    );
    await settle();
    expect(modal()).toBeNull();
  });

  it("isn't there for a conversion with neither bundles to import it nor a discard", async () => {
    await render('/dashboards', { bundles: null });
    expect(menuItems()).not.toContain('Convert a notebook or code');
    expect(button('Convert a notebook or code')).toBeUndefined();
  });
});

describe('the pick', () => {
  it("is the edition's setup dialog until the assistant is ready, whose Continue goes on to the conversion", async () => {
    useKeyStore.setState({ set: false });
    await render('/dashboards', { slots: { assistantSetup: KEY_SETUP } });
    await click(button('Convert a notebook or code'));
    expect(modalTitles()).toEqual(['Link AI']);
    expect(modal()!.textContent).not.toContain(
      'Choose a notebook, a module, a zip, a workbook, or a CSV file'
    );
    await click(button('Continue'));
    expect(modalTitles()).toEqual(['Convert a notebook or code']);
    expect(modal()!.textContent).toContain(
      'Choose a notebook, a module, a zip, a workbook, or a CSV file'
    );
  });

  it("closes from the setup dialog's Not now, and opens nothing else", async () => {
    useKeyStore.setState({ set: false });
    await render('/dashboards', { slots: { assistantSetup: KEY_SETUP } });
    await click(button('Convert a notebook or code'));
    await click(button('Not now'));
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
    // Once its closing transition ends
    await vi.waitFor(() => expect(modal()).toBeNull());
    expect(useKeyStore.getState().set).toBe(false);
  });

  it("says what the vendor gets, takes a notebook, a module or a project's zip, and refuses what the backend would", async () => {
    await render('/dashboards');
    await click(button('Convert a notebook or code'));
    expect(texts('code-import-vendor')).toEqual([
      "Anthropic gets your code, the data files the assistant reads, your prompt and the Logic Bricks' results, with your key.",
    ]);
    expect(button('Convert')!.disabled).toBe(true);
    const input = document.querySelector<HTMLInputElement>(
      '.mantine-Modal-content input[type="file"]:not([multiple])'
    )!;
    expect(input.accept).toBe('.ipynb,.py,.zip,.xlsx,.xlsm,.csv');

    await pick('code', [file('notes.txt')]);
    expect(problem()).toBe(
      "notes.txt can't be converted. Choose a notebook (.ipynb), a Python module (.py), a project's zip (.zip), an Excel workbook (.xlsx, .xlsm), or a CSV file alone (.csv)."
    );
    expect(button('Convert')!.disabled).toBe(true);

    // A project, as a zip
    await pick('code', [file('sales.zip', 'PK')]);
    expect(texts('code-import-code')).toEqual(['sales.zip (1 kB)']);
    expect(problem()).toBeUndefined();

    await pick('code', [file('report.py', 'print(1)\n')]);
    expect(texts('code-import-code')).toEqual(['report.py (1 kB)']);
    expect(problem()).toBeUndefined();
    expect(button('Convert')!.disabled).toBe(false);

    await pick('data', [file('report.py')]);
    expect(problem()).toBe('Two files are named report.py. Remove one.');
    await click(
      document.querySelector<HTMLElement>('[aria-label="Remove report.py"]')
    );
    expect(problem()).toBeUndefined();

    await pick('data', [file('big.csv', '', 21 * 1024 * 1024)]);
    expect(problem()).toBe(
      'big.csv is 21.0 MB, over the 20 MB limit for a file.'
    );
    await click(
      document.querySelector<HTMLElement>('[aria-label="Remove big.csv"]')
    );

    await pick(
      'data',
      Array.from({ length: 11 }, (_, i) => file(`part-${i}.csv`))
    );
    expect(problem()).toBe(
      '11 data files is too many. Remove some, to keep 10 at most.'
    );
    expect(button('Convert')!.disabled).toBe(true);
  });

  // The Remove that had the focus goes with its file, so the focus would fall to the page
  it("keeps the focus in place as a data file's Remove goes with it", async () => {
    await render('/dashboards');
    await click(button('Convert a notebook or code'));
    await pick('data', [file('a.csv'), file('b.csv'), file('c.csv')]);
    const remove = (name: string) =>
      document.querySelector<HTMLElement>(`[aria-label="Remove ${name}"]`);
    const focusAndClick = async (name: string) => {
      act(() => remove(name)!.focus());
      await click(remove(name));
    };

    // An earlier file's Remove stays, for the file that moves into its place
    await focusAndClick('a.csv');
    expect(texts('code-import-data')).toEqual(['b.csv (1 kB)', 'c.csv (1 kB)']);
    expect(document.activeElement).toBe(remove('b.csv'));

    // The last file's goes, so the focus goes to the file now last
    await focusAndClick('c.csv');
    expect(texts('code-import-data')).toEqual(['b.csv (1 kB)']);
    expect(document.activeElement).toBe(remove('b.csv'));

    // And with none left, to Add data files
    await focusAndClick('b.csv');
    expect(texts('code-import-data')).toEqual([]);
    expect(document.activeElement).toBe(button('Add data files'));
  });
});

describe('a file given elsewhere', () => {
  it('is the pick, with its prompt, and converts once the user chooses Convert', async () => {
    const convert = vi.fn<CodeImport['convert']>(async () => RESULT);
    await render('/dashboards', { convert });
    act(() =>
      useOverlayStore.getState().setActiveOverlay({
        type: 'convertCode',
        handedOff: {
          code: file(NOTEBOOK, '{"cells": []}'),
          prompt: 'One region at a time',
        },
      })
    );
    await settle();
    expect(texts('code-import-code')).toEqual([`${NOTEBOOK} (1 kB)`]);
    expect(
      document.querySelector<HTMLTextAreaElement>(
        '.mantine-Modal-content textarea'
      )!.value
    ).toBe('One region at a time');
    expect(texts('code-import-vendor')).toHaveLength(1);
    // Nothing goes to the vendor before Convert
    expect(convert).not.toHaveBeenCalled();
    await click(button('Convert'));
    const [request] = convert.mock.calls[0]!;
    expect(request.code.name).toBe(NOTEBOOK);
    expect(request.prompt).toBe('One region at a time');
  });

  it("says when the file didn't reach the app, and keeps the prompt", async () => {
    await render('/dashboards');
    act(() =>
      useOverlayStore.getState().setActiveOverlay({
        type: 'convertCode',
        handedOff: { code: null, prompt: 'Weekly totals' },
      })
    );
    await settle();
    expect(modal()!.textContent).toContain(
      "The file didn't arrive, or took too long. Choose it again here."
    );
    expect(texts('code-import-code')).toEqual([
      'No notebook, module, project, workbook, or CSV file yet',
    ]);
    expect(
      document.querySelector<HTMLTextAreaElement>(
        '.mantine-Modal-content textarea'
      )!.value
    ).toBe('Weekly totals');
    expect(button('Convert')!.disabled).toBe(true);
  });
});

describe("what the assistant's panel converted", () => {
  it('opens at its review, converts nothing more, and its Import says so in the panel', async () => {
    const convert = vi.fn<CodeImport['convert']>(async () => RESULT);
    const track = vi.fn();
    const { bundles } = await render('/dashboards', {
      convert,
      slots: { track },
    });
    const picked = {
      code: file(NOTEBOOK, '{"cells": []}'),
      data: [file('sales.csv', 'week,units')],
      prompt: 'One region at a time',
    };
    // The panel's conversion, converted
    usePanelConversion.setState({
      conversion: {
        picked,
        status: 'converted',
        operations: OPERATIONS,
        result: RESULT,
      },
    });
    act(() =>
      useOverlayStore.getState().setActiveOverlay({
        type: 'convertCode',
        handedOff: { ...picked, converted: RESULT },
      })
    );
    await settle();
    expect(bundles.preview).toHaveBeenCalledWith(BUNDLE);
    expect(texts('code-import-summary')).toEqual([
      'The weekly units and revenue of one region.',
    ]);
    expect(texts('bundle-dagboard')).toEqual(['Weekly sales']);
    expect(convert).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();

    await click(button('Import'));
    expect(bundles.import).toHaveBeenCalledWith(BUNDLE, 'skip');
    expect(router.state.location.pathname).toBe(
      '/dashboards/mine/Weekly sales'
    );
    expect(usePanelConversion.getState().conversion?.status).toBe('accepted');
    // Counted for the edition's analytics, by the kind of code only
    expect(track).toHaveBeenCalledExactlyOnceWith('Conversion done', {
      kind: 'notebook',
    });
  });

  it('Start over goes back to its files and prompt, to convert again here', async () => {
    const convert = vi.fn<CodeImport['convert']>(async () => RESULT);
    await render('/dashboards', { convert });
    act(() =>
      useOverlayStore.getState().setActiveOverlay({
        type: 'convertCode',
        handedOff: {
          code: file(NOTEBOOK, '{"cells": []}'),
          data: [file('sales.csv', 'week,units')],
          prompt: 'One region at a time',
          converted: RESULT,
        },
      })
    );
    await settle();
    await click(button('Start over'));
    expect(texts('code-import-code')).toEqual([`${NOTEBOOK} (1 kB)`]);
    expect(texts('code-import-data')).toEqual(['sales.csv (1 kB)']);
    expect(
      document.querySelector<HTMLTextAreaElement>(
        '.mantine-Modal-content textarea'
      )!.value
    ).toBe('One region at a time');
  });
});

describe("a workbook's conversion", () => {
  const WORKBOOK = 'sales.xlsx';
  const WORKBOOK_RESULT: CodeImportResult = {
    ...RESULT,
    report: {
      ...RESULT.report!,
      map: [
        {
          file: WORKBOOK,
          step: 'Orders!E2:E21',
          bricks: ['_private/revenue'],
          widgets: [],
          note: null,
        },
      ],
      checks: [
        {
          step: 'Summary!B1',
          output: 0,
          node: '2',
          status: 'differed',
          expected: '575',
          actual: '574',
          note: null,
        },
      ],
      missingPackages: [],
    },
  };

  it("takes no data files, says what the vendor gets of it, and reports on the workbook's parts and saved values", async () => {
    const convert = converting(
      [
        { agent: 'spreadsheet', operation: 'analyze_sheet', target: WORKBOOK },
        { agent: 'spreadsheet', operation: 'read_sheet', target: WORKBOOK },
      ],
      WORKBOOK_RESULT
    );
    await render('/dashboards', { convert });
    await click(button('Convert a notebook or code'));
    // Data files picked for a notebook aren't sent with a workbook
    await pick('code', [file(NOTEBOOK)]);
    await pick('data', [file('sales.csv')]);
    await pick('code', [file(WORKBOOK, 'PK')]);
    expect(texts('code-import-code')).toEqual([`${WORKBOOK} (1 kB)`]);
    expect(texts('code-import-data')).toEqual([]);
    expect(
      document.querySelector('.mantine-Modal-content input[multiple]')
    ).toBeNull();
    expect(texts('code-import-workbook')).toEqual([
      'Each table in the workbook becomes a data file the Logic Bricks read.',
    ]);
    expect(texts('code-import-vendor')).toEqual([
      "Anthropic gets the workbook's formulas and layout, its inputs, the first 10 rows of each table, your prompt and the first 10 rows of the Logic Bricks' results, with your key. The rest of its data stays in this browser.",
    ]);
    expect(problem()).toBeUndefined();

    await click(button('Convert'));
    const [request] = convert.mock.calls[0]!;
    expect(request.code.name).toBe(WORKBOOK);
    expect(request.data).toEqual([]);
    expect(modal()!.textContent).toContain('What each part became');
    expect(texts('code-import-step')).toEqual([
      `Orders!E2:E21 in ${WORKBOOK}: revenue`,
    ]);
    expect(modal()!.textContent).toContain('Checks against the saved values');
    expect(texts('code-import-check')).toEqual([
      'differedSummary!B1: the workbook saved 575, and the dagboard gives 574',
    ]);
  });

  it('names the operations on the workbook', async () => {
    const convert = vi.fn<CodeImport['convert']>(
      (_request, onOperation) =>
        new Promise(() => {
          onOperation({
            agent: 'spreadsheet',
            operation: 'analyze_sheet',
            target: WORKBOOK,
          });
          onOperation({
            agent: 'spreadsheet',
            operation: 'read_sheet',
            target: WORKBOOK,
          });
        })
    );
    await render('/dashboards', { convert });
    await click(button('Convert a notebook or code'));
    await pick('code', [file(WORKBOOK, 'PK')]);
    await click(button('Convert'));
    expect(texts('code-import-operation')).toEqual([
      `spreadsheet analysed ${WORKBOOK}`,
      `spreadsheet read the cells of ${WORKBOOK}`,
    ]);
    expect(texts('code-import-spent')).toEqual([]);
  });

  it('shows what the conversion has spent so far, as the latest operation says', async () => {
    const tokens = { input: 900, cacheRead: 30_000, cacheWrite: 2000, output: 4000 };
    const convert = vi.fn<CodeImport['convert']>(
      (_request, onOperation) =>
        new Promise(() => {
          onOperation({ agent: 'spreadsheet', operation: 'analyze_sheet', target: WORKBOOK, spent: { tokens, cost: 0.1 } });
          onOperation({ agent: 'spreadsheet', operation: 'read_sheet', target: WORKBOOK, spent: { tokens, cost: 0.426 } });
        })
    );
    await render('/dashboards', { convert });
    await click(button('Convert a notebook or code'));
    await pick('code', [file(WORKBOOK, 'PK')]);
    await click(button('Convert'));
    expect(texts('code-import-spent')).toEqual(['About $0.43 spent so far']);
  });
});

describe("a CSV file's conversion", () => {
  it('takes no data files, says what the vendor gets of it, and converts it alone with the prompt', async () => {
    const convert = vi.fn<CodeImport['convert']>(() => new Promise(() => {}));
    await render('/dashboards', { convert });
    await click(button('Convert a notebook or code'));
    // Data files picked for a notebook aren't sent with a CSV file
    await pick('code', [file(NOTEBOOK)]);
    await pick('data', [file('prices.csv')]);
    await pick('code', [file('sales.csv', 'date,units\n')]);
    expect(texts('code-import-code')).toEqual(['sales.csv (1 kB)']);
    expect(
      document.querySelector('.mantine-Modal-content input[multiple]')
    ).toBeNull();
    expect(texts('code-import-table')).toEqual([
      'The CSV file becomes a data file the Logic Bricks read. Say below what to make of it.',
    ]);
    expect(texts('code-import-vendor')).toEqual([
      "Anthropic gets the CSV file's columns and first 10 rows, your prompt and the first 10 rows of the Logic Bricks' results, with your key. The rest of its data stays in this browser.",
    ]);
    expect(problem()).toBeUndefined();

    await typePrompt("Forecast next quarter's revenue by region");
    await click(button('Convert'));
    const [request] = convert.mock.calls[0]!;
    expect([request.code.name, request.data, request.prompt]).toEqual([
      'sales.csv',
      [],
      "Forecast next quarter's revenue by region",
    ]);
    expect(modal()!.textContent).toContain(
      'The assistant is reading the CSV file.'
    );
  });
});

describe('a conversion', () => {
  it('shows each operation as it ends, then the report above the preview, and imports and opens the dagboard', async () => {
    let finish!: () => void;
    const convert = vi.fn<CodeImport['convert']>(
      async (_request, onOperation) => {
        for (const operation of OPERATIONS) onOperation(operation);
        await new Promise<void>((resolve) => (finish = resolve));
        return RESULT;
      }
    );
    const { bundles } = await render('/dashboards', { convert });
    await openAndPick();
    await typePrompt('  One region at a time  ');
    await click(button('Convert'));

    // The request, with the files' bytes and the prompt trimmed
    const [request, , signal] = convert.mock.calls[0]!;
    expect(request.code.name).toBe(NOTEBOOK);
    expect(new TextDecoder().decode(request.code.data)).toBe('{"cells": []}');
    expect(request.data.map(({ name }) => name)).toEqual(['sales.csv']);
    expect(request.prompt).toBe('One region at a time');
    expect(signal?.aborted).toBe(false);

    expect(modal()!.textContent).toContain(`Converting ${NOTEBOOK}…`);
    expect(texts('code-import-operation')).toEqual([
      `notebook analysed ${NOTEBOOK}`,
      'notebook wrote the Logic Brick weekly_salesFailed: line 3: invalid syntax',
      'notebook wrote the Logic Brick weekly_sales',
      'coordinator handed the file to the notebook specialist',
      'coordinator saved the dagboard Weekly sales',
    ]);

    await act(async () => finish());
    await settle();
    expect(bundles.preview).toHaveBeenCalledWith(BUNDLE);
    expect(texts('code-import-summary')).toEqual([
      'The weekly units and revenue of one region.',
    ]);
    expect(texts('code-import-step')).toEqual([
      `summary in ${NOTEBOOK}: weekly_sales and 2 Input or Viz Bricks`,
      `plot in ${NOTEBOOK}: left outThe chart is a Table: no widget draws it`,
    ]);
    expect(texts('code-import-check')).toEqual([
      'matchedsummary, output 1',
      'differedrolling, output 2: the notebook saved 545, and the dagboard gives 546. Rounded differently',
      'not checkedplot, output 1. A chart has no saved data',
    ]);
    expect(texts('code-import-packages')[0]).toContain(
      'The code imports seaborn'
    );
    expect(texts('bundle-dagboard')).toEqual(['Weekly sales']);
    expect(texts('bundle-brick')).toEqual(['weekly_sales']);
    // Nothing exists, so there's nothing to keep or replace
    expect(
      document.querySelector('.mantine-Modal-content input[value="skip"]')
    ).toBeNull();

    await click(button('Import'));
    expect(bundles.import).toHaveBeenCalledWith(BUNDLE, 'skip');
    expect(router.state.location.pathname).toBe(
      '/dashboards/mine/Weekly sales'
    );
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
  });

  it('asks to keep or replace what the workspace has, and says when the user kept their own dagboard', async () => {
    const bundles = fakeBundles();
    bundles.preview.mockResolvedValue({
      ...PREVIEW,
      dagboards: [{ ...PREVIEW.dagboards[0]!, exists: true }],
    });
    bundles.import.mockResolvedValue({
      ...IMPORTED,
      imported: { ...IMPORTED.imported, dagboards: [] },
      skipped: { ...IMPORTED.skipped, dagboards: ['Weekly sales'] },
    });
    await render('/dashboards', { bundles });
    await openAndPick();
    await click(button('Convert'));
    await click(button('Import'));
    expect(bundles.import).toHaveBeenLastCalledWith(BUNDLE, 'skip');
    // Its brick is new, so it was imported
    expect(modal()!.textContent).toContain(
      "You kept your own Weekly sales, so the converted one wasn't imported, but its Logic Bricks were: weekly_sales. Choose Replace mine to import it."
    );
    expect(router.state.location.pathname).toBe('/dashboards');

    await click(
      document.querySelector<HTMLElement>(
        '.mantine-Modal-content input[value="replace"]'
      )
    );
    bundles.import.mockResolvedValue(IMPORTED);
    await click(button('Import'));
    expect(bundles.import).toHaveBeenLastCalledWith(BUNDLE, 'replace');
    expect(router.state.location.pathname).toBe(
      '/dashboards/mine/Weekly sales'
    );
  });

  it('gives Import back the focus that the browser took from it where the import fails', async () => {
    const bundles = fakeBundles();
    let fail = () => {};
    bundles.import.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          fail = () => reject(new Error('Your private folder is full'));
        })
    );
    await render('/dashboards', { bundles });
    await openAndPick();
    await click(button('Convert'));
    const blurred = blurWhenDisabled();
    const importButton = button('Import')!;
    focusFromKeyboard(importButton);
    await click(importButton);
    expect(blurred()).toBe(1);
    // Meanwhile the focus waits on the dialog, inside its focus trap
    expect(document.activeElement).toBe(importButton.closest('[role="dialog"]'));

    await act(async () => fail());
    await settle();
    expect(modal()!.textContent).toContain('The import failed');
    expect(document.activeElement).toBe(importButton);
  });

  it('says the user kept their own dagboard without naming bricks when none were imported', async () => {
    const bundles = fakeBundles();
    bundles.preview.mockResolvedValue({
      ...PREVIEW,
      dagboards: [{ ...PREVIEW.dagboards[0]!, exists: true }],
    });
    bundles.import.mockResolvedValue({
      ...IMPORTED,
      imported: { ...IMPORTED.imported, dagboards: [], functions: [] },
      skipped: { ...IMPORTED.skipped, dagboards: ['Weekly sales'] },
    });
    await render('/dashboards', { bundles });
    await openAndPick();
    await click(button('Convert'));
    await click(button('Import'));
    expect(modal()!.textContent).toContain(
      "You kept your own Weekly sales, so the converted one wasn't imported. Choose Replace mine to import it."
    );
  });

  it('Cancel aborts the conversion, saves nothing, and keeps the files', async () => {
    let signal: AbortSignal | undefined;
    const convert = vi.fn<CodeImport['convert']>(
      (_request, onOperation, given) =>
        new Promise((_resolve, reject) => {
          signal = given;
          onOperation(OPERATIONS[0]!);
          given!.addEventListener('abort', () => reject(given!.reason));
        })
    );
    const { bundles } = await render('/dashboards', { convert });
    await openAndPick();
    await click(button('Convert'));
    expect(texts('code-import-operation')).toHaveLength(1);

    await click(button('Cancel'));
    expect(signal!.aborted).toBe(true);
    expect(modal()!.textContent).toContain(
      'The conversion was cancelled, and nothing was saved.'
    );
    expect(texts('code-import-code')).toEqual([`${NOTEBOOK} (1 kB)`]);
    expect(texts('code-import-data')).toHaveLength(1);
    expect(bundles.preview).not.toHaveBeenCalled();
    expect(bundles.import).not.toHaveBeenCalled();
  });

  it('says the conversion as it starts and as its review shows, and gives the focus to Cancel, then Import', async () => {
    let finish!: () => void;
    const convert = vi.fn<CodeImport['convert']>(
      async (_request, onOperation) => {
        onOperation(OPERATIONS[0]!);
        await new Promise<void>((resolve) => (finish = resolve));
        return RESULT;
      }
    );
    await render('/dashboards', { convert });
    await openAndPick();
    const status = document.querySelector('[data-testid="code-import-status"]')!;
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent).toBe('');

    const convertButton = button('Convert')!;
    act(() => convertButton.focus());
    await click(convertButton);
    expect(status.isConnected).toBe(true);
    expect(status.textContent).toBe(`Converting ${NOTEBOOK}…`);
    // Convert went with the form: the focus is on Cancel, not on the page
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(button('Cancel'))
    );

    // Each operation shows in the list, without being said again
    await act(async () => finish());
    await settle();
    expect(status.textContent).toBe(
      'The weekly units and revenue of one region.'
    );
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(button('Import'))
    );
  });

  it('gives Try again the focus where the conversion fails, and Convert once Cancel or Try again goes back', async () => {
    let fail = () => {};
    const convert = vi.fn<CodeImport['convert']>(
      (_request, _onOperation, given) =>
        new Promise((_resolve, reject) => {
          fail = () => reject(new Error('The AI vendor is busy'));
          given!.addEventListener('abort', () => reject(given!.reason));
        })
    );
    await render('/dashboards', { convert });
    await openAndPick();
    act(() => button('Convert')!.focus());
    await click(button('Convert'));
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(button('Cancel'))
    );

    await act(async () => fail());
    await settle();
    expect(problem()).toContain('The AI vendor is busy');
    // The alert says the failure, so the status doesn't say it again
    expect(texts('code-import-status')).toEqual(['']);
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(button('Try again'))
    );

    await click(button('Try again'));
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(button('Convert'))
    );

    await click(button('Convert'));
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(button('Cancel'))
    );
    await click(button('Cancel'));
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(button('Convert'))
    );
  });

  it('closing at the review saves nothing, and the next opening starts afresh', async () => {
    const { bundles } = await render('/dashboards');
    await openAndPick();
    await click(button('Convert'));
    expect(texts('code-import-summary')).toHaveLength(1);

    await click(document.querySelector<HTMLElement>('.mantine-Modal-close'));
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
    expect(bundles.import).not.toHaveBeenCalled();

    await click(button('Convert a notebook or code'));
    expect(texts('code-import-code')).toEqual([
      'No notebook, module, project, workbook, or CSV file yet',
    ]);
    expect(texts('code-import-data')).toEqual([]);
  });

  it('closing while it converts cancels the conversion', async () => {
    let signal: AbortSignal | undefined;
    const convert = vi.fn<CodeImport['convert']>(
      (_request, _onOperation, given) =>
        new Promise((_resolve, reject) => {
          signal = given;
          given!.addEventListener('abort', () => reject(given!.reason));
        })
    );
    await render('/dashboards', { convert });
    await openAndPick();
    await click(button('Convert'));
    await click(document.querySelector<HTMLElement>('.mantine-Modal-close'));
    expect(signal!.aborted).toBe(true);
  });

  it("shows the model's answer when it made no dagboard, and Try again keeps the files and the prompt", async () => {
    const convert = converting(OPERATIONS.slice(0, 1), {
      answer: "The notebook reads a database this app can't reach.",
    });
    const { bundles } = await render('/dashboards', { convert });
    await openAndPick();
    await typePrompt('Weekly only');
    await click(button('Convert'));
    expect(modal()!.textContent).toContain('The assistant made no dagboard');
    expect(modal()!.textContent).toContain(
      "The notebook reads a database this app can't reach."
    );
    expect(bundles.preview).not.toHaveBeenCalled();

    await click(button('Try again'));
    expect(texts('code-import-code')).toEqual([`${NOTEBOOK} (1 kB)`]);
    expect(
      document.querySelector<HTMLTextAreaElement>(
        '.mantine-Modal-content textarea'
      )!.value
    ).toBe('Weekly only');
    await click(button('Convert'));
    expect(convert).toHaveBeenCalledTimes(2);
  });

  it("shows the backend's message when the conversion fails, and can try again", async () => {
    const convert = vi.fn<CodeImport['convert']>(async () => {
      throw {
        code: Code.RESOURCE_EXHAUSTED,
        message:
          'The conversion stopped after 100 steps without handing you a dagboard',
        details: [],
      };
    });
    await render('/dashboards', { convert });
    await openAndPick();
    await click(button('Convert'));
    expect(modal()!.textContent).toContain('The conversion failed');
    expect(modal()!.textContent).toContain(
      'The conversion stopped after 100 steps without handing you a dagboard'
    );
    await click(button('Try again'));
    expect(button('Convert')!.disabled).toBe(false);
  });
});

describe('a dear conversion', () => {
  it('says what it may cost before it runs, and converts only once the user chooses Convert there', async () => {
    const estimate = vi.fn<NonNullable<CodeImport['estimate']>>(async () => ({
      low: 0.8,
      high: 2.4,
    }));
    const { convert } = await render('/dashboards', {
      codeImport: { estimate },
    });
    await openAndPick();
    await typePrompt('One region');
    await click(button('Convert'));

    // It's estimated from the request the conversion would send
    const [request] = estimate.mock.calls[0]!;
    expect(request.code.name).toBe(NOTEBOOK);
    expect(request.data.map(({ name }) => name)).toEqual(['sales.csv']);
    expect(request.prompt).toBe('One region');
    expect(convert).not.toHaveBeenCalled();
    expect(texts('conversion-cost')[0]).toContain(
      'may cost about $0.80 to $2.40'
    );

    // Back keeps the files, and the next Convert asks again
    await click(button('Back'));
    expect(texts('code-import-code')).toEqual([`${NOTEBOOK} (1 kB)`]);
    await click(button('Convert'));
    expect(estimate).toHaveBeenCalledTimes(2);
    expect(convert).not.toHaveBeenCalled();

    await click(button('Convert'));
    expect(convert).toHaveBeenCalledTimes(1);
    expect(estimate).toHaveBeenCalledTimes(2);
    expect(texts('code-import-summary')).toEqual([
      'The weekly units and revenue of one region.',
    ]);
  });

  it('converts straight away when it may cost little, or when the estimate fails', async () => {
    const estimate = vi.fn<NonNullable<CodeImport['estimate']>>(async () => ({
      low: 0.3,
      high: 1.2,
    }));
    const { convert } = await render('/dashboards', {
      codeImport: { estimate },
    });
    await openAndPick();
    await click(button('Convert'));
    expect(estimate).toHaveBeenCalledTimes(1);
    expect(convert).toHaveBeenCalledTimes(1);
    expect(texts('conversion-cost')).toEqual([]);

    await click(button('Start over'));
    estimate.mockRejectedValue(new Error('no estimate'));
    await click(button('Convert'));
    expect(convert).toHaveBeenCalledTimes(2);
  });
});

describe('a refused key', () => {
  const REFUSED = 'The AI vendor refused the key. Check it, or set another.';
  const refusing = () =>
    vi.fn<CodeImport['convert']>(async () => {
      throw errorResponse({
        code: Code.UNAUTHENTICATED,
        message: REFUSED,
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
            reason: AI_KEY_REFUSED,
            domain: AI_KEY_ERROR_DOMAIN,
            metadata: {},
          },
        ],
      });
    });

  it("offers the edition's setup, whose new key goes back to the same pick to convert again", async () => {
    const convert = refusing();
    await render('/dashboards', {
      convert,
      slots: { assistantSetup: KEY_SETUP },
    });
    await openAndPick();
    await typePrompt('Weekly only');
    await click(button('Convert'));
    expect(modal()!.textContent).toContain('The conversion failed');
    expect(modal()!.textContent).toContain(REFUSED);

    // Back returns to the failure, and the setup's Save to the pick
    await click(button('Set another key'));
    expect(modal()!.textContent).toContain('The AI vendor refused the key');
    await click(button('Back'));
    expect(modal()!.textContent).toContain('The conversion failed');
    await click(button('Set another key'));
    await click(button('Save'));
    expect(modal()!.textContent).toContain(
      'The new key is saved. Convert again.'
    );
    expect(texts('code-import-code')).toEqual([`${NOTEBOOK} (1 kB)`]);
    expect(texts('code-import-data')).toEqual(['sales.csv (1 kB)']);
    expect(
      document.querySelector<HTMLTextAreaElement>(
        '.mantine-Modal-content textarea'
      )!.value
    ).toBe('Weekly only');
    await click(button('Convert'));
    expect(convert).toHaveBeenCalledTimes(2);
  });

  it('offers no setup in an edition that sets up nothing', async () => {
    await render('/dashboards', { convert: refusing() });
    await openAndPick();
    await click(button('Convert'));
    expect(modal()!.textContent).toContain(REFUSED);
    expect(button('Set another key')).toBeUndefined();
    expect(button('Try again')).toBeDefined();
  });
});

describe("a repo's conversion", () => {
  const SALES_REPO = 'https://github.com/ada/sales/tree/release/2/apps/sales';
  const COMMIT = 'b'.repeat(40);
  const SOURCE = {
    repo: 'github.com/ada/sales',
    ref: 'release/2',
    commit: COMMIT,
    folder: 'apps/sales',
  };

  it("isn't offered on a backend that reads no repos", async () => {
    await render('/dashboards');
    await click(button('Convert a notebook or code'));
    expect(repoInput()).toBeNull();
    expect(modal()!.textContent).not.toContain('GitHub');
  });

  it("converts a repo's folder by its URL, with the data files and the prompt, and its review names the repo and the commit", async () => {
    const convert = converting();
    let finish!: () => void;
    const convertRepo = vi.fn<NonNullable<CodeImport['convertRepo']>>(
      async (_request, onOperation) => {
        onOperation({
          agent: 'project',
          operation: 'analyze_project',
          target: 'sales.zip',
        });
        await new Promise<void>((resolve) => (finish = resolve));
        return { ...RESULT, source: SOURCE };
      }
    );
    const { bundles } = await render('/dashboards', {
      convert,
      codeImport: { convertRepo },
    });
    await click(button('Convert a notebook or code'));
    expect(modal()!.textContent).toContain(
      'or a project in a public GitHub repo into a dagboard'
    );
    expect(button('Convert')!.disabled).toBe(true);
    await typeRepo(`  ${SALES_REPO}  `);
    await pick('data', [file('sales.csv', 'date,units\n')]);
    await typePrompt('Weekly totals');
    expect(problem()).toBeUndefined();
    await click(button('Convert'));

    // The request, with the URL and the prompt trimmed, and the files' bytes
    const [request, , signal] = convertRepo.mock.calls[0]!;
    expect(request.repo).toBe(SALES_REPO);
    expect(request.prompt).toBe('Weekly totals');
    expect(
      request.data.map(({ name, data }) => [
        name,
        new TextDecoder().decode(data),
      ])
    ).toEqual([['sales.csv', 'date,units\n']]);
    expect(Object.keys(request).sort()).toEqual(['data', 'prompt', 'repo']);
    expect(signal?.aborted).toBe(false);
    expect(convert).not.toHaveBeenCalled();
    expect(modal()!.textContent).toContain(
      'Converting github.com/ada/sales/tree/release/2/apps/sales…'
    );
    expect(texts('code-import-operation')).toEqual([
      'project read the overview of sales.zip',
    ]);

    await act(async () => finish());
    await settle();
    expect(bundles.preview).toHaveBeenCalledWith(BUNDLE);
    expect(texts('code-import-source')).toEqual([
      'Converted from the folder apps/sales of github.com/ada/sales at release/2, commit bbbbbbb. Open it on GitHub',
    ]);
    expect(
      document
        .querySelector('[data-testid="code-import-source"] a')
        ?.getAttribute('href')
    ).toBe(`https://github.com/ada/sales/tree/${COMMIT}/apps/sales`);
    expect(texts('code-import-summary')).toEqual([
      'The weekly units and revenue of one region.',
    ]);
  });

  it("refuses a URL that isn't a GitHub repo's, and a file and a URL replace each other", async () => {
    const convertRepo = vi.fn<NonNullable<CodeImport['convertRepo']>>();
    await render('/dashboards', { codeImport: { convertRepo } });
    await click(button('Convert a notebook or code'));

    await typeRepo('https://gitlab.com/ada/sales');
    expect(problem()).toBe(
      'Only repos on GitHub convert, not gitlab.com/ada/sales.'
    );
    expect(button('Convert')!.disabled).toBe(true);
    await typeRepo('https://github.com/ada/sales/blob/main/run.py');
    expect(problem()).toBe(
      "https://github.com/ada/sales/blob/main/run.py isn't a GitHub repo's URL, such as https://github.com/<owner>/<repo>, or a folder's, …/tree/<branch>/<folder>."
    );

    // Choosing a file clears the URL, and typing one clears the file
    await pick('code', [file(NOTEBOOK, '{"cells": []}')]);
    expect(repoInput()!.value).toBe('');
    expect(problem()).toBeUndefined();
    expect(texts('code-import-code')[0]).toContain(NOTEBOOK);
    await typeRepo('https://github.com/ada/sales');
    expect(texts('code-import-code')[0]).toMatch(/^No /);
    expect(button('Convert')!.disabled).toBe(false);
    expect(convertRepo).not.toHaveBeenCalled();
  });
});

describe('a backend without drafts', () => {
  const SAVED: CodeImportSaved = {
    dagboard: 'mq.dagboard.Dagboard/_root/_private/Weekly sales',
    functions: ['_private/weekly_sales'],
  };
  const MIB = 1024 * 1024;
  // Studio's over ai-assistant, with the org's engine, which saves in the private folder
  const SAVES = {
    limits: {
      extensions: ['.ipynb', '.py'],
      maxDataFiles: 10,
      maxFileBytes: 8 * MIB,
      maxRequestBytes: 12 * MIB,
    },
    discard: vi.fn<NonNullable<CodeImport['discard']>>(async () => {}),
  };
  const WITH_ORGS: Scope = {
    ...NO_ORGS,
    listing: '*',
    assistant: 'acme',
    appearance: 'local',
  };

  /** Renders the list over a backend without bundles or the user's key that saves conversions. */
  const renderSaving = (convert = converting(OPERATIONS, SAVED_RESULT)) =>
    render('/dashboards', {
      convert,
      codeImport: SAVES,
      bundles: null,
      assistantKey: null,
      scope: WITH_ORGS,
    });

  const SAVED_RESULT: CodeImportResult = {
    answer: RESULT.answer,
    report: RESULT.report!,
    saved: SAVED,
  };

  beforeEach(() => {
    SAVES.discard.mockReset();
    SAVES.discard.mockResolvedValue(undefined);
  });

  it("opens, says the org's provider gets the code, and refuses what the backend's limits would", async () => {
    await renderSaving();
    await vi.waitFor(() =>
      expect(menuItems()).toContain('Convert a notebook or code')
    );
    await click(button('Convert a notebook or code'));
    expect(modal()!.textContent).toContain(
      'The assistant turns a Jupyter notebook or a Python module into a dagboard'
    );
    expect(modal()!.textContent).toContain(
      "It's saved in your private folder to review, then keep or discard."
    );
    expect(texts('code-import-vendor')).toEqual([
      "Your organization's AI provider gets your code, the data files the assistant reads, your prompt and the Logic Bricks' results.",
    ]);
    // Its limits take no workbook
    expect(texts('code-import-code')).toEqual(['No notebook or module yet']);
    expect(button('Choose a notebook or a module')).toBeDefined();
    const input = document.querySelector<HTMLInputElement>(
      '.mantine-Modal-content input[type="file"]:not([multiple])'
    )!;
    expect(input.accept).toBe('.ipynb,.py');
    await pick('code', [file('sales.xlsx')]);
    expect(problem()).toBe(
      "sales.xlsx can't be converted. Choose a notebook (.ipynb) or a Python module (.py)."
    );

    await pick('code', [file('report.py', 'print(1)\n', 9 * MIB)]);
    expect(problem()).toBe(
      'report.py is 9.0 MB, over the 8 MB limit for a file.'
    );

    await pick('code', [file('report.py', 'print(1)\n', 7 * MIB)]);
    await pick('data', [file('sales.csv', '', 6 * MIB)]);
    expect(problem()).toBe(
      'The files are 13.0 MB in all, over the 12 MB limit. Remove some.'
    );
    expect(button('Convert')!.disabled).toBe(true);
    await click(
      document.querySelector<HTMLElement>('[aria-label="Remove sales.csv"]')
    );
    expect(problem()).toBeUndefined();
    expect(button('Convert')!.disabled).toBe(false);
  });

  it("converts in the assistant's org, shows the report and what it saved, and Keep opens the dagboard", async () => {
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const { convert } = await renderSaving();
    await openAndPick();
    await click(button('Convert'));

    expect(convert!.mock.calls[0]![0].org).toBe('acme');
    expect(texts('code-import-summary')).toEqual([
      'The weekly units and revenue of one region.',
    ]);
    expect(texts('code-import-step')).toHaveLength(2);
    expect(texts('code-import-check')).toHaveLength(3);
    expect(modal()!.textContent).toContain('Packages no runtime has');
    expect(texts('code-import-packages')[0]).toContain(
      'The code imports seaborn, which no runtime environment has'
    );
    expect(texts('code-import-saved')).toEqual([
      "It's saved in your private folder as Weekly sales, with 1 Logic Brick: weekly_sales. Keep opens it, and Discard deletes it and its Logic Bricks.",
    ]);
    // It's saved already, so the lists read it
    expect(invalidate).toHaveBeenCalled();
    expect(button('Import')).toBeUndefined();

    await click(button('Keep'));
    expect(SAVES.discard).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe(
      '/dashboards/mine/Weekly sales'
    );
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
  });

  it('Discard deletes what it saved, and goes back to the files', async () => {
    await renderSaving();
    await openAndPick();
    await click(button('Convert'));

    await click(button('Discard'));
    expect(SAVES.discard).toHaveBeenCalledWith(SAVED);
    expect(modal()!.textContent).toContain(
      'The converted Weekly sales and its Logic Bricks were deleted.'
    );
    expect(texts('code-import-code')).toEqual([`${NOTEBOOK} (1 kB)`]);
    expect(router.state.location.pathname).toBe('/dashboards');
  });

  it('says why when Discard fails, and keeps the review', async () => {
    SAVES.discard.mockRejectedValue({
      code: Code.PERMISSION_DENIED,
      message: 'You can no longer write in your private folder',
      details: [],
    });
    await renderSaving();
    await openAndPick();
    await click(button('Convert'));

    await click(button('Discard'));
    expect(modal()!.textContent).toContain('Discarding failed');
    expect(modal()!.textContent).toContain(
      'You can no longer write in your private folder'
    );
    expect(texts('code-import-saved')).toHaveLength(1);
    expect(button('Keep')!.disabled).toBe(false);
  });

  it('gives Discard back the focus that the browser took from it where discarding fails', async () => {
    let fail = () => {};
    SAVES.discard.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          fail = () => reject(new Error('Your private folder is read-only'));
        })
    );
    await renderSaving();
    await openAndPick();
    await click(button('Convert'));
    const blurred = blurWhenDisabled();
    const discard = button('Discard')!;
    focusFromKeyboard(discard);
    await click(discard);
    expect(blurred()).toBe(1);
    // Meanwhile the focus waits on the dialog, inside its focus trap
    expect(document.activeElement).toBe(discard.closest('[role="dialog"]'));

    await act(async () => fail());
    await settle();
    expect(modal()!.textContent).toContain('Discarding failed');
    expect(document.activeElement).toBe(discard);
  });

  it('closing at the review keeps what it saved', async () => {
    await renderSaving();
    await openAndPick();
    await click(button('Convert'));

    await click(document.querySelector<HTMLElement>('.mantine-Modal-close'));
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
    expect(SAVES.discard).not.toHaveBeenCalled();
  });

  it("shows the model's answer when it saved no dagboard", async () => {
    await renderSaving(
      converting(OPERATIONS.slice(0, 1), {
        answer: "The notebook reads a database the assistant can't reach.",
      })
    );
    await openAndPick();
    await click(button('Convert'));
    expect(modal()!.textContent).toContain('The assistant made no dagboard');
    expect(texts('code-import-saved')).toEqual([]);
  });
});
