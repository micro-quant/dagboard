// @vitest-environment jsdom
// The sources side by side: Settings' Sources, for a backend with
// them, which lists the browser workspace and the sources added, with a clone's branch and files to commit, and a git
// source's commit, and no built-in source, turns one read-only, allows a folder again and
// removes one, once Remove names the dagboards it would break, and the versions they keep or lose;
// Add a source, whose
// folder tab picks a folder, then adds it with its title, name and access, or read-only once the
// backend says the app may not write there, whose cloud tab adds a folder in a drive, from the
// app's folder there or the drive's picker, and whose git tab adds a repo at a ref, read-only;
// Check for updates, which reviews what a git source's newer commit changes before the app reads
// it; the fixes for a save refused because a dagboard uses another source's bricks; a read-only
// source's dagboard's Save a copy to…; Use, from that banner or a source's Dagboards in Settings;
// and a pinned brick's banner. jsdom provides the browser globals that React,
// Mantine and the router read.
import { act, forwardRef, type ReactNode } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { Code, errorResponse, type WorkspaceSources } from '@microquant/api-core';
import {
  addLanguage,
  chooseLocale,
  ENGLISH,
  PSEUDO_LOCALE,
} from '@microquant/model/core/i18n/locale';
import { pseudoLocalize } from '@microquant/model/core/i18n/pseudo';
import {
  BROWSER_BUCKET,
  CROSS_SOURCE,
  NOT_A_WORKSPACE,
  READ_ONLY_SOURCE,
  SOURCES_ERROR_DOMAIN,
  type BuiltInSource,
  type EnvironmentStatus,
  type ListSourcesResponse,
  type Source,
  type SourcePreview,
  type SourceUpdateReview,
  type SourceUsage,
} from '@microquant/contracts/sources';
import {
  BROWSER_STORAGE_ERROR_DOMAIN,
  STORAGE_FULL,
  type StorageFolderHandle,
} from '@microquant/contracts/storage';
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
import { renderToStaticMarkup } from 'react-dom/server';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';

import type { DefaultAppearance } from '../appearance/Appearance.types.ts';
import { AppearanceProvider } from '../appearance/AppearanceProvider.tsx';
import { BackendProvider } from '../backend/BackendProvider.tsx';
import { fakeBackend, type FakePorts } from '../backend/fake-backend.ts';
import useOverlayStore from '../hooks/useOverlayStore.ts';
import { ShellSlotsProvider } from '../layouts/main-layout/ShellSlots.tsx';
import { CombinedOverlays } from '../overlays/CombinedOverlays.tsx';
import type { Scope } from '../tenant/scope.ts';
import { TenantProvider } from '../tenant/TenantProvider.tsx';
import { queryClient } from '../utils/queryClient.tsx';
import {
  CrossSourceFix,
  crossSourceOf,
  moveTarget,
} from './CrossSourceFix.tsx';
import { PinnedBrickBanner } from './PinnedBrickBanner.tsx';
import { ReadOnlySourceBanner } from './ReadOnlySourceBanner.tsx';
import { fileKind, OtherFiles } from './SourceUpdateDialog.tsx';
import {
  appLibraries,
  cloneText,
  groupBySource,
  sourceOfBucket,
  versionText,
  whereText,
} from './workspace-sources.ts';

vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon({ icon }: { icon: string }, _ref) {
    return <svg data-iconify={icon} />;
  }),
}));
vi.mock('./../overlays/spotlight/AppSpotlight.tsx', () => ({
  AppSpotlight: () => null,
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const WORKSPACE: Source = {
  namespace: 'workspace',
  kind: 'browser',
  title: 'Workspace',
  access: 'read-write',
  library: 'workspace',
  published: false,
  status: { writable: true },
};
const HANDLE: StorageFolderHandle = { kind: 'directory', name: 'Rates' };
const RATES: Source = {
  namespace: 'rates',
  kind: 'folder',
  title: 'Rates',
  access: 'read-write',
  library: 'rates',
  published: false,
  location: 'Rates',
  added: '2026-10-21T16:00:00.000Z',
  handle: HANDLE,
  status: {
    writable: true,
    lastRead: '2026-10-21T16:01:00.000Z',
    branch: 'main',
    uncommitted: ['rates/fx.py', 'dagboards/FX.dgb'],
  },
};
const FIRST = 'a'.repeat(40);
const SECOND = 'b'.repeat(40);
const REPO: Source = {
  namespace: 'github.com/acme/rates',
  kind: 'git',
  title: 'acme/rates',
  access: 'read-only',
  library: 'rates',
  published: true,
  location: 'https://github.com/acme/rates at main',
  added: '2026-10-21T16:00:00.000Z',
  untrusted: true,
  status: { writable: false, lastRead: '2026-10-21T16:01:00.000Z', version: FIRST },
};
/** What REPO's main has since FIRST. */
const REVIEW: SourceUpdateReview = {
  namespace: REPO.namespace,
  from: FIRST,
  to: SECOND,
  commits: ['Invert rates\n\nAnd read them from a file', 'Faster FX'],
  files: [
    { path: 'dagboards/FX.dgb', change: 'changed', diff: '-old FX\n+new FX\n', text: 'new FX\n' },
    { path: 'data/fx.csv', change: 'changed' },
    { path: 'pyproject.toml', change: 'changed', diff: '-1\n+2\n', text: '2\n' },
    {
      path: 'rates/fx/convert.py',
      change: 'changed',
      diff: '-    return x\n+    return x * rate()\n',
      text: 'def handle(x):\n    return x * rate()\n',
    },
    { path: 'rates/fx/invert.py', change: 'added', diff: '+    return 1 / x\n', text: 'def handle(x):\n    return 1 / x\n' },
  ],
  skipped: ['data/big.csv'],
};

describe("a bucket's source", () => {
  const FX: Source = {
    ...RATES,
    namespace: 'github.com/acme/fx',
    kind: 'git',
    title: 'acme/fx',
    published: true,
  };
  const SOURCES = [WORKSPACE, RATES, FX];

  it("is the workspace for the private bucket, and any other's by its namespace", () => {
    expect(sourceOfBucket(BROWSER_BUCKET, SOURCES)).toBe(WORKSPACE);
    expect(sourceOfBucket('rates', SOURCES)).toBe(RATES);
    expect(sourceOfBucket('github.com/acme/fx', SOURCES)).toBe(FX);
    expect(sourceOfBucket('other', SOURCES)).toBeUndefined();
    expect(sourceOfBucket(BROWSER_BUCKET, undefined)).toBeUndefined();
  });

  it("is a default source's for each of its libraries, whose bricks are `<library>/<module.path>`, and gives the app's libraries", () => {
    const samples: Source = {
      ...RATES, namespace: 'examples', kind: 'git', default: true, title: 'Samples', access: 'read-only', library: 'examples', libraries: ['examples', 'rexamples'],
    };
    expect(sourceOfBucket('examples', [...SOURCES, samples])).toBe(samples);
    expect(sourceOfBucket('rexamples', [...SOURCES, samples])).toBe(samples);
    // Only a default source's libraries
    expect(sourceOfBucket('rexamples', [{ ...RATES, libraries: ['rexamples'] }])).toBeUndefined();
    expect(appLibraries({ sources: [WORKSPACE, RATES, samples], kinds: [], builtIn: [{ library: 'legacy' }] })).toEqual(['legacy', 'examples', 'rexamples']);
    expect(appLibraries({ sources: [WORKSPACE], kinds: [] })).toEqual([]);
  });

  it("groups dagboards in the sources' order, under their titles, then the buckets no source has", () => {
    const dagboards = [
      { bucket: 'github.com/acme/fx', id: 'FX' },
      { bucket: 'other', id: 'Old' },
      { bucket: BROWSER_BUCKET, id: 'Prices' },
      { bucket: 'rates', id: 'FX' },
      { bucket: BROWSER_BUCKET, id: 'PnL' },
    ];
    expect(
      groupBySource(dagboards, ({ bucket }) => bucket, SOURCES).map(
        ({ title, items }) => [title, items.map(({ id }) => id)]
      )
    ).toEqual([
      ['Workspace', ['Prices', 'PnL']],
      ['Rates', ['FX']],
      ['acme/fx', ['FX']],
      ['other', ['Old']],
    ]);
  });
});

describe("a source's lines", () => {
  it('say where it is and its access, and a clone its branch and files to commit', () => {
    expect(whereText(WORKSPACE)).toBe('This browser · read-write');
    expect(whereText({ ...RATES, title: 'FX', access: 'read-only' })).toBe(
      'Folder · Rates · read-only'
    );
    expect(cloneText(RATES)).toBe(
      'On branch main: 2 files to commit with your git.'
    );
    expect(
      cloneText({ ...RATES, status: { writable: true, uncommitted: [] } })
    ).toBe('A git clone, with HEAD detached: every file is committed.');
    expect(cloneText(WORKSPACE)).toBeUndefined();
  });

  it("say a git source's commit, and no version that isn't one", () => {
    expect(whereText(REPO)).toBe(
      'Git repo · https://github.com/acme/rates at main · read-only'
    );
    expect(versionText(FIRST)).toBe('commit aaaaaaa');
    expect(versionText('sha256-abc')).toBeUndefined();
  });
});

describe("an update's files", () => {
  it('are Logic Bricks, dagboards and widgets, and the files that say what the source holds are none', () => {
    expect(fileKind('rates/fx/convert.py')).toEqual({ kind: 'brick', id: 'rates/fx/convert.py' });
    // A workspace in format 4 keeps its package in logicbricks/python/
    expect(fileKind('logicbricks/python/rates/fx/convert.py')).toEqual({ kind: 'brick', id: 'logicbricks/python/rates/fx/convert.py' });
    expect(fileKind('dagboards/FX rates.dgb')).toEqual({ kind: 'dagboard', id: 'FX rates' });
    expect(fileKind('widgets/gauge/gauge.js')).toEqual({ kind: 'widget', id: 'gauge' });
    for (const path of ['data/fx.py', 'pyproject.toml', 'settings.json', 'pyenv.json', '.dagboard/lock.json', 'dagboards/FX.results.json']) {
      expect(fileKind(path)).toBeUndefined();
    }
  });

  it('that say what the source holds are named, with "says" for one', () => {
    const others = (paths: string[]) => {
      const page = document.createElement('div');
      page.innerHTML = renderToStaticMarkup(
        <MantineProvider>
          <OtherFiles
            review={{
              files: paths.map((path) => ({ path, change: 'changed' as const })),
              skipped: [],
            }}
          />
        </MantineProvider>
      );
      return page.querySelector('[data-testid="update-other-files"]')
        ?.textContent;
    };
    expect(others(['pyproject.toml'])).toBe(
      'It also changes pyproject.toml, which says what the source holds.'
    );
    expect(others(['pyproject.toml', '.dagboard/bricks/prices.json'])).toBe(
      'It also changes pyproject.toml, .dagboard/bricks/prices.json, which say what the source holds.'
    );
  });
});

// ** The app ** //

const SCOPE: Scope = {
  org: 'local',
  rootOrg: 'local',
  privateBucket: 'mine',
  links: {
    home: () => '/',
    dashboards: () => '/dashboards',
    dashboard: (_org, bucket, id) => `/dashboards/${bucket}/${id}`,
    storedDashboard: (_org, bucket, id) => `/dashboards/${bucket}/${id}`,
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

type FakeSources = {
  [M in Exclude<keyof WorkspaceSources, 'gitServers'>]-?: Mock<
    NonNullable<WorkspaceSources[M]>
  >;
} & Pick<WorkspaceSources, 'gitServers'>;

/**
 * Sources whose list is `listed`, as the calls leave it, with `builtIn`, if any, and a picker that
 * gives the Rates folder. Nothing uses a source.
 */
function fakeSources(
  listed: Source[] = [WORKSPACE],
  kinds: ListSourcesResponse['kinds'] = ['folder'],
  builtIn?: BuiltInSource[],
  defaults: Source[] = []
): FakeSources {
  let sources = listed;
  // The default sources the workspace lacks, which addDefaults adds back
  const missing = () => defaults.filter((d) => !sources.some((s) => s.namespace === d.namespace));
  const response = (): ListSourcesResponse => ({
    sources, kinds, ...(builtIn && { builtIn }),
    ...(missing().length > 0 && { missingDefaults: missing().map(({ namespace, title, libraries = [] }) => ({ name: namespace, title, repo: 'github.com/micro-quant/samples', ref: 'v1.4.11', libraries })) }),
  });
  return {
    list: vi.fn(async () => response()),
    addDefaults: vi.fn(async () => {
      sources = [...sources, ...missing()];
      return response();
    }),
    add: vi.fn(async (request) => {
      const added: Source = {
        ...RATES,
        title: request.title ?? 'Rates',
        namespace: request.name ?? 'rates',
        access: request.access ?? 'read-write',
      };
      sources = [...sources, added];
      return added;
    }),
    preview: vi.fn(
      async (request): Promise<SourcePreview> => ({
        title: request.title ?? 'Rates',
        library: 'rates',
        access: request.access ?? 'read-write',
        workspace: 'py-2026.10',
        differences: [],
        blocked: false,
      })
    ),
    update: vi.fn(async ({ namespace, access }) => {
      sources = sources.map((s) =>
        s.namespace === namespace && access ? { ...s, access } : s
      );
      return sources.find((s) => s.namespace === namespace)!;
    }),
    remove: vi.fn(async (namespace) => {
      sources = sources.filter((s) => s.namespace !== namespace);
    }),
    usage: vi.fn(async (namespace): Promise<SourceUsage> => ({
      namespace,
      using: [],
      own: [],
    })),
    copyDagboard: vi.fn(),
    commitGitBrick: vi.fn(),
    publishGitBranch: vi.fn(),
    pinnedCommit: vi.fn(),
    pickFolder: vi.fn(async () => HANDLE),
    allowFolder: vi.fn(async () => true),
    reviewUpdate: vi.fn(async () => REVIEW),
    libraryNote: vi.fn(async () => null),
    neededLibraries: vi.fn(async () => ({ libraries: [] })),
    applyUpdate: vi.fn(async ({ namespace, version }) => {
      sources = sources.map((s) =>
        s.namespace === namespace
          ? { ...s, status: { ...s.status, version } }
          : s
      );
      return sources.find((s) => s.namespace === namespace)!;
    }),
    gitVersions: vi.fn(async (repo) => ({
      repo,
      tags: [],
      head: { branch: 'main', commit: 'a'.repeat(40) },
    })),
    reviewGitVersion: vi.fn(async () => {
      throw new Error('no review');
    }),
    trustGitVersion: vi.fn(async () => {}),
    checkLibraryUpdate: vi.fn(async ({ repo, to }) => ({
      repo,
      to,
      dagboards: [],
    })),
    applyLibraryUpdate: vi.fn(async ({ repo, to, dagboards }) => ({
      repo,
      to,
      updated: dagboards,
    })),
    lockHistory: vi.fn(async () => ({ versions: [] })),
    rollBackLock: vi.fn(async ({ version }) => ({ version, libraries: [] })),
    environment: vi.fn(async () => ({
      pinned: 'py-2026.10',
      running: 'py-2026.10',
      current: 'py-2026.10',
      needs: [],
    })),
    checkEnvironment: vi.fn(async (release) => ({ release, dagboards: [] })),
    applyEnvironment: vi.fn(async (release) => ({
      pinned: release,
      running: release,
      current: release,
      needs: [],
    })),
  };
}

let container: HTMLDivElement;
let root: Root;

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
  queryClient.clear();
  useOverlayStore.setState({ activeOverlay: null });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

/** Renders the home, or `page` in its place, and the overlays, over a backend with these sources, if any, and these other ports. */
async function render(
  workspaceSources?: Partial<WorkspaceSources>,
  page?: ReactNode,
  ports: FakePorts = {}
) {
  const backend = fakeBackend({
    dagboardRepository: { listSummaries: async () => [] },
    ...ports,
    ...(workspaceSources && { workspaceSources }),
    settingsRepository: {
      getUserSettings: async () => ({}),
      saveUserSettings: async () => {},
      getAppearance: async () => {
        throw new Response('{"code":5}', { status: 404 });
      },
    },
  });
  const rootRoute = createRootRoute({
    component: () => (
      <>
        <Outlet />
        <CombinedOverlays />
      </>
    ),
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({
        path: '/',
        getParentRoute: () => rootRoute,
        component: () => page ?? <p>home</p>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <TenantProvider scope={SCOPE}>
              <BackendProvider backend={backend}>
                <ShellSlotsProvider slots={{}}>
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

async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
}

async function click(element: Element | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => (element as HTMLElement).click());
  await settle();
}

const byTestId = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.querySelector<T>(`[data-testid="${id}"]`);

const button = (text: string) =>
  [...document.querySelectorAll<HTMLElement>('button, [role="tab"]')].find(
    (b) => b.textContent?.trim() === text
  );

const rows = () => [
  ...document.querySelectorAll<HTMLElement>('[data-testid="workspace-source"]'),
];

const row = (namespace: string) =>
  document.querySelector<HTMLElement>(
    `[data-testid="workspace-source"][data-source="${namespace}"]`
  )!;

/** Types into an input, as React reads it. */
async function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value'
  )!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/**
 * Tries each way out of the dialog at `inside` while its change is written:
 * Cancel, where it has one, the close button and Escape, which all leave it open.
 */
async function tryToLeave(inside: HTMLElement) {
  // A dialog's test id may be on its root, around its content, or inside it
  const dialog =
    inside.closest<HTMLElement>('.mantine-Modal-content') ??
    inside.querySelector<HTMLElement>('.mantine-Modal-content')!;
  const cancel = [...dialog.querySelectorAll('button')].find(
    (b) => b.textContent === 'Cancel'
  );
  if (cancel) {
    expect(cancel.disabled).toBe(true);
    await click(cancel);
  }
  const close = dialog.querySelector<HTMLButtonElement>('.mantine-Modal-close')!;
  expect(close.disabled).toBe(true);
  await click(close);
  await act(async () =>
    dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    )
  );
  await settle();
  expect(inside.isConnected).toBe(true);
}

async function openSources() {
  await act(async () =>
    useOverlayStore.setState({
      activeOverlay: { type: 'settings', section: 'sources' },
    })
  );
  // The dialog's chunk loads first
  for (let i = 0; i < 50 && !document.querySelector('[data-section]'); i++) {
    await settle();
  }
  await settle();
}

/** Opens Add a source from Settings' Trusted sources, which takes the dialog's place. */
async function addSource() {
  await openSources();
  await click(byTestId('add-workspace-source'));
  for (let i = 0; i < 20 && document.querySelector('[data-section]'); i++) {
    await settle();
  }
}

/** Picks where the source is in Add a source's dropdown, as the user does. */
async function pickPlace(label: string) {
  await click(byTestId('source-place'));
  await click(
    [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (option) => option.textContent === label
    )
  );
}

/** The places Add a source's dropdown offers, by their labels. */
async function places(): Promise<string[]> {
  await click(byTestId('source-place'));
  const labels = [
    ...document.querySelectorAll<HTMLElement>('[role="option"]'),
  ].map((option) => option.textContent ?? '');
  await click(byTestId('source-place'));
  return labels;
}

/** Opens a source's row, whose line a click shows the rest of. */
async function openRow(namespace: string) {
  const toggle = row(namespace).querySelector('[data-testid="source-toggle"]');
  expect(toggle?.getAttribute('aria-expanded')).toBe('false');
  await click(toggle);
}

/** Opens Settings at Environments. */
async function openEnvironments() {
  await act(async () =>
    useOverlayStore.setState({
      activeOverlay: { type: 'settings', section: 'environments' },
    })
  );
  for (let i = 0; i < 50 && !document.querySelector('[data-section]'); i++) {
    await settle();
  }
  await settle();
}

/** A source's access, as its icon says it. */
const access = (namespace: string) =>
  row(namespace)
    .querySelector('[data-testid="source-access"]')
    ?.getAttribute('aria-label');

/** What a source's access icon says as the pointer rests on it. */
async function accessLabel(namespace: string): Promise<string | undefined> {
  const icon = row(namespace).querySelector('[data-testid="source-access"]')!;
  await act(async () => {
    icon.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    icon.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
  });
  await settle();
  return document.querySelector('[role="tooltip"]')?.textContent ?? undefined;
}

const readOnlyRefusal = () =>
  new Response(
    JSON.stringify({
      code: Code.FAILED_PRECONDITION,
      message:
        'The app may not write to Rates, so it can be added read-only only',
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
          reason: READ_ONLY_SOURCE,
          domain: SOURCES_ERROR_DOMAIN,
          metadata: { source: 'rates' },
        },
      ],
    }),
    { status: 400 }
  );

describe("Settings' Trusted sources", () => {
  it("isn't there without sources side by side, as the multi-user edition has none", async () => {
    await render();
    await openSources();
    expect(
      document.querySelector('[aria-label="Trusted sources"]')
    ).toBeNull();
    expect(byTestId('add-workspace-source')).toBeNull();
  });

  it('lists the workspace, then the sources added, one line each, whose click shows where each is, and a clone its branch and files to commit', async () => {
    await render(fakeSources([WORKSPACE, RATES]));
    await openSources();

    expect(rows().map((r) => r.dataset.source)).toEqual(['workspace', 'rates']);
    expect(
      rows().map(
        (r) => r.querySelector('[data-testid="source-line"]')?.textContent
      )
    ).toEqual(['Workspace · This browser', 'Rates · Folder']);
    // The rest shows once the line is clicked
    const details = row('rates').querySelector<HTMLElement>(
      '[data-testid="source-details"]'
    )!;
    expect(details.style.display).toBe('none');
    await openRow('rates');
    expect(details.style.display).toBe('');
    expect(
      row('rates')
        .querySelector('[data-testid="source-toggle"]')
        ?.getAttribute('aria-expanded')
    ).toBe('true');
    expect(row('workspace').textContent).toContain('This browser · read-write');
    expect(
      row('workspace').querySelector('[data-testid="source-remove"]')
    ).toBeNull();
    expect(row('rates').textContent).toContain('Folder · read-write');
    expect(
      row('rates').querySelector('[data-testid="source-clone"]')?.textContent
    ).toBe('On branch main: 2 files to commit with your git.');
  });

  it("has Add source above the list, which scrolls in a box of its own height, so many sources don't stretch the dialog, and no intro", async () => {
    const many: Source[] = Array.from({ length: 20 }, (_, i) => ({
      ...RATES,
      namespace: `rates${i}`,
      title: `Rates ${i}`,
    }));
    await render(fakeSources([WORKSPACE, ...many]));
    await openSources();

    expect(rows()).toHaveLength(21);
    const list = byTestId('workspace-sources-list')!;
    expect(list.contains(byTestId('add-workspace-source'))).toBe(false);
    expect(list.contains(rows()[20]!)).toBe(true);
    // Mantine's ScrollArea.Autosize caps its height, past which it scrolls
    expect(list.style.maxHeight).toBe('calc(20rem * var(--mantine-scale))');
    expect(
      byTestId('add-workspace-source')!.compareDocumentPosition(list) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    const section = document.querySelector('[data-testid="settings-section"]')!;
    expect(section.textContent).not.toContain(
      'Other places whose Logic Bricks and dagboards the workspace uses.'
    );
    expect(section.textContent).not.toContain(
      'Added from a repo, a folder or a cloud drive.'
    );
    // A ruled group, as the other sections have, not a card
    expect(section.querySelector('[data-settings-card]')).toBeNull();
    // Python's environment is Environments'
    expect(byTestId('workspace-environment')).toBeNull();
  });

  it('names the browser workspace in the language chosen, which the monoserver names in English', async () => {
    addLanguage(PSEUDO_LOCALE, async () => ({ pseudo: pseudoLocalize }));
    await chooseLocale({ ...ENGLISH, language: PSEUDO_LOCALE });
    try {
      await render(fakeSources([WORKSPACE, RATES]));
      await openSources();
      const title = row('workspace').querySelector('[data-testid="source-name"]')!.textContent!;
      expect(title).toContain(pseudoLocalize('Workspace'));
      expect(title).not.toMatch(/[A-Za-z]/);
      expect(row('rates').textContent).toContain('Rates');
    } finally {
      await chooseLocale(ENGLISH);
    }
  });

  it("shows each source's access as an icon, which the user doesn't change, and removes one, leaving its files as they are", async () => {
    const sources = fakeSources([WORKSPACE, RATES, REPO]);
    await render(sources);
    await openSources();

    expect(access('workspace')).toBe('Read-write');
    expect(access('rates')).toBe('Read-write');
    expect(access(REPO.namespace)).toBe('Read-only');
    expect(byTestId('source-read-write')).toBeNull();
    expect(document.querySelector('[role="switch"]')).toBeNull();

    // Nothing uses it, so it's a plain confirmation
    await openRow('rates');
    await click(row('rates').querySelector('[data-testid="source-remove"]'));
    const dialog = byTestId('remove-source-dialog')!;
    expect(sources.usage).toHaveBeenCalledWith('rates');
    expect(dialog.textContent).toContain('Remove Rates?');
    expect(dialog.textContent).toContain(
      'The app forgets it, and leaves its files as they are.'
    );
    expect(byTestId('remove-source-using')).toBeNull();
    expect(byTestId('remove-source-own')).toBeNull();
    await click(byTestId('remove-source-confirm'));
    expect(sources.remove).toHaveBeenCalledWith('rates', {});
    await openSources();
    expect(rows().map((r) => r.dataset.source)).toEqual([
      'workspace',
      REPO.namespace,
    ]);
  });

  it('keeps the Remove dialog open until the removal ends, which Cancel and Escape wait for', async () => {
    const sources = fakeSources([WORKSPACE, RATES]);
    let finish = () => {};
    sources.remove.mockImplementationOnce(
      () => new Promise<void>((resolve) => (finish = resolve))
    );
    await render(sources);
    await openSources();
    await openRow('rates');
    await click(row('rates').querySelector('[data-testid="source-remove"]'));
    await click(byTestId('remove-source-confirm'));

    await tryToLeave(byTestId('remove-source-dialog')!);

    await act(async () => finish());
    await settle();
    expect(byTestId('remove-source-dialog')).toBeNull();
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'settings',
      section: 'sources',
    });
  });

  it('asks the browser to let the app write to a folder again, as after a reload', async () => {
    const prompting: Source = { ...RATES, status: { writable: false } };
    const sources = fakeSources([WORKSPACE, prompting]);
    await render(sources);
    await openSources();

    // Its line warns, and its click says why and offers Allow writing
    expect(
      row('rates')
        .querySelector('[data-testid="source-attention"]')
        ?.getAttribute('aria-label')
    ).toBe('The browser asks for access again before it can be written to.');
    await openRow('rates');
    expect(row('rates').textContent).toContain(
      'The browser asks for access again before it can be written to.'
    );
    // Still read-write, once the user allows it again
    expect(access('rates')).toBe('Read-write');
    expect(await accessLabel('rates')).toBe(
      'Read-write, once you allow writing again.'
    );
    sources.list.mockResolvedValue({
      sources: [WORKSPACE, RATES],
      kinds: ['folder'],
    });
    const allow = row('rates').querySelector<HTMLElement>(
      '[data-testid="source-allow"]'
    )!;
    allow.focus();
    await click(allow);
    expect(sources.allowFolder).toHaveBeenCalledWith(prompting);
    expect(
      row('rates').querySelector('[data-testid="source-allow"]')
    ).toBeNull();
    // The button the focus was on went, so the focus moves to the row's line, not the page
    expect(document.activeElement).toBe(
      row('rates').querySelector('[data-testid="source-toggle"]')
    );
  });

  it('says it as it happens when the browser refuses to let the app write to a folder again', async () => {
    const prompting: Source = { ...RATES, status: { writable: false } };
    const sources = fakeSources([WORKSPACE, prompting]);
    sources.allowFolder.mockResolvedValue(false);
    await render(sources);
    await openSources();
    await openRow('rates');

    const allow = row('rates').querySelector<HTMLElement>(
      '[data-testid="source-allow"]'
    )!;
    allow.focus();
    await click(allow);

    const failed = row('rates').querySelector(
      '[data-testid="source-failed-change"]'
    );
    expect(failed?.getAttribute('role')).toBe('alert');
    expect(failed?.textContent).toBe(
      'The browser blocked writing there. Allow it to save changes.'
    );
    // Allow writing stays, with the focus, to try again
    expect(document.activeElement).toBe(allow);
  });

  it("offers the host's token field in the row of a git source whose saves wait for the token, and keeps the focus in the row", async () => {
    const asking: Source = {
      ...REPO,
      access: 'read-write',
      status: {
        ...REPO.status,
        error: "Your saves aren't pushed to main: give your github.com token to push them",
        askToken: { host: 'github.com', to: 'push' },
      },
    };
    const sources = fakeSources([WORKSPACE, asking]);
    const hostTokens = {
      status: vi.fn(async () => ({ set: false, remember: false })),
      set: vi
        .fn()
        .mockRejectedValueOnce(new Error('The window could not keep the token'))
        .mockResolvedValue({ set: true, remember: false }),
      clear: vi.fn(async () => {}),
    };
    await render(sources, undefined, { hostTokens });
    await openSources();
    await openRow(REPO.namespace);

    const repo = row(REPO.namespace);
    const field = repo.querySelector<HTMLInputElement>('[data-testid="host-token"]')!;
    expect(field.type).toBe('password');
    const use = repo.querySelector<HTMLButtonElement>('[data-testid="source-token-use"]')!;
    expect(use.disabled).toBe(true);
    await type(field, 'github-token');

    // A failure is said as it happens, and Use token keeps the focus, to try again
    use.focus();
    await click(use);
    expect(hostTokens.set).toHaveBeenCalledWith('github.com', { token: 'github-token' });
    const failed = repo.querySelector('[data-testid="source-failed-change"]');
    expect(failed?.getAttribute('role')).toBe('alert');
    expect(failed?.textContent).toBe('The window could not keep the token');
    expect(document.activeElement).toBe(use);

    // Once kept, the sources are listed again, and the source no longer waits
    sources.list.mockResolvedValue({
      sources: [WORKSPACE, { ...asking, status: REPO.status }],
      kinds: ['git'],
    });
    const listed = sources.list.mock.calls.length;
    await click(use);
    await settle();
    expect(hostTokens.set).toHaveBeenCalledTimes(2);
    expect(sources.list.mock.calls.length).toBeGreaterThan(listed);
    expect(repo.querySelector('[data-testid="source-token"]')).toBeNull();
    // The field the focus was in went, so the focus moves to the row's line, not the page
    expect(document.activeElement).toBe(
      repo.querySelector('[data-testid="source-toggle"]')
    );
  });

  it("says on the row's line that a git source waits for the host's token, though no save failed, and offers Add token", async () => {
    const asking: Source = {
      ...REPO,
      access: 'read-write',
      status: { ...REPO.status, writable: true, pushesTo: 'main', askToken: { host: 'github.com', to: 'push' } },
    };
    await render(fakeSources([WORKSPACE, asking]), undefined, {
      hostTokens: {
        status: async () => ({ set: false, remember: false }),
        set: async () => ({ set: true, remember: false }),
        clear: async () => {},
      },
    });
    await openSources();
    const repo = row(REPO.namespace);
    expect(repo.querySelector('[data-testid="source-attention"]')?.getAttribute('aria-label')).toBe(
      'Give your GitHub token to push the saves made here.'
    );
    await openRow(REPO.namespace);
    expect(repo.querySelector('[data-testid="source-token-use"]')?.textContent).toBe('Add token');
    expect(repo.querySelector('[data-testid="source-token-refused"]')).toBeNull();
  });

  it('says a token the host refused as an alert, with what to do, again for each new one refused, and keeps the focus on Replace token', async () => {
    const refused: Source = {
      ...REPO,
      access: 'read-write',
      status: { ...REPO.status, writable: true, pushesTo: 'main', askToken: { host: 'github.com', to: 'push', refused: true } },
    };
    const sources = fakeSources([WORKSPACE, refused]);
    const hostTokens = {
      status: vi.fn(async () => ({ set: true, remember: true })),
      set: vi.fn(async () => ({ set: true, remember: true })),
      clear: vi.fn(async () => {}),
    };
    await render(sources, undefined, { hostTokens });
    await openSources();
    const repo = row(REPO.namespace);
    const said = 'GitHub refused your token: it may be wrong or expired. Paste a new one, then choose Replace token.';
    expect(repo.querySelector('[data-testid="source-attention"]')?.getAttribute('aria-label')).toBe(said);
    await openRow(REPO.namespace);

    const alert = repo.querySelector('[data-testid="source-token-refused"]')!;
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toBe(said);
    const replace = repo.querySelector<HTMLButtonElement>('[data-testid="source-token-use"]')!;
    expect(replace.textContent).toBe('Replace token');

    // A new token the host refuses too: the refusal is said again, as a new alert, and Replace token keeps the focus
    await type(repo.querySelector<HTMLInputElement>('[data-testid="host-token"]')!, 'another-wrong-token');
    replace.focus();
    const listed = sources.list.mock.calls.length;
    await click(replace);
    await settle();
    expect(hostTokens.set).toHaveBeenCalledWith('github.com', { token: 'another-wrong-token' });
    expect(sources.list.mock.calls.length).toBeGreaterThan(listed);
    const again = repo.querySelector('[data-testid="source-token-refused"]');
    expect(again?.textContent).toBe(said);
    expect(again).not.toBe(alert);
    expect(document.activeElement).toBe(replace);

    // The host takes the next one: the field goes, and the focus moves to the row's line
    sources.list.mockResolvedValue({
      sources: [WORKSPACE, { ...refused, status: { ...REPO.status, writable: true, pushesTo: 'main' } }],
      kinds: ['git'],
    });
    await click(replace);
    await settle();
    expect(repo.querySelector('[data-testid="source-token"]')).toBeNull();
    expect(document.activeElement).toBe(repo.querySelector('[data-testid="source-toggle"]'));
  });

  it("offers Replace token and Remove token for a token the host showed no such repo, saying it may not see the repo yet, and never shows the token", async () => {
    const unseen: Source = {
      ...REPO,
      default: true,
      status: {
        writable: false,
        error: 'github.com/acme/rates has no branch, tag or commit "v1.4.12", or isn\'t a repo your token can see',
        askToken: { host: 'github.com', to: 'read', unseen: true },
      },
    };
    const sources = fakeSources([WORKSPACE, unseen]);
    const hostTokens = {
      status: vi.fn(async () => ({ set: true, remember: true })),
      set: vi.fn(async () => ({ set: true, remember: true })),
      clear: vi.fn(async () => {}),
    };
    await render(sources, undefined, { hostTokens });
    await openSources();
    const repo = row(REPO.namespace);
    // The line says the read's error
    expect(repo.querySelector('[data-testid="source-attention"]')?.getAttribute('aria-label')).toBe(unseen.status.error);
    await openRow(REPO.namespace);

    const alert = repo.querySelector('[data-testid="source-token-refused"]')!;
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toBe(
      "Your GitHub token may not see this repo yet: a token for an organization may wait on the organization's approval, or the token may have no access to this repo. Paste a new one, then choose Replace token, or choose Remove token."
    );
    const field = repo.querySelector<HTMLInputElement>('[data-testid="host-token"]')!;
    expect(field.type).toBe('password');
    expect(field.value).toBe('');
    expect(field.placeholder).toBe('A token is set. Paste another to replace it.');
    const replace = repo.querySelector<HTMLButtonElement>('[data-testid="source-token-use"]')!;
    expect(replace.textContent).toBe('Replace token');

    // Replace token keeps the new one and lists the sources again
    await type(field, 'github-token-approved');
    const listed = sources.list.mock.calls.length;
    await click(replace);
    await settle();
    expect(hostTokens.set).toHaveBeenCalledWith('github.com', { token: 'github-token-approved' });
    expect(sources.list.mock.calls.length).toBeGreaterThan(listed);

    // Remove token forgets it, and lists the sources again, which read the repo without it
    const remove = [...repo.querySelectorAll('button')].find((button) => button.textContent === 'Remove token')!;
    const before = sources.list.mock.calls.length;
    await click(remove);
    await settle();
    expect(hostTokens.clear).toHaveBeenCalledWith('github.com');
    expect(sources.list.mock.calls.length).toBeGreaterThan(before);
  });

  it("says a private source reads with the host's token, and offers one of its own for its repo alone, which then shows with Replace token and Forget token, never shown back", async () => {
    const hidden: Source = { ...REPO, private: true, repo: { host: 'github.com', path: 'acme/rates' } };
    const sources = fakeSources([WORKSPACE, hidden]);
    let own = { set: false, remember: true };
    const hostTokens = {
      status: vi.fn(async () => ({ set: true, remember: true })),
      set: vi.fn(async () => ({ set: true, remember: true })),
      clear: vi.fn(async () => {}),
      repoStatus: vi.fn(async () => own),
      setRepo: vi.fn(async (_repo: unknown, update: { token?: string; remember?: boolean }) => {
        own = { set: own.set || update.token !== undefined, remember: update.remember ?? own.remember };
        return own;
      }),
      clearRepo: vi.fn(async () => {
        own = { ...own, set: false };
      }),
    };
    await render(sources, undefined, { hostTokens });
    await openSources();
    await openRow(REPO.namespace);
    const repo = row(REPO.namespace);
    expect(hostTokens.repoStatus).toHaveBeenCalledWith({ host: 'github.com', path: 'acme/rates' });
    expect(repo.querySelector('[data-testid="repo-token-used"]')?.textContent).toBe('Uses your GitHub token.');
    // Its own token is offered, not asked for: no field until the user chooses it
    expect(repo.querySelector('[data-testid="host-token"]')).toBeNull();
    await click(repo.querySelector<HTMLButtonElement>('[data-testid="repo-token-offer"]')!);

    const field = repo.querySelector<HTMLInputElement>('[data-testid="host-token"]')!;
    expect(field.type).toBe('password');
    expect(repo.querySelector('label')?.textContent).toContain('A token for this repo alone');
    // A repo's own token is pasted: no one-click sign-in
    expect(repo.querySelector('[data-testid="host-connect"]')).toBeNull();
    const use = repo.querySelector<HTMLButtonElement>('[data-testid="repo-token-use"]')!;
    expect(use.textContent).toBe('Use token');
    expect(use.disabled).toBe(true);
    await type(field, 'fine-grained-token-for-acme');
    const listed = sources.list.mock.calls.length;
    await click(use);
    await settle();
    expect(hostTokens.setRepo).toHaveBeenCalledWith({ host: 'github.com', path: 'acme/rates' }, { token: 'fine-grained-token-for-acme' });
    expect(hostTokens.set).not.toHaveBeenCalled();
    expect(sources.list.mock.calls.length).toBeGreaterThan(listed);

    // Its own now: said so, with the field empty, Replace token and Forget token
    expect(repo.querySelector('[data-testid="repo-token-used"]')?.textContent).toBe('Uses a token of its own.');
    const kept = repo.querySelector<HTMLInputElement>('[data-testid="host-token"]')!;
    expect(kept.value).toBe('');
    expect(kept.placeholder).toBe('A token is set. Paste another to replace it.');
    expect(repo.querySelector('[data-testid="repo-token-use"]')?.textContent).toBe('Replace token');
    expect(repo.textContent).not.toContain('fine-grained-token-for-acme');

    // Its own Remember is its own
    await click(repo.querySelector('[data-testid="repo-own-token"] input[type="checkbox"]'));
    expect(hostTokens.setRepo).toHaveBeenLastCalledWith({ host: 'github.com', path: 'acme/rates' }, { remember: false });

    // Forget token falls back to the host's
    await click([...repo.querySelectorAll('button')].find((button) => button.textContent === 'Forget token')!);
    await settle();
    expect(hostTokens.clearRepo).toHaveBeenCalledWith({ host: 'github.com', path: 'acme/rates' });
    expect(hostTokens.clear).not.toHaveBeenCalled();
    expect(repo.querySelector('[data-testid="repo-token-used"]')?.textContent).toBe('Uses your GitHub token.');
    expect(repo.querySelector('[data-testid="repo-token-offer"]')?.textContent).toBe('Use a different token for this source');
  });

  it("replaces a source's own token that the host refused, saying it's the source's own, and offers no other field for it", async () => {
    const refused: Source = {
      ...REPO,
      private: true,
      repo: { host: 'github.com', path: 'acme/rates' },
      status: { writable: false, askToken: { host: 'github.com', to: 'read', refused: true } },
    };
    const sources = fakeSources([WORKSPACE, refused]);
    const hostTokens = {
      status: vi.fn(async () => ({ set: true, remember: true })),
      set: vi.fn(async () => ({ set: true, remember: true })),
      clear: vi.fn(async () => {}),
      repoStatus: vi.fn(async () => ({ set: true, remember: true })),
      setRepo: vi.fn(async () => ({ set: true, remember: true })),
      clearRepo: vi.fn(async () => {}),
    };
    await render(sources, undefined, { hostTokens });
    await openSources();
    const repo = row(REPO.namespace);
    const said = "GitHub refused this source's own token: it may be wrong or expired. Paste a new one, then choose Replace token.";
    await vi.waitFor(() => expect(repo.querySelector('[data-testid="source-attention"]')?.getAttribute('aria-label')).toBe(said));
    await openRow(REPO.namespace);
    expect(repo.querySelector('[data-testid="source-token-refused"]')?.textContent).toBe(said);
    expect(repo.querySelectorAll('[data-testid="host-token"]')).toHaveLength(1);
    expect(repo.querySelector('[data-testid="repo-own-token"]')).toBeNull();

    await type(repo.querySelector<HTMLInputElement>('[data-testid="host-token"]')!, 'new-fine-grained-token');
    await click(repo.querySelector<HTMLButtonElement>('[data-testid="source-token-use"]')!);
    await settle();
    expect(hostTokens.setRepo).toHaveBeenCalledWith({ host: 'github.com', path: 'acme/rates' }, { token: 'new-fine-grained-token' });
    expect(hostTokens.set).not.toHaveBeenCalled();
    await click([...repo.querySelectorAll('button')].find((button) => button.textContent === 'Forget token')!);
    await settle();
    expect(hostTokens.clearRepo).toHaveBeenCalledWith({ host: 'github.com', path: 'acme/rates' });
  });

  it("offers a host's token and one of the source's own for a source that waits for a token, and none for a public read-only one", async () => {
    const asking: Source = {
      ...REPO,
      private: true,
      repo: { host: 'github.com', path: 'acme/rates' },
      status: { writable: false, askToken: { host: 'github.com', to: 'read' } },
    };
    const open: Source = { ...REPO, namespace: 'github.com/acme/open', title: 'acme/open', repo: { host: 'github.com', path: 'acme/open' } };
    const hostTokens = {
      status: async () => ({ set: false, remember: true }),
      set: async () => ({ set: true, remember: true }),
      clear: async () => {},
      repoStatus: async () => ({ set: false, remember: true }),
      setRepo: async () => ({ set: true, remember: true }),
      clearRepo: async () => {},
    };
    await render(fakeSources([WORKSPACE, asking, open]), undefined, { hostTokens });
    await openSources();
    await openRow(REPO.namespace);
    const repo = row(REPO.namespace);
    expect(repo.querySelector('[data-testid="source-token"]')).not.toBeNull();
    expect(repo.querySelector('[data-testid="repo-token-offer"]')?.textContent).toBe('Use a different token for this source');
    // With no token for the host, the row says none is used
    expect(repo.querySelector('[data-testid="repo-token-used"]')).toBeNull();

    await openRow('github.com/acme/open');
    expect(row('github.com/acme/open').querySelector('[data-testid="repo-own-token"]')).toBeNull();
  });

  it("offers no token field for a git source that doesn't wait for one", async () => {
    await render(fakeSources([WORKSPACE, REPO]), undefined, {
      hostTokens: {
        status: async () => ({ set: false, remember: true }),
        set: async () => ({ set: true, remember: true }),
        clear: async () => {},
      },
    });
    await openSources();
    await openRow(REPO.namespace);
    expect(row(REPO.namespace).querySelector('[data-testid="source-token"]')).toBeNull();
  });

  it('asks the browser to let the app read a read-only folder again, as after a reload, and keeps the focus in its row', async () => {
    const READ_ONLY: Source = { ...RATES, access: 'read-only', status: { writable: false } };
    const asking: Source = {
      ...READ_ONLY,
      status: {
        writable: false,
        error: 'Allow the app to use the folder Rates again',
        asksAccess: true,
      },
    };
    const sources = fakeSources([WORKSPACE, asking]);
    sources.allowFolder.mockResolvedValueOnce(false);
    await render(sources);
    await openSources();
    await openRow('rates');

    // No Allow writing, which is a read-write folder's
    expect(row('rates').querySelector('[data-testid="source-allow"]')).toBeNull();
    const allow = row('rates').querySelector<HTMLElement>(
      '[data-testid="source-allow-access"]'
    )!;
    expect(allow.textContent).toBe('Allow access');

    // A refusal is said as it happens, and the button stays, with the focus, to try again
    allow.focus();
    await click(allow);
    expect(sources.allowFolder).toHaveBeenCalledWith(asking);
    const failed = row('rates').querySelector(
      '[data-testid="source-failed-change"]'
    );
    expect(failed?.getAttribute('role')).toBe('alert');
    expect(failed?.textContent).toBe("The browser didn't allow access to Rates.");
    expect(document.activeElement).toBe(allow);

    sources.list.mockResolvedValue({
      sources: [WORKSPACE, READ_ONLY],
      kinds: ['folder'],
    });
    await click(allow);
    expect(
      row('rates').querySelector('[data-testid="source-allow-access"]')
    ).toBeNull();
    expect(
      row('rates').querySelector('[data-testid="source-failed-change"]')
    ).toBeNull();
    // The button the focus was on went, so the focus moves to the row's line, not the page
    expect(document.activeElement).toBe(
      row('rates').querySelector('[data-testid="source-toggle"]')
    );
  });

  it("shows a git source's commit, that its code came from outside, and that it's read-only", async () => {
    await render(fakeSources([WORKSPACE, RATES, REPO]));
    await openSources();

    const repo = row(REPO.namespace);
    expect(repo.textContent).toContain(
      'Git repo · https://github.com/acme/rates at main · read-only'
    );
    expect(
      repo.querySelector('[data-testid="source-line"]')?.textContent
    ).toBe('acme/rates · Git repo · commit aaaaaaa');
    expect(
      repo.querySelector('[data-testid="source-version"]')?.textContent
    ).toBe('commit aaaaaaa');
    expect(
      repo.querySelector('[data-testid="source-untrusted"]')
    ).toBeTruthy();
    expect(access(REPO.namespace)).toBe('Read-only');
    expect(
      repo.querySelector('[data-testid="source-check-updates"]')
    ).toBeTruthy();
    // A folder has no version to check, and its code is the user's
    expect(
      row('rates').querySelector('[data-testid="source-check-updates"]')
    ).toBeNull();
    expect(
      row('rates').querySelector('[data-testid="source-untrusted"]')
    ).toBeNull();
    expect(repo.querySelector('[data-testid="source-private"]')).toBeNull();
  });

  it('shows a git source the user may push to as read-write, whose saves are pushed to its branch', async () => {
    const pushing: Source = {
      ...REPO,
      access: 'read-write',
      status: { ...REPO.status, writable: true, pushesTo: 'main' },
    };
    await render(fakeSources([WORKSPACE, RATES, pushing]));
    await openSources();

    expect(row(REPO.namespace).textContent).toContain(
      'Git repo · https://github.com/acme/rates at main · read-write'
    );
    expect(access(REPO.namespace)).toBe('Read-write');
    expect(await accessLabel(REPO.namespace)).toBe(
      'Read-write: saves are committed and pushed to main.'
    );
  });

  it('lists the sources alone, and no built-in source, even where the list answers some', async () => {
    await render(
      fakeSources([WORKSPACE, RATES], ['folder'], [{ library: 'brickutils', version: '1.0.0', tag: 'library/v1.0.0' }])
    );
    await openSources();

    expect(rows().map((r) => r.dataset.source)).toEqual(['workspace', 'rates']);
    expect(
      document.querySelectorAll('[data-testid="built-in-source"]')
    ).toHaveLength(0);
  });

  it('names the dagboards that removing a source would break, keeps their versions by default, or removes those too, saying how many break', async () => {
    const sources = fakeSources([WORKSPACE, RATES, REPO]);
    sources.usage.mockResolvedValue({
      namespace: REPO.namespace,
      using: [
        { source: 'workspace', id: 'Pricing' },
        { source: 'rates', id: 'Hedging' },
      ],
      own: ['FX'],
    });
    await render(sources);
    await openSources();

    await openRow(REPO.namespace);
    await click(
      row(REPO.namespace).querySelector('[data-testid="source-remove"]')
    );
    const dialog = byTestId('remove-source-dialog')!;
    expect(dialog.textContent).toContain('Remove acme/rates?');
    const using = byTestId('remove-source-using')!;
    expect(using.textContent).toContain(
      '2 dagboards of yours use its Logic Bricks:'
    );
    expect(
      [...using.querySelectorAll('li')].map((item) => item.textContent)
    ).toEqual(['Pricing', 'Hedging in Rates']);
    const keep = byTestId<HTMLInputElement>('remove-source-keep')!;
    expect(keep.checked).toBe(true);
    // The choice is a radio group named by the line above the dagboards
    const choice = keep.closest('[role="radiogroup"]')!;
    expect(
      document.getElementById(choice.getAttribute('aria-labelledby') ?? '')
        ?.textContent
    ).toBe('2 dagboards of yours use its Logic Bricks:');
    expect(using.textContent).toContain(
      'They keep working at the versions they pin, with no more updates.'
    );
    expect(using.textContent).toContain(
      '2 dagboards will break: their Logic Bricks will be missing.'
    );
    expect(byTestId('remove-source-own')!.textContent).toBe(
      'Its dagboards go from the app with it:FX'
    );

    // Cancel removes nothing, and goes back to Settings' Sources
    await click(button('Cancel'));
    expect(sources.remove).not.toHaveBeenCalled();
    expect(byTestId('remove-source-dialog')).toBeNull();
    expect(row(REPO.namespace)).toBeTruthy();

    // Removing those too
    await click(
      row(REPO.namespace).querySelector('[data-testid="source-remove"]')
    );
    await click(byTestId('remove-source-pinned'));
    expect(byTestId<HTMLInputElement>('remove-source-pinned')!.checked).toBe(
      true
    );
    await click(byTestId('remove-source-confirm'));
    expect(sources.remove).toHaveBeenCalledWith(REPO.namespace, {
      removePinned: true,
    });
    expect(byTestId('remove-source-dialog')).toBeNull();
    expect(rows().map((r) => r.dataset.source)).toEqual(['workspace', 'rates']);

    // One dagboard says so
    sources.usage.mockResolvedValue({
      namespace: 'rates',
      using: [{ source: 'workspace', id: 'Pricing' }],
      own: [],
    });
    await openRow('rates');
    await click(row('rates').querySelector('[data-testid="source-remove"]'));
    expect(byTestId('remove-source-using')!.textContent).toContain(
      '1 dagboard of yours uses its Logic Bricks:'
    );
    expect(byTestId('remove-source-using')!.textContent).toContain(
      '1 dagboard will break: its Logic Bricks will be missing.'
    );
  });

  it("removes a source after saying it couldn't read what uses it", async () => {
    const sources = fakeSources([WORKSPACE, RATES]);
    sources.usage.mockRejectedValue(
      new Response('{"code":14,"message":"The app can\'t read Rates now"}', {
        status: 503,
      })
    );
    await render(sources);
    await openSources();

    await openRow('rates');
    await click(row('rates').querySelector('[data-testid="source-remove"]'));
    expect(byTestId('remove-source-dialog')!.textContent).toContain(
      "Couldn't read what uses it"
    );
    await click(byTestId('remove-source-confirm'));
    expect(sources.remove).toHaveBeenCalledWith('rates', {});
  });

  it("forgets the token the window kept for a git source's repo as the source is removed, and none for a folder's", async () => {
    const sources = fakeSources([WORKSPACE, RATES, { ...REPO, private: true }]);
    sources.usage.mockResolvedValue({ namespace: REPO.namespace, using: [], own: [] });
    const setSource = vi.fn(async () => {});
    await render(sources, undefined, {
      hostTokens: {
        status: async () => ({ set: false, remember: true }),
        set: async () => ({ set: true, remember: true }),
        clear: async () => {},
        setSource,
      },
    });
    await openSources();

    await openRow(REPO.namespace);
    await click(
      row(REPO.namespace).querySelector('[data-testid="source-remove"]')
    );
    await click(byTestId('remove-source-confirm'));
    expect(sources.remove).toHaveBeenCalledWith(REPO.namespace, {});
    expect(setSource.mock.calls).toEqual([
      [{ host: 'github.com', path: 'acme/rates' }, undefined],
    ]);

    await openRow('rates');
    await click(row('rates').querySelector('[data-testid="source-remove"]'));
    await click(byTestId('remove-source-confirm'));
    expect(sources.remove).toHaveBeenCalledWith('rates', {});
    expect(setSource).toHaveBeenCalledTimes(1);
  });

  it("says a private repo's source is read with the user's token, and that a shared dagboard carries its bricks' code", async () => {
    await render(fakeSources([WORKSPACE, { ...REPO, private: true }]));
    await openSources();

    expect(
      row(REPO.namespace).querySelector('[data-testid="source-private"]')
        ?.textContent
    ).toBe(
      'A private repo, read with your token. A dagboard you share that uses its Logic Bricks carries their code.'
    );
  });

  it("says, as an alert, that it couldn't list the sources, and Try again lists them in place, giving the focus to the list", async () => {
    // One read, as the test's failure needs, rather than the app's retries
    queryClient.setQueryDefaults(['workspace-sources'], { retry: false });
    try {
      const sources = fakeSources([WORKSPACE, RATES]);
      const listing = sources.list;
      let failing = true;
      sources.list = vi.fn(async () => {
        if (failing) throw new Error('offline');
        return listing();
      });
      await render(sources);
      await openSources();

      const alert = () =>
        byTestId('workspace-sources-failed')?.querySelector('[role="alert"]');
      expect(alert()?.textContent).toBe("Couldn't list the sources.");
      expect(rows()).toEqual([]);

      // A read that fails again says so again
      const first = alert();
      const retry = byTestId<HTMLButtonElement>('workspace-sources-failed-retry')!;
      retry.focus();
      await click(retry);
      await settle();
      expect(alert()?.textContent).toBe("Couldn't list the sources.");
      expect(alert()).not.toBe(first);
      expect(document.activeElement).toBe(retry);

      failing = false;
      await click(retry);
      await settle();
      expect(byTestId('workspace-sources-failed')).toBeNull();
      expect(rows().map((r) => r.dataset.source)).toEqual(['workspace', 'rates']);
      expect(document.activeElement).toBe(
        row('workspace').querySelector('[data-testid="source-toggle"]')
      );
    } finally {
      queryClient.setQueryDefaults(['workspace-sources'], {});
    }
  });
});

describe("Settings' Trusted sources' dagboards", () => {
  /** A dagboard's stored metadata, as the dagboard list reads it. */
  const summary = (bucket: string, name: string, description = '') => ({
    org: 'local',
    bucket,
    name,
    value: {
      mtimeUtc: '2026-10-29T12:00:00Z',
      searchMetadata: { singleValue: { description } },
    },
  });
  const listed = () => ({
    dagboardRepository: {
      listSummaries: async () => [
        summary('mine', 'Mine'),
        summary('github.com/acme/fx', 'FX', 'Rates from the ECB'),
        summary('github.com/acme/fx', 'Crosses'),
      ],
    },
  });
  const dagboards = () =>
    [...document.querySelectorAll<HTMLElement>('[data-testid="source-dagboard"]')].map(
      (d) => d.dataset.dagboard
    );

  it("lists an added source's dagboards by name, and none for the workspace, whose are on the home", async () => {
    await render(fakeSources([WORKSPACE, RATES, FX]), undefined, listed());
    await openSources();

    expect(
      row('workspace').querySelector('[data-testid="source-dagboards-toggle"]')
    ).toBeNull();
    expect(byTestId('source-dagboards')).toBeNull();
    await openRow('github.com/acme/fx');
    await click(
      row('github.com/acme/fx').querySelector('[data-testid="source-dagboards-toggle"]')
    );
    expect(dagboards()).toEqual(['Crosses', 'FX']);
    expect(row('github.com/acme/fx').textContent).toContain('Rates from the ECB');

    await openRow('rates');
    await click(
      row('rates').querySelector('[data-testid="source-dagboards-toggle"]')
    );
    expect(row('rates').querySelector('[data-testid="source-dagboards"]')?.textContent).toBe(
      'It has no dagboards.'
    );
  });

  it("says, as an alert, that it couldn't list a source's dagboards, and Try again lists them in place, giving the focus to the list", async () => {
    queryClient.setQueryDefaults(['dashboard-search-data'], { retry: false });
    try {
      const { dagboardRepository } = listed();
      let failing = true;
      await render(fakeSources([WORKSPACE, RATES, FX]), undefined, {
        dagboardRepository: {
          listSummaries: async () => {
            if (failing) throw new Error('offline');
            return dagboardRepository.listSummaries();
          },
        },
      });
      await openSources();
      await openRow('github.com/acme/fx');
      await click(
        row('github.com/acme/fx').querySelector('[data-testid="source-dagboards-toggle"]')
      );

      const failed = byTestId('source-dagboards-failed');
      expect(failed?.querySelector('[role="alert"]')?.textContent).toBe(
        "Couldn't list its dagboards."
      );
      const retry = byTestId<HTMLButtonElement>('source-dagboards-failed-retry')!;
      retry.focus();
      failing = false;
      await click(retry);
      await settle();
      expect(byTestId('source-dagboards-failed')).toBeNull();
      expect(dagboards()).toEqual(['Crosses', 'FX']);
      expect(document.activeElement).toBe(
        document.querySelector('[data-dagboard="Crosses"] [data-testid="source-dagboard-open"]')
      );
    } finally {
      queryClient.setQueryDefaults(['dashboard-search-data'], {});
    }
  });

  it('opens one in its source, closing Settings', async () => {
    await render(fakeSources([WORKSPACE, RATES, FX]), undefined, listed());
    await openSources();
    await openRow('github.com/acme/fx');
    await click(
      row('github.com/acme/fx').querySelector('[data-testid="source-dagboards-toggle"]')
    );

    await click(
      document.querySelector('[data-dagboard="FX"] [data-testid="source-dagboard-open"]')
    );
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
  });

  it('uses one, a copy in the workspace, trusting what came from outside, and Cancel goes back to Sources', async () => {
    const sources = fakeSources([WORKSPACE, RATES, FX]);
    sources.copyDagboard.mockResolvedValue({ id: 'FX', pinned: [], data: [] });
    await render(sources, undefined, listed());
    await openSources();
    await openRow('github.com/acme/fx');
    await click(
      row('github.com/acme/fx').querySelector('[data-testid="source-dagboards-toggle"]')
    );

    await click(
      document.querySelector('[data-dagboard="FX"] [data-testid="source-dagboard-use"]')
    );
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'useSourceDagboard',
      namespace: 'github.com/acme/fx',
      id: 'FX',
      back: 'sources',
    });
    expect(sources.copyDagboard).toHaveBeenCalledWith({
      from: 'github.com/acme/fx',
      id: 'FX',
      to: 'workspace',
      dryRun: true,
    });
    await click(button('Cancel'));
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'settings',
      section: 'sources',
    });
    expect(sources.copyDagboard).toHaveBeenCalledTimes(1);

    await act(async () =>
      useOverlayStore.setState({
        activeOverlay: { type: 'useSourceDagboard', namespace: 'github.com/acme/fx', id: 'FX', back: 'sources' },
      })
    );
    await settle();
    await click(byTestId('save-copy-confirm'));
    expect(sources.copyDagboard).toHaveBeenLastCalledWith({
      from: 'github.com/acme/fx',
      id: 'FX',
      to: 'workspace',
      trust: true,
      align: true,
    });
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
  });

  // FX, built with acme/fx at FIRST, whose check at the workspace's SECOND, v1.1.0, fails
  const choice = (outcome: 'api' | 'differs' | 'failed', more: object = {}) => ({
    repo: 'github.com/acme/fx',
    workspace: SECOND,
    workspaceTag: 'v1.1.0',
    dagboard: FIRST,
    outcome,
    ...more,
  });
  async function useFx(sources: FakeSources, ...choices: ReturnType<typeof choice>[]) {
    sources.copyDagboard.mockImplementation(async ({ dryRun, align }) =>
      !dryRun && align ? { id: 'FX', pinned: [], data: [], choices } : { id: 'FX', pinned: [], data: [] }
    );
    await render(sources, undefined, listed());
    await act(async () =>
      useOverlayStore.setState({
        activeOverlay: { type: 'useSourceDagboard', namespace: 'github.com/acme/fx', id: 'FX', back: 'sources' },
      })
    );
    await settle();
    await click(byTestId('save-copy-confirm'));
    await settle();
  }
  const choiceTexts = () =>
    [...document.querySelectorAll<HTMLElement>('[data-testid="version-choice"]')].map((c) => c.textContent);

  it("asks the user's choice where it fails the check at the workspace's version of a library, saying why, and copies nothing", async () => {
    const sources = fakeSources([WORKSPACE, RATES, FX]);
    await useFx(sources, choice('api', { bricks: ['fx.old', 'fx.spot'] }));

    expect(useOverlayStore.getState().activeOverlay).toMatchObject({ type: 'useSourceDagboard' });
    expect(byTestId('version-choice-alert')?.querySelector('.mantine-Alert-title')?.textContent).toBe('Built with another version');
    expect(choiceTexts()).toEqual([
      'FX was built with github.com/acme/fx aaaaaaa. The workspace runs v1.1.0, which removes fx.old and fx.spot or changes their inputs or outputs.',
    ]);
    expect(byTestId('version-choice-update')?.textContent).toBe('Update the workspace to aaaaaaa');
    expect(byTestId('version-choice-leave')?.textContent).toBe('Leave it in acme/fx');
    expect(byTestId('save-copy-confirm')).toBeNull();
    expect(sources.copyDagboard).toHaveBeenCalledTimes(2);
  });

  it('says other results and a failed compute as why, and offers its versions where several libraries need a choice', async () => {
    const sources = fakeSources([WORKSPACE, RATES, FX]);
    await useFx(
      sources,
      choice('differs', { bricks: ['github.com/acme/fx@aaaaaaa/fx.convert'], dagboardTag: 'v1.0.0' }),
      choice('failed', { repo: 'github.com/acme/rates', message: 'No such brick.' })
    );
    expect(choiceTexts()).toEqual([
      'FX was built with github.com/acme/fx v1.0.0. The workspace runs v1.1.0, where github.com/acme/fx@aaaaaaa/fx.convert gives other results.',
      "FX was built with github.com/acme/rates aaaaaaa. The workspace runs v1.1.0, where it doesn't compute: No such brick.",
    ]);
    expect(byTestId('version-choice-update')?.textContent).toBe('Update the workspace to its versions');
  });

  it('leaves it in its source, where it runs as built, copying nothing', async () => {
    const sources = fakeSources([WORKSPACE, RATES, FX]);
    await useFx(sources, choice('api', { bricks: ['fx.old'] }));
    await click(byTestId('version-choice-leave'));
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
    expect(sources.copyDagboard).toHaveBeenCalledTimes(2);
    expect(sources.checkLibraryUpdate).not.toHaveBeenCalled();
  });

  it("updates the workspace to its version: copies it as built, then checks the workspace's other dagboards at that version, and closes back to it", async () => {
    const sources = fakeSources([WORKSPACE, RATES, FX]);
    sources.checkLibraryUpdate.mockResolvedValueOnce({
      repo: 'github.com/acme/fx',
      to: FIRST,
      dagboards: [
        { id: 'Cash', from: [SECOND], outcome: 'passes' },
        { id: 'Spot', from: [SECOND], outcome: 'differs', bricks: ['github.com/acme/fx@bbbbbbb/fx.spot'] },
      ],
    });
    await useFx(sources, choice('differs', { bricks: ['fx.convert'], dagboardTag: 'v1.0.0' }), choice('api', { repo: 'github.com/acme/rates', bricks: ['old'] }));
    await click(byTestId('version-choice-update'));
    expect(sources.copyDagboard).toHaveBeenLastCalledWith({ from: 'github.com/acme/fx', id: 'FX', to: 'workspace', trust: true });
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'libraryUpdate',
      repo: 'github.com/acme/fx',
      to: FIRST,
      version: 'v1.0.0',
      broughtIn: 'FX',
      next: [{ repo: 'github.com/acme/rates', to: FIRST, version: 'aaaaaaa' }],
    });
    for (let i = 0; i < 20 && !byTestId('library-update-done'); i++) {
      await settle();
    }
    expect(sources.checkLibraryUpdate).toHaveBeenCalledExactlyOnceWith({ repo: 'github.com/acme/fx', to: FIRST });
    expect(sources.applyLibraryUpdate).toHaveBeenCalledExactlyOnceWith({ repo: 'github.com/acme/fx', to: FIRST, dagboards: ['Cash'] });
    expect(byTestId('library-update-summary')!.textContent).toBe('1 dagboard updated, 1 needs a choice.');
    expect(byTestId('library-update-brought-in')!.textContent).toBe('FX uses v1.0.0, as it was built.');

    // On to the next library's update, which no other dagboard needs, then back to the copy
    await click(byTestId('library-update-close'));
    for (let i = 0; i < 20 && useOverlayStore.getState().activeOverlay; i++) {
      await settle();
    }
    expect(sources.checkLibraryUpdate).toHaveBeenLastCalledWith({ repo: 'github.com/acme/rates', to: FIRST });
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
  });

  it("lists a default source after the others, at its commit, with Check for updates, Remove and its samples to open or Use, trusted", async () => {
    const sources = fakeSources([WORKSPACE, RATES, SAMPLES_SOURCE]);
    sources.copyDagboard.mockResolvedValue({ id: 'Roots', pinned: [], data: [] });
    await render(sources, undefined, listed());
    await openSources();

    expect(rows().map((r) => r.dataset.source)).toEqual(['workspace', 'rates', 'examples']);
    const line = row('examples').querySelector('[data-testid="source-line"]')?.textContent;
    expect(line).toBe('Samples · Git repo · commit bbbbbbb');
    await openRow('examples');
    expect(row('examples').querySelector('[data-testid="source-default"]')?.textContent).toBe(
      "One of the app's default libraries, which a new workspace starts with. Check for updates takes a newer release, and if you remove it, Add the default libraries back puts it back."
    );
    expect(row('examples').querySelector('[data-testid="source-where"]')?.textContent).toBe(
      'Git repo · https://github.com/micro-quant/samples at v1.4.11 · read-only'
    );
    expect(row('examples').querySelector('[data-testid="source-untrusted"]')).toBeNull();
    for (const action of ['source-remove', 'source-check-updates']) {
      expect(row('examples').querySelector(`[data-testid="${action}"]`), action).not.toBeNull();
    }
    // Its samples, from its index, rather than the dagboards the workspace lists
    const toggle = row('examples').querySelector('[data-testid="source-dagboards-toggle"]');
    expect(toggle?.textContent).toBe('Samples');
    await click(toggle);
    expect(dagboards()).toEqual(['Roots', 'Means']);
    expect(row('examples').textContent).toContain('Square roots.');

    await click(document.querySelector('[data-dagboard="Roots"] [data-testid="source-dagboard-use"]'));
    expect(useOverlayStore.getState().activeOverlay).toEqual({ type: 'useSourceDagboard', namespace: 'examples', id: 'Roots', back: 'sources' });
    await click(byTestId('save-copy-confirm'));
    expect(sources.copyDagboard).toHaveBeenLastCalledWith({ from: 'examples', id: 'Roots', to: 'workspace', align: true });

    // Open opens it in its source, closing Settings
    await act(async () => useOverlayStore.setState({ activeOverlay: { type: 'settings', section: 'sources' } }));
    await settle();
    if (document.querySelector('[data-dagboard="Roots"]') === null) {
      await click(row('examples').querySelector('[data-testid="source-dagboards-toggle"]'));
    }
    await click(document.querySelector('[data-dagboard="Roots"] [data-testid="source-dagboard-open"]'));
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
  });

  it('offers to add the default libraries back once one is removed, which puts it back in the list', async () => {
    // The workspace whose user removed the samples
    const sources = fakeSources([WORKSPACE], ['git'], undefined, [SAMPLES_SOURCE]);
    await render(sources, undefined, listed());
    await openSources();
    expect(rows().map((r) => r.dataset.source)).toEqual(['workspace']);
    expect(byTestId('add-default-sources')?.textContent).toBe('Add the default libraries back');
    await click(byTestId('add-default-sources'));
    for (let i = 0; i < 20 && rows().length < 2; i++) {
      await settle();
    }
    expect(sources.addDefaults).toHaveBeenCalledTimes(1);
    expect(rows().map((r) => r.dataset.source)).toEqual(['workspace', 'examples']);
    expect(byTestId('add-default-sources')).toBeNull();
  });

  it("asks for the host's token where a default source's repo is private, as any git source's", async () => {
    const hidden: Source = {
      ...SAMPLES_SOURCE, samples: [],
      status: { writable: false, error: "github.com/micro-quant/samples isn't public, or isn't there: if it's private, give your github.com token to read it", askToken: { host: 'github.com', to: 'read' } },
    };
    await render(fakeSources([WORKSPACE, hidden]), undefined, listed());
    await openSources();
    await openRow('examples');
    expect(row('examples').querySelector('[data-testid="source-error"]')?.textContent).toContain('give your github.com token to read it');
  });
});

describe("Settings' Sources, for a cloud folder someone else made", () => {
  it("says its code came from outside, checks it for updates, and that it's read-only", async () => {
    const shared: Source = {
      ...RATES,
      namespace: 'ada',
      kind: 'cloud',
      title: 'ada',
      access: 'read-only',
      location: 'ada in Google Drive',
      untrusted: true,
      handle: undefined,
      status: {
        writable: false,
        lastRead: '2026-10-21T16:01:00.000Z',
        version: `sha256:${'c'.repeat(64)}`,
      },
    };
    await render(fakeSources([WORKSPACE, shared]));
    await openSources();

    const ada = row('ada');
    expect(ada.textContent).toContain(
      'Cloud folder · ada in Google Drive · read-only'
    );
    expect(ada.querySelector('[data-testid="source-untrusted"]')).toBeTruthy();
    expect(access('ada')).toBe('Read-only');
    expect(
      ada.querySelector('[data-testid="source-check-updates"]')
    ).toBeTruthy();
    expect(ada.querySelector('[data-testid="source-version"]')).toBeNull();
  });
});

describe("Settings' Sources, for a cloud folder whose drive needs a sign-in", () => {
  const ERROR = 'Sign in to Google Drive for the app to read rates';
  const RATES_IN_DRIVE: Source = {
    ...RATES,
    kind: 'cloud',
    location: 'rates in Google Drive',
    handle: undefined,
    status: { writable: false, error: ERROR, signIn: 'google-drive' },
  };

  /** Settings' Sources over the drive's source, whose sign-in `signIn` answers, after which the source reads again. */
  async function renderSignedOut(signIn: () => Promise<boolean>) {
    const sources = fakeSources([WORKSPACE, RATES_IN_DRIVE]);
    let signedIn = false;
    const listing = sources.list;
    sources.list = vi.fn(async () => {
      const listed = await listing();
      return signedIn
        ? {
            ...listed,
            sources: listed.sources.map((source) =>
              source.kind === 'cloud'
                ? { ...source, status: { writable: true } }
                : source
            ),
          }
        : listed;
    });
    const signInDrive = vi.fn(async () => {
      signedIn = await signIn();
      return signedIn;
    });
    await render(sources, undefined, {
      storage: {
        drives: [{ id: 'google-drive', name: 'Google Drive' }],
        signInDrive,
      },
    });
    await openSources();
    await openRow('rates');
    return signInDrive;
  }

  it('offers to sign in to the drive, after which the source reads again and the focus goes to its line', async () => {
    const signInDrive = await renderSignedOut(async () => true);
    const rates = row('rates');
    expect(
      rates.querySelector('[data-testid="source-attention"]')?.getAttribute('aria-label')
    ).toBe(ERROR);
    const signIn = rates.querySelector<HTMLButtonElement>('[data-testid="source-sign-in"]')!;
    expect(signIn.textContent).toBe('Sign in to Google Drive');

    signIn.focus();
    await click(signIn);
    await settle();
    expect(signInDrive).toHaveBeenCalledWith('google-drive');
    expect(row('rates').querySelector('[data-testid="source-sign-in"]')).toBeNull();
    expect(row('rates').querySelector('[data-testid="source-attention"]')).toBeNull();
    expect(document.activeElement).toBe(
      row('rates').querySelector('[data-testid="source-toggle"]')
    );
  });

  it("says, as an alert, why it couldn't sign in, and keeps Sign in", async () => {
    await renderSignedOut(async () => {
      throw new Error('The browser blocked the sign-in window.');
    });
    await click(row('rates').querySelector('[data-testid="source-sign-in"]'));
    await settle();
    const failed = row('rates').querySelector('[data-testid="source-failed-change"]');
    expect(failed?.getAttribute('role')).toBe('alert');
    expect(failed?.textContent).toBe('The browser blocked the sign-in window.');
    expect(row('rates').querySelector('[data-testid="source-sign-in"]')).toBeTruthy();
  });

  it('offers no sign-in for a drive the app no longer offers', async () => {
    await render(fakeSources([WORKSPACE, RATES_IN_DRIVE]), undefined, {
      storage: { drives: [], signInDrive: vi.fn(async () => true) },
    });
    await openSources();
    await openRow('rates');
    expect(row('rates').querySelector('[data-testid="source-sign-in"]')).toBeNull();
  });
});

describe('Add a source', () => {
  it('picks a folder, and adds it with the title and name given, leaving the access to the backend', async () => {
    const sources = fakeSources();
    await render(sources);
    await addSource();

    expect(document.querySelector('.mantine-Modal-title')?.textContent).toBe(
      'Add a source'
    );
    // No choice of access, which the backend finds
    expect(byTestId('source-access')).toBeNull();
    expect(document.querySelector('[role="radiogroup"]')).toBeNull();
    expect(byTestId<HTMLButtonElement>('source-add')!.disabled).toBe(true);
    await click(byTestId('source-choose-folder'));
    expect(sources.pickFolder).toHaveBeenCalled();
    expect(byTestId('source-folder')!.textContent).toBe('Rates');
    expect(byTestId<HTMLInputElement>('source-title')!.placeholder).toBe(
      'Rates'
    );

    await type(byTestId<HTMLInputElement>('source-name')!, 'FX');
    expect(document.body.textContent).toContain(
      'Use lower-case letters'
    );
    expect(byTestId<HTMLButtonElement>('source-add')!.disabled).toBe(true);
    await type(byTestId<HTMLInputElement>('source-name')!, 'fx');
    await type(byTestId<HTMLInputElement>('source-title')!, 'FX rates');
    await click(byTestId('source-add'));

    expect(sources.add.mock.calls).toEqual([
      [
        {
          kind: 'folder',
          folder: HANDLE,
          name: 'fx',
          title: 'FX rates',
        },
      ],
    ]);
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'settings',
      section: 'sources',
    });
  });

  it('asks for a name before it adds a folder whose library is still called workspace', async () => {
    const sources = fakeSources();
    sources.preview.mockImplementation(async (request) => ({
      title: request.title ?? 'Rates',
      library: 'workspace',
      access: 'read-write',
      differences: [],
      blocked: false,
    }));
    await render(sources);
    await addSource();
    await click(byTestId('source-choose-folder'));
    await click(byTestId('source-add'));

    expect(sources.add).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(
      "Its library is still called workspace, as every workspace's is until it's named: give the source a name."
    );
    expect(byTestId<HTMLButtonElement>('source-add')!.disabled).toBe(true);

    await type(byTestId<HTMLInputElement>('source-name')!, 'ada');
    expect(document.body.textContent).not.toContain(
      'Its library is still called workspace'
    );
    await click(byTestId('source-add'));
    expect(sources.add.mock.calls).toEqual([
      [{ kind: 'folder', folder: HANDLE, name: 'ada' }],
    ]);
  });

  it("shows the access the backend found, read-only where the app may not write there", async () => {
    const sources = fakeSources();
    sources.add.mockImplementationOnce(async () => {
      const added: Source = { ...RATES, access: 'read-only' };
      sources.list.mockResolvedValue({
        sources: [WORKSPACE, added],
        kinds: ['folder'],
      });
      return added;
    });
    await render(sources);
    await addSource();

    expect(byTestId('source-access-text')!.textContent).toBe(
      'It opens read-write where you can change it, and read-only otherwise. A repo is read-write at a branch your token may push to.'
    );
    await click(byTestId('source-choose-folder'));
    await click(byTestId('source-add'));

    expect(sources.add.mock.calls).toEqual([
      [{ kind: 'folder', folder: HANDLE }],
    ]);
    expect(access('rates')).toBe('Read-only');
  });

  it("refuses a folder that isn't a dagboard workspace, saying so in the app's language", async () => {
    const sources = fakeSources();
    sources.preview.mockRejectedValueOnce(
      new Response(
        JSON.stringify({
          code: Code.FAILED_PRECONDITION,
          message: "This folder isn't a dagboard workspace: Rates is empty",
          details: [
            {
              '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
              reason: NOT_A_WORKSPACE,
              domain: SOURCES_ERROR_DOMAIN,
              metadata: { source: 'Rates' },
            },
          ],
        }),
        { status: 400 }
      )
    );
    await render(sources);
    await addSource();
    await click(byTestId('source-choose-folder'));
    await click(byTestId('source-add'));

    expect(byTestId('source-failed')!.textContent).toBe(
      "Couldn't add the sourceThis folder isn't a dagboard workspace.A source holds a workspace already: a .dagboard/lock.json, a pyproject.toml with [tool.bricks], a settings.json, or dagboards in dagboards/. Convert plain Python code into a dagboard instead."
    );
    expect(sources.add).not.toHaveBeenCalled();
  });

  it("shows where the source's environment differs from the workspace's, and adds it with the update the backend proposes", async () => {
    const sources = fakeSources();
    sources.preview.mockResolvedValue({
      title: 'Rates',
      library: 'rates',
      access: 'read-write',
      workspace: 'py-2026.10',
      update: 'py-2026.11',
      blocked: false,
      differences: [
        { kind: 'newer-release', release: 'py-2026.11', workspace: 'py-2026.10' },
        { kind: 'version', runtime: 'python', package: 'pandas', version: '3.1.0', workspace: '3.0.2' },
        { kind: 'version', runtime: 'python', package: 'numpy', version: '2.5.0', workspace: '2.4.6' },
        { kind: 'missing', runtime: 'r', package: 'dplyr', version: '1.1.4' },
      ],
    });
    await render(sources);
    await addSource();
    await click(byTestId('source-choose-folder'));
    await click(byTestId('source-add'));

    expect(sources.add).not.toHaveBeenCalled();
    expect(
      [...document.querySelectorAll('[data-testid="source-difference"]')].map(
        (line) => line.textContent
      )
    ).toEqual([
      "It was made on Python environment py-2026.11, newer than the workspace's py-2026.10.",
      'R packages the workspace lacks: dplyr 1.1.4.',
      'Python packages at other versions: pandas 3.1.0 (here 3.0.2) and numpy 2.5.0 (here 2.4.6).',
    ]);
    expect(byTestId('source-update-text')!.textContent).toContain(
      'Updating the workspace to py-2026.11 checks each of your dagboards on it first'
    );
    expect(byTestId('source-add-update')!.textContent).toBe(
      'Add and update to py-2026.11'
    );
    await click(byTestId('source-add-update'));

    expect(sources.add.mock.calls).toEqual([[{ kind: 'folder', folder: HANDLE }]]);
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'environmentUpdate',
      release: 'py-2026.11',
    });
  });

  it("adds a source whose bricks can't run here only once the user accepts it, and goes back to the form", async () => {
    const sources = fakeSources();
    sources.preview.mockResolvedValue({
      title: 'Rates',
      library: 'rates',
      access: 'read-write',
      workspace: 'py-2026.10',
      blocked: true,
      differences: [
        { kind: 'newer-release', release: 'py-2026.12', workspace: 'py-2026.10', required: true },
        { kind: 'not-allowed', package: 'seaborn' },
      ],
    });
    await render(sources);
    await addSource();
    await click(byTestId('source-choose-folder'));
    await click(byTestId('source-add'));

    expect(
      [...document.querySelectorAll('[data-testid="source-difference"]')].map(
        (line) => line.textContent
      )
    ).toEqual([
      'Its library needs Python environment py-2026.12, and the workspace is on py-2026.10.',
      "Its library declares seaborn, which dagboard.ai's Python environment doesn't hold.",
    ]);
    expect(byTestId('source-add-update')).toBeNull();
    await click(byTestId('source-preview-back'));
    expect(byTestId('source-preview')).toBeNull();
    await click(byTestId('source-add'));
    await click(byTestId('source-add-anyway'));

    expect(sources.add.mock.calls).toEqual([
      [{ kind: 'folder', folder: HANDLE, acceptDifferences: true }],
    ]);
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'settings',
      section: 'sources',
    });
  });

  it('moves the focus to the preview as it replaces the form, and back to Add source on Back', async () => {
    const sources = fakeSources();
    sources.preview.mockResolvedValue({
      title: 'Rates',
      library: 'rates',
      access: 'read-write',
      workspace: 'py-2026.10',
      blocked: true,
      differences: [{ kind: 'not-allowed', package: 'seaborn' }],
    });
    await render(sources);
    await addSource();
    await click(byTestId('source-choose-folder'));

    (byTestId('source-add') as HTMLElement).focus();
    await click(byTestId('source-add'));
    expect(document.activeElement).toBe(byTestId('source-preview'));
    expect(document.activeElement!.getAttribute('aria-label')).toBe(
      "Its environment differs from the workspace's"
    );

    (byTestId('source-preview-back') as HTMLElement).focus();
    await click(byTestId('source-preview-back'));
    expect(byTestId('source-preview')).toBeNull();
    expect(document.activeElement).toBe(byTestId('source-add'));
  });

  it("shows what the source's R libraries require that the app's R lacks, library by library", async () => {
    const sources = fakeSources();
    sources.preview.mockResolvedValue({
      title: 'Plots',
      library: 'plots',
      access: 'read-write',
      blocked: true,
      differences: [
        { kind: 'not-allowed', runtime: 'r', library: 'rplots', package: 'dplyr' },
        { kind: 'not-allowed', runtime: 'r', library: 'rplots', package: 'ggplot2' },
        { kind: 'not-allowed', runtime: 'r', library: 'rfits', package: 'lme4' },
        { kind: 'version', runtime: 'r', package: 'R', version: '>= 4.7', workspace: '4.6.0' },
        { kind: 'version', runtime: 'r', package: 'nlme', version: '>= 9.0', workspace: '3.1-171' },
      ],
    });
    await render(sources);
    await addSource();
    await click(byTestId('source-choose-folder'));
    await click(byTestId('source-add'));

    expect(byTestId('source-preview')!.textContent).toContain(
      "Its environment differs from the workspace's"
    );
    expect(
      [...document.querySelectorAll('[data-testid="source-difference"]')].map(
        (line) => line.textContent
      )
    ).toEqual([
      "Its R library rplots declares dplyr and ggplot2, which dagboard.ai's R environment doesn't hold.",
      "Its R library rfits declares lme4, which dagboard.ai's R environment doesn't hold.",
      'R packages at other versions: R >= 4.7 (here 4.6.0) and nlme >= 9.0 (here 3.1-171).',
    ]);
    await click(byTestId('source-add-anyway'));
    expect(sources.add.mock.calls).toEqual([
      [{ kind: 'folder', folder: HANDLE, acceptDifferences: true }],
    ]);
  });

  it("names each floor the environment doesn't meet, and where an R library's DESCRIPTION disagrees with renv.json", async () => {
    const sources = fakeSources();
    sources.preview.mockResolvedValue({
      title: 'Rates',
      library: 'rates',
      access: 'read-only',
      blocked: true,
      differences: [
        { kind: 'floor', runtime: 'python', package: 'python', floor: '>=3.99', version: '3.14.2' },
        { kind: 'floor', runtime: 'python', package: 'pandas', floor: '>=3.1', version: '3.0.2' },
        { kind: 'floor', runtime: 'r', package: 'survival', floor: '>=9.0', version: '3.8-12', library: 'rrates' },
        { kind: 'mismatch', runtime: 'r', library: 'rrates', file: 'settings.json', declared: '1.1.0', described: '1.0.0' },
        { kind: 'mismatch', runtime: 'r', library: 'rrates', file: 'renv.json', declared: '>=4.4' },
        { kind: 'mismatch', runtime: 'r', library: 'rrates', file: 'renv.json', package: 'MASS', declared: '*', described: '>=7.3' },
      ],
    });
    await render(sources);
    await addSource();
    await click(byTestId('source-choose-folder'));
    await click(byTestId('source-add'));

    expect(
      [...document.querySelectorAll('[data-testid="source-difference"]')].map(
        (line) => line.textContent
      )
    ).toEqual([
      "Its library needs Python >=3.99, and dagboard.ai's Python environment has 3.14.2.",
      "Its library needs pandas >=3.1, and dagboard.ai's Python environment has 3.0.2.",
      "Its R library rrates needs survival >=9.0, and dagboard.ai's R environment has 3.8-12.",
      "Its R library rrates's DESCRIPTION and settings.json disagree on its version: 1.0.0 and 1.1.0.",
      "Its R library rrates's DESCRIPTION and renv.json disagree on R: none and >=4.4.",
      "Its R library rrates's DESCRIPTION and renv.json disagree on MASS: >=7.3 and any version.",
    ]);
    expect(byTestId('source-fixes')).toBeNull();
    await click(byTestId('source-add-anyway'));
    expect(sources.add.mock.calls).toEqual([
      [{ kind: 'folder', folder: HANDLE, acceptDifferences: true }],
    ]);
  });

  it("offers the packages the workspace's pyenv.json lacks, even where nothing differs, and adds those the user keeps", async () => {
    const sources = fakeSources();
    sources.preview.mockResolvedValue({
      title: 'Models',
      library: 'models',
      access: 'read-only',
      blocked: false,
      differences: [],
      fixes: [
        { package: 'scipy', version: '>=1.14' },
        { package: 'statsmodels', version: '*' },
      ],
    });
    await render(sources);
    await addSource();
    await click(byTestId('source-choose-folder'));
    await click(byTestId('source-add'));

    expect(sources.add).not.toHaveBeenCalled();
    expect(byTestId('source-preview')!.getAttribute('aria-label')).toBe(
      "Its library declares packages this workspace's pyenv.json lacks"
    );
    expect(byTestId('source-difference')).toBeNull();
    expect(byTestId('source-anyway-text')).toBeNull();
    const fixes = [
      ...document.querySelectorAll<HTMLInputElement>(
        '[data-testid="source-fix"]'
      ),
    ];
    expect(
      fixes.map((fix) => [fix.checked, fix.closest('.mantine-Checkbox-root')!.textContent])
    ).toEqual([
      [true, "Add scipy >=1.14 to this workspace's pyenv.json"],
      [true, "Add statsmodels to this workspace's pyenv.json"],
    ]);
    await click(fixes[1]!);
    expect(byTestId('source-add-anyway')!.textContent).toBe('Add source');
    await click(byTestId('source-add-anyway'));
    expect(sources.add.mock.calls).toEqual([
      [{ kind: 'folder', folder: HANDLE, addPackages: ['scipy'] }],
    ]);
  });

  it("says a browser without a folder picker can't add a source", async () => {
    const { pickFolder: _, allowFolder: __, ...sources } = fakeSources();
    await render(sources);
    await addSource();
    expect(byTestId('no-source-kinds')!.textContent).toBe(
      "This browser can't pick folders. Use Chrome or Edge on a computer to add a source."
    );
  });

  it("offers only the kinds the backend can add, and says so when it can't add any", async () => {
    await render(fakeSources([WORKSPACE], []));
    await addSource();
    expect(byTestId('no-source-kinds')!.textContent).toBe(
      "Sources can't be added here yet."
    );
    expect(byTestId('source-choose-folder')).toBeNull();
  });

  it('offers the git hosts, then a folder, as Storage does', async () => {
    await render(fakeSources([WORKSPACE], ['folder', 'git']));
    await addSource();

    expect(await places()).toEqual([
      'GitHub',
      'GitLab',
      'Folder on this device',
    ]);
    expect(byTestId<HTMLInputElement>('source-place')!.value).toBe('GitHub');
    expect(byTestId('source-place-text')!.textContent).toContain(
      'A public repo on GitHub, or a private one with your token.'
    );
  });

  it('adds a repo at a ref, named by its URI, on the host picked', async () => {
    const sources = fakeSources([WORKSPACE], ['folder', 'git']);
    await render(sources);
    await addSource();

    expect(byTestId('source-name')).toBeNull();
    expect(byTestId<HTMLButtonElement>('source-add')!.disabled).toBe(true);
    // The repo is needed, as the field says before the user tries
    expect(byTestId<HTMLInputElement>('source-repo')!.required).toBe(true);
    expect(byTestId<HTMLInputElement>('source-ref')!.required).toBe(false);

    await type(byTestId<HTMLInputElement>('source-repo')!, 'not a repo');
    expect(document.body.textContent).toContain(
      "That's not a GitHub repo URL. Paste one such as https://github.com/you/dagboards."
    );
    // A repo on another host than the one picked
    await type(
      byTestId<HTMLInputElement>('source-repo')!,
      'https://gitlab.com/acme/rates'
    );
    expect(document.body.textContent).toContain(
      "That's not a GitHub repo URL"
    );
    expect(byTestId<HTMLButtonElement>('source-add')!.disabled).toBe(true);
    await type(
      byTestId<HTMLInputElement>('source-repo')!,
      'https://github.com/acme/rates/tree/v1'
    );
    expect(document.body.textContent).toContain('The URL names v1.');
    expect(byTestId<HTMLInputElement>('source-title')!.placeholder).toBe(
      'acme/rates'
    );
    await type(byTestId<HTMLInputElement>('source-ref')!, 'a..b');
    expect(document.body.textContent).toContain(
      "That's not a branch, tag or commit name."
    );
    expect(byTestId<HTMLButtonElement>('source-add')!.disabled).toBe(true);
    await type(byTestId<HTMLInputElement>('source-ref')!, 'main');
    await click(byTestId('source-add'));

    expect(sources.add.mock.calls).toEqual([
      [
        {
          kind: 'git',
          repo: 'https://github.com/acme/rates',
          ref: 'main',
        },
      ],
    ]);
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'settings',
      section: 'sources',
    });
  });

  it("adds a private repo, keeping the token pasted for that repo alone before the source, which the request never holds", async () => {
    const sources = fakeSources([WORKSPACE], ['git']);
    const order: string[] = [];
    sources.add.mockImplementation(async (request) => {
      order.push('add');
      return { ...REPO, ...request } as Source;
    });
    const hostTokens = {
      status: vi.fn(async () => ({ set: false, remember: true })),
      set: vi.fn(async () => ({ set: true, remember: true })),
      clear: vi.fn(async () => {}),
      setSource: vi.fn(async () => {
        order.push('setSource');
      }),
    };
    await render(sources, undefined, { hostTokens });
    await addSource();

    await pickPlace('GitLab');
    expect(byTestId<HTMLInputElement>('source-repo')!.placeholder).toBe(
      'https://gitlab.com/you/dagboards'
    );
    await type(
      byTestId<HTMLInputElement>('source-repo')!,
      'https://gitlab.com/team/research/rates'
    );
    expect(byTestId('host-token')).toBeNull();
    await click(byTestId('source-private'));
    expect(document.body.textContent).toContain(
      'A token with the read_api scope that can read this project'
    );
    expect(document.body.textContent).toContain(
      'goes only to gitlab.com, with each read of the repo'
    );
    await click(byTestId('host-token-how'));
    expect(
      [...byTestId('host-token-guide')!.querySelectorAll('li')]
        .map((item) => item.textContent)
        .slice(1, 3)
    ).toEqual([
      'Role: Reporter or higher.',
      "Scopes: read_api, since the app reads the project through GitLab's API.",
    ]);
    expect(byTestId('host-token-guide')!.textContent).toContain(
      "the app only reads the repo through GitLab's API."
    );
    await type(byTestId<HTMLInputElement>('host-token')!, 'gitlab-token');
    await click(byTestId('source-add'));

    // The host's token, which the workspace's syncs and pushes send, stays as it was
    expect(hostTokens.set).not.toHaveBeenCalled();
    expect(hostTokens.setSource).toHaveBeenCalledWith(
      { host: 'gitlab.com', path: 'team/research/rates' },
      'gitlab-token'
    );
    expect(order).toEqual(['setSource', 'add']);
    expect(sources.add.mock.calls).toEqual([
      [
        {
          kind: 'git',
          repo: 'https://gitlab.com/team/research/rates',
        },
      ],
    ]);
  });

  it("says a private repo is read with the host's token when none is pasted, which the field doesn't offer to replace or remove", async () => {
    const sources = fakeSources([WORKSPACE], ['git']);
    sources.add.mockImplementation(
      async (request) => ({ ...REPO, ...request }) as Source
    );
    const hostTokens = {
      status: vi.fn(async () => ({ set: true, remember: true })),
      set: vi.fn(async () => ({ set: true, remember: true })),
      clear: vi.fn(async () => {}),
      setSource: vi.fn(async () => {}),
    };
    await render(sources, undefined, { hostTokens });
    await addSource();

    await pickPlace('GitHub');
    await type(
      byTestId<HTMLInputElement>('source-repo')!,
      'https://github.com/acme/secret'
    );
    await click(byTestId('source-private'));
    expect(byTestId('source-host-token')!.textContent).toBe(
      'Leave it empty to read the repo with the GitHub token the app keeps for syncs and pushes.'
    );
    expect(byTestId<HTMLInputElement>('host-token')!.placeholder).toBe(
      'Paste your GitHub token'
    );
    expect(document.body.textContent).not.toContain('Remove token');
    await click(byTestId('source-add'));

    expect(hostTokens.setSource).not.toHaveBeenCalled();
    expect(hostTokens.set).not.toHaveBeenCalled();
    expect(hostTokens.clear).not.toHaveBeenCalled();
    expect(sources.add.mock.calls).toEqual([
      [{ kind: 'git', repo: 'https://github.com/acme/secret' }],
    ]);
  });

  it('offers git servers, by URL and on this device, where the backend reads them', async () => {
    await render(
      { ...fakeSources([WORKSPACE], ['folder', 'git']), gitServers: true }
    );
    await addSource();

    expect(await places()).toEqual([
      'GitHub',
      'GitLab',
      'Git server by URL',
      'Git server on this device',
      'Folder on this device',
    ]);
    await pickPlace('Git server by URL');
    expect(byTestId('source-place-text')!.textContent).toContain(
      'A repo on a git server that speaks git over HTTP'
    );
    await type(
      byTestId<HTMLInputElement>('source-repo')!,
      'http://git.example.com/acme/rates.git'
    );
    expect(document.body.textContent).toContain(
      "That's not a repo's https URL."
    );
    expect(byTestId<HTMLButtonElement>('source-add')!.disabled).toBe(true);
  });

  it('adds a repo on a git server on this device under a name, keeping its token before the source', async () => {
    const sources = {
      ...fakeSources([WORKSPACE], ['git']),
      gitServers: true,
    };
    const order: string[] = [];
    sources.add.mockImplementation(async (request) => {
      order.push('add');
      return { ...REPO, ...request } as Source;
    });
    const hostTokens = {
      status: vi.fn(async () => ({ set: false, remember: true })),
      set: vi.fn(async () => {
        order.push('set');
        return { set: true, remember: true };
      }),
      clear: vi.fn(async () => {}),
    };
    await render(sources, undefined, { hostTokens });
    await addSource();

    await pickPlace('Git server on this device');
    await type(
      byTestId<HTMLInputElement>('source-repo')!,
      'http://192.168.1.20:3000/ada/rates.git'
    );
    expect(document.body.textContent).toContain(
      "That's not a repo URL on this device."
    );
    await type(
      byTestId<HTMLInputElement>('source-repo')!,
      'http://localhost:3000/ada/rates.git'
    );
    // The field says whether the window keeps the server's token already
    await settle();
    expect(byTestId<HTMLInputElement>('source-title')!.placeholder).toBe(
      'ada/rates'
    );
    expect(document.body.textContent).toContain(
      'An access token that can read this repo, or user:password.'
    );
    await type(byTestId<HTMLInputElement>('source-ref')!, 'v1.0.0');
    await type(byTestId<HTMLInputElement>('host-token')!, 'server-token');
    await type(byTestId<HTMLInputElement>('source-name')!, 'rates');
    await click(byTestId('source-add'));

    expect(hostTokens.set).toHaveBeenCalledWith('http://localhost:3000', {
      token: 'server-token',
    });
    expect(order).toEqual(['set', 'add']);
    expect(sources.add.mock.calls).toEqual([
      [
        {
          kind: 'git',
          repo: 'http://localhost:3000/ada/rates.git',
          ref: 'v1.0.0',
          name: 'rates',
        },
      ],
    ]);
  });

  it('connects GitLab with one click to read a private repo, asking to read only, in place of a token pasted', async () => {
    const sources = fakeSources([WORKSPACE], ['git']);
    sources.add.mockImplementation(
      async (request) => ({ ...REPO, ...request }) as Source
    );
    const hostTokens = {
      status: vi.fn(async () => ({ set: false, remember: true })),
      set: vi.fn(async () => ({ set: true, remember: true })),
      clear: vi.fn(async () => {}),
      signIns: [{ host: 'gitlab.com' as const }],
      signIn: vi.fn(async () => ({
        set: true,
        remember: true,
        connected: 'read' as const,
      })),
    };
    await render(sources, undefined, { hostTokens });
    await addSource();
    await pickPlace('GitLab');
    await type(
      byTestId<HTMLInputElement>('source-repo')!,
      'https://gitlab.com/team/research/rates'
    );
    await click(byTestId('source-private'));
    expect(byTestId('host-connect')?.textContent).toContain(
      'or paste a token below.'
    );
    await type(byTestId<HTMLInputElement>('host-token')!, 'gitlab-token');
    await click(button('Connect GitLab'));

    expect(hostTokens.signIn).toHaveBeenCalledWith('gitlab.com', 'read');
    expect(byTestId('host-connected')?.textContent).toContain(
      'Connected to GitLab.'
    );
    expect(byTestId('host-token')).toBeNull();
    await click(byTestId('source-add'));
    // The sign-in's token is the window's already, so the pasted one is dropped
    expect(hostTokens.set).not.toHaveBeenCalled();
    expect(sources.add).toHaveBeenCalledWith({
      kind: 'git',
      repo: 'https://gitlab.com/team/research/rates',
    });
  });

  it('offers a repo in a browser without a folder picker', async () => {
    const { pickFolder: _, allowFolder: __, ...sources } = fakeSources(
      [WORKSPACE],
      ['folder', 'git']
    );
    await render(sources);
    await addSource();
    expect(byTestId('no-source-kinds')).toBeNull();
    expect(byTestId('source-repo')).toBeTruthy();
  });
});

describe("Add a source's cloud drives", () => {
  const DRIVES = [
    { id: 'google-drive' as const, name: 'Google Drive', picker: true },
    { id: 'dropbox' as const, name: 'Dropbox', picker: false },
  ];
  const signedOut = () =>
    new Response(
      JSON.stringify({ code: Code.UNAUTHENTICATED, message: 'Sign in' }),
      { status: 401 }
    );

  /** A backend with the two drives, whose folder list wants a sign-in first, and whose picker gives a folder shared with the user, at the drive picked. */
  async function renderDrives(sources: FakeSources, drive: string) {
    const ports = {
      sources: {
        drives: DRIVES,
        pickDrive: vi.fn(async () => ({ id: 'f2', name: 'Shared rates' })),
      },
      storage: {
        signInDrive: vi.fn(async () => true),
        driveFolders: vi
          .fn()
          .mockRejectedValueOnce(signedOut())
          .mockResolvedValue([{ id: 'f1', name: 'rates' }]),
      },
    };
    await render(sources, undefined, ports);
    await addSource();
    await pickPlace(drive);
    return ports;
  }

  it("adds a folder from the app's folder in a drive, once the user signs in there", async () => {
    const sources = fakeSources([WORKSPACE], ['folder', 'cloud', 'git']);
    const ports = await renderDrives(sources, 'Dropbox');

    expect(await places()).toEqual([
      'GitHub',
      'GitLab',
      'Google Drive',
      'Dropbox',
      'Folder on this device',
    ]);
    expect(byTestId<HTMLButtonElement>('source-add')!.disabled).toBe(true);
    expect(document.body.textContent).toContain(
      'Sign in to Dropbox to add a folder from it.'
    );
    await click(byTestId('drive-signIn'));
    expect(ports.storage.signInDrive).toHaveBeenCalledWith('dropbox');
    // Dropbox has no picker of its own
    expect(byTestId('drive-pick')).toBeNull();
    await click(byTestId('drive-folder'));
    expect(byTestId('source-drive-folder')!.textContent).toBe(
      'rates in Dropbox'
    );
    expect(byTestId<HTMLInputElement>('source-title')!.placeholder).toBe(
      'rates'
    );
    await click(byTestId('source-add'));

    expect(sources.add.mock.calls).toEqual([
      [
        {
          kind: 'cloud',
          drive: { drive: 'dropbox', id: 'f1', name: 'rates' },
        },
      ],
    ]);
  });

  it("adds a folder picked in the drive's picker, which the backend finds read-only, since it may be someone else's", async () => {
    const sources = fakeSources([WORKSPACE], ['cloud']);
    sources.add.mockImplementationOnce(async (request) => {
      const added: Source = {
        ...RATES,
        namespace: 'shared',
        kind: 'cloud',
        access: 'read-only',
        untrusted: true,
        status: { writable: false },
      };
      sources.list.mockResolvedValue({
        sources: [WORKSPACE, added],
        kinds: ['cloud'],
      });
      expect(request).not.toHaveProperty('access');
      return added;
    });
    const ports = await renderDrives(sources, 'Google Drive');

    await click(byTestId('drive-signIn'));
    await click(byTestId('drive-pick'));
    expect(ports.sources.pickDrive).toHaveBeenCalledWith(
      'google-drive',
      undefined
    );
    expect(byTestId('source-drive-folder')!.textContent).toBe(
      'Shared rates in Google Drive'
    );
    await click(byTestId('source-add'));

    expect(sources.add.mock.calls).toEqual([
      [
        {
          kind: 'cloud',
          drive: { drive: 'google-drive', id: 'f2', name: 'Shared rates' },
        },
      ],
    ]);
    expect(access('shared')).toBe('Read-only');
  });

  it("keeps the focus on what takes the place of Sign in, a folder's Open and Choose another…, and names each Open's folder", async () => {
    // Google Drive comes first, and its folder list asks for the sign-in
    await renderDrives(fakeSources([WORKSPACE], ['cloud']), 'Google Drive');
    const pressed = async (id: string) => {
      const pressing = byTestId(id)!;
      pressing.focus();
      await click(pressing);
    };

    // Signed in, the folders take the button's place, and the first one's Open the focus
    await pressed('drive-signIn');
    const opens = [
      ...document.querySelectorAll<HTMLElement>('[data-testid="drive-folder"]'),
    ];
    expect(document.activeElement).toBe(opens[0]);
    expect(
      opens.map(
        (open) =>
          document.getElementById(open.getAttribute('aria-describedby')!)
            ?.textContent
      )
    ).toEqual(['rates']);

    // The folder chosen takes the list's place, with Choose another…
    await pressed('drive-folder');
    expect(document.activeElement).toBe(byTestId('source-choose-drive-folder'));

    // And the list comes back in its place, with the focus on its first folder
    await pressed('source-choose-drive-folder');
    expect(document.activeElement).toBe(byTestId('drive-folder'));
  });

  it('chooses another folder, and another drive', async () => {
    // Google Drive comes first, and its folder list asked for the sign-in
    await renderDrives(fakeSources([WORKSPACE], ['cloud']), 'Dropbox');
    await click(byTestId('drive-folder'));

    await click(byTestId('source-choose-drive-folder'));
    expect(byTestId<HTMLButtonElement>('source-add')!.disabled).toBe(true);
    expect(byTestId('drive-folders-dropbox')).toBeTruthy();
    await pickPlace('Google Drive');
    expect(byTestId('drive-folders-google-drive')).toBeTruthy();
    expect(byTestId('drive-folders-dropbox')).toBeNull();
  });
});

describe('Check for updates', () => {
  async function checkRepo(sources: FakeSources) {
    await render(sources);
    await openSources();
    await openRow(REPO.namespace);
    await click(
      row(REPO.namespace).querySelector('[data-testid="source-check-updates"]')
    );
    for (let i = 0; i < 20 && document.querySelector('[data-section]'); i++) {
      await settle();
    }
  }

  it("reviews a git source's newer commit, file by file, and reads it once the user trusts it", async () => {
    const sources = fakeSources([WORKSPACE, REPO]);
    await checkRepo(sources);

    expect(sources.reviewUpdate).toHaveBeenCalledWith(REPO.namespace);
    expect(document.querySelector('.mantine-Modal-title')?.textContent).toBe(
      'Review and trust acme/rates'
    );
    expect(document.body.textContent).toContain(
      'What changed in acme/rates from commit aaaaaaa, the version in use, to commit bbbbbbb.'
    );
    expect(
      [...document.querySelectorAll('[data-testid="trust-file"]')].map(
        (f) => f.textContent
      )
    ).toEqual([
      'rates/fx/convert.pychanged',
      'rates/fx/invert.pynew',
      'dagboards/FX.dgbchanged',
    ]);
    // The changed brick first, as its diff
    expect(byTestId('trust-code')!.textContent).toBe(
      '-    return x\n+    return x * rate()\n'
    );
    expect(byTestId('update-commits')!.textContent).toBe(
      'Its 2 commits, oldest firstInvert ratesFaster FX'
    );
    expect(byTestId('update-other-files')!.textContent).toBe(
      'It also changes the data files data/fx.csv.' +
        'It also changes pyproject.toml, which says what the source holds.' +
        'It leaves out the data files data/big.csv, which are over the size limit for a source.'
    );

    await click(button('Trust and update'));
    expect(sources.applyUpdate).toHaveBeenCalledWith({
      namespace: REPO.namespace,
      version: SECOND,
    });
    // The new commit is trusted for the workspace's dagboards too, and with none at another
    // commit of the library, nothing more is asked
    expect(sources.trustGitVersion).toHaveBeenCalledWith({
      repo: REPO.namespace,
      commit: SECOND,
    });
    expect(sources.checkLibraryUpdate).toHaveBeenCalledWith({
      repo: REPO.namespace,
      to: SECOND,
    });
    expect(sources.applyLibraryUpdate).not.toHaveBeenCalled();
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'settings',
      section: 'sources',
    });
    for (let i = 0; i < 50 && !document.querySelector('[data-section]'); i++) {
      await settle();
    }
    expect(
      row(REPO.namespace).querySelector('[data-testid="source-version"]')
        ?.textContent
    ).toBe('commit bbbbbbb');
  });

  it('lists the dagboards it would put out of sync with their Logic Bricks, and none when it puts none', async () => {
    const sources = fakeSources([WORKSPACE, REPO]);
    sources.reviewUpdate.mockResolvedValueOnce({
      ...REVIEW,
      outOfSync: [
        { id: 'FX', bricks: ['_private/fx.convert', '_private/fx.old'] },
        { id: 'Rates', bricks: ['_private/fx.convert'] },
      ],
    });
    await checkRepo(sources);
    expect(byTestId('update-out-of-sync')!.textContent).toBe(
      'It would put 2 dagboards out of sync' +
        'It removes Logic Bricks they use, or changes their inputs or outputs. After the update, their nodes say what to fix.' +
        'FX: fx.convert, fx.old' +
        'Rates: fx.convert'
    );

    // REVIEW has none
    await click(button('Cancel'));
    await checkRepo(sources);
    expect(byTestId('update-out-of-sync')).toBeNull();
  });

  it("marks the files the user's saves not pushed yet change too as kept, with the diff from the user's version, and says the workspace keeps them", async () => {
    const sources = fakeSources([WORKSPACE, REPO]);
    sources.reviewUpdate.mockResolvedValueOnce({
      ...REVIEW,
      files: REVIEW.files.map((file) =>
        file.path === 'dagboards/FX.dgb'
          ? { ...file, diff: '-my FX\n+new FX\n', kept: true }
          : file
      ),
    });
    await checkRepo(sources);

    expect(document.body.textContent).toContain(
      'What changed in acme/rates from commit aaaaaaa, the version in use, to commit bbbbbbb. Your workspace keeps your version of each file you changed too.'
    );
    const files = [
      ...document.querySelectorAll<HTMLElement>('[data-testid="trust-file"]'),
    ];
    expect(files.map((f) => f.textContent)).toEqual([
      'rates/fx/convert.pychanged',
      'rates/fx/invert.pynew',
      'dagboards/FX.dgbkept yours',
    ]);
    await click(files[2]!);
    expect(byTestId('trust-code')!.textContent).toBe('-my FX\n+new FX\n');
    expect(byTestId('trust-note')!.textContent).toBe(
      "You changed it too since you trusted the source, so your workspace keeps your version. This is how the source's differs from yours."
    );
  });

  it('says when a source has nothing new', async () => {
    const sources = fakeSources([WORKSPACE, REPO]);
    sources.reviewUpdate.mockResolvedValueOnce({
      ...REVIEW,
      to: FIRST,
      commits: [],
      files: [],
      skipped: [],
    });
    await checkRepo(sources);

    expect(byTestId('source-current')!.textContent).toBe(
      'Nothing new: acme/rates is at its newest, commit aaaaaaa.'
    );
    await click(button('OK'));
    expect(sources.applyUpdate).not.toHaveBeenCalled();
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'settings',
      section: 'sources',
    });
  });

  it("reads again once the source couldn't be read, and says why an update wasn't read", async () => {
    const sources = fakeSources([WORKSPACE, REPO]);
    sources.reviewUpdate.mockRejectedValueOnce(
      new Error('GitHub answered 503')
    );
    sources.applyUpdate.mockRejectedValueOnce(
      new Error("The app can't read acme/rates at bbbbbbb")
    );
    await checkRepo(sources);

    expect(document.body.textContent).toContain("Couldn't read acme/rates");
    expect(document.body.textContent).toContain('GitHub answered 503');
    await click(byTestId('source-retry'));
    expect(sources.reviewUpdate).toHaveBeenCalledTimes(2);

    await click(button('Trust and update'));
    expect(document.body.textContent).toContain("It wasn't trusted");
    expect(document.body.textContent).toContain(
      "The app can't read acme/rates at bbbbbbb"
    );
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'reviewSourceUpdate',
      namespace: REPO.namespace,
    });
  });

  it('says what it reads and what it found as status messages, and keeps the focus in the dialog on Try again', async () => {
    const sources = fakeSources([WORKSPACE, REPO]);
    sources.reviewUpdate.mockRejectedValueOnce(
      new Error('GitHub answered 503')
    );
    let found!: (review: SourceUpdateReview) => void;
    sources.reviewUpdate.mockImplementationOnce(
      () => new Promise((resolve) => (found = resolve))
    );
    await checkRepo(sources);

    const retry = byTestId('source-retry')!;
    retry.focus();
    await click(retry);
    // Try again goes while it reads, so the focus waits on what it's doing, which is said
    const status = byTestId('source-update-status')!;
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent).toBe('Reading what acme/rates has now…');
    expect(document.activeElement).toBe(status);

    await act(async () =>
      found({ ...REVIEW, to: FIRST, commits: [], files: [], skipped: [] })
    );
    await settle();
    expect(byTestId('source-update-status')!.textContent).toBe(
      'Nothing new: acme/rates is at its newest, commit aaaaaaa.'
    );
    expect(document.activeElement).toBe(button('OK'));
  });

  it('reviews a version that is no commit, with no commits', async () => {
    const sources = fakeSources([
      WORKSPACE,
      { ...REPO, status: { writable: false, version: 'sha256-one' } },
    ]);
    sources.reviewUpdate.mockResolvedValueOnce({
      ...REVIEW,
      from: 'sha256-one',
      to: 'sha256-two',
      commits: [],
    });
    await checkRepo(sources);

    expect(document.body.textContent).toContain(
      'What changed in acme/rates since the version in use.'
    );
    expect(byTestId('update-commits')).toBeNull();
  });
});

describe("a git library's update across the workspace", () => {
  /** Checks REPO for updates and trusts its newer commit, then waits for the update to end. */
  async function trustUpdate(sources: FakeSources) {
    await render(sources);
    await openSources();
    await openRow(REPO.namespace);
    await click(
      row(REPO.namespace).querySelector('[data-testid="source-check-updates"]')
    );
    for (let i = 0; i < 20 && !button('Trust and update'); i++) {
      await settle();
    }
    await click(button('Trust and update'));
    for (
      let i = 0;
      i < 20 &&
      !byTestId('library-update-done') &&
      !byTestId('library-update-retry');
      i++
    ) {
      await settle();
    }
  }

  it('moves the dagboards that pass at once, and names those that need a choice, each to open', async () => {
    const sources = fakeSources([WORKSPACE, REPO]);
    sources.checkLibraryUpdate.mockResolvedValueOnce({
      repo: REPO.namespace,
      to: SECOND,
      dagboards: [
        { id: 'Cash', from: [FIRST], outcome: 'passes' },
        { id: 'FX', from: [FIRST], outcome: 'api', bricks: ['fx.old'] },
        { id: 'Prices', from: [FIRST], outcome: 'passes' },
        { id: 'Rates', from: [FIRST], outcome: 'differs', bricks: ['convert'] },
        { id: 'Risk', from: [FIRST], outcome: 'failed', message: 'no rate' },
      ],
    });
    await trustUpdate(sources);

    // Settings' dialog may still be closing beside it
    expect(
      [...document.querySelectorAll('.mantine-Modal-title')].map(
        (title) => title.textContent
      )
    ).toContain('Update github.com/acme/rates across your dagboards');
    expect(sources.applyLibraryUpdate).toHaveBeenCalledExactlyOnceWith({
      repo: REPO.namespace,
      to: SECOND,
      dagboards: ['Cash', 'Prices'],
    });
    const status = byTestId('library-update-status')!;
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent).toBe('2 dagboards updated, 3 need a choice.');
    const choices = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-testid="library-update-choice"]'
      ),
    ];
    expect(
      choices.map(({ dataset, textContent }) => [dataset.outcome, textContent])
    ).toEqual([
      [
        'api',
        'FXThe new version removes fx.old or changes its inputs or outputs: map its nodes with Replace brick….Open',
      ],
      ['differs', 'RatesDifferent results from convert.Open'],
      ['failed', "RiskCouldn't compute it: no rateOpen"],
    ]);

    // Open closes the dialog for the dagboard, which the user edits
    await click(choices[0]!.querySelector('[data-testid="library-update-open"]'));
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
  });

  it('updates none when none passes, and says each needs a choice', async () => {
    const sources = fakeSources([WORKSPACE, REPO]);
    sources.checkLibraryUpdate.mockResolvedValueOnce({
      repo: REPO.namespace,
      to: SECOND,
      dagboards: [
        {
          id: 'FX',
          from: [FIRST],
          outcome: 'differs',
          bricks: ['convert', 'invert'],
        },
      ],
    });
    await trustUpdate(sources);

    expect(sources.applyLibraryUpdate).not.toHaveBeenCalled();
    expect(byTestId('library-update-summary')!.textContent).toBe(
      '0 dagboards updated, 1 needs a choice.'
    );
    await click(byTestId('library-update-close'));
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'settings',
      section: 'sources',
    });
  });

  it("says why it couldn't update, and Try again checks again, keeping the focus in the dialog", async () => {
    const sources = fakeSources([WORKSPACE, REPO]);
    sources.checkLibraryUpdate.mockRejectedValueOnce(
      new Error('Review github.com/acme/rates at bbbbbbb and trust it first')
    );
    let checked!: (
      check: Awaited<ReturnType<FakeSources['checkLibraryUpdate']>>
    ) => void;
    sources.checkLibraryUpdate.mockImplementationOnce(
      () => new Promise((resolve) => (checked = resolve))
    );
    await trustUpdate(sources);

    expect(document.body.textContent).toContain(
      "Couldn't update github.com/acme/rates to commit bbbbbbb"
    );
    expect(document.body.textContent).toContain(
      'Review github.com/acme/rates at bbbbbbb and trust it first'
    );
    const retry = byTestId('library-update-retry')!;
    retry.focus();
    await click(retry);
    const status = byTestId('library-update-status')!;
    expect(status.textContent).toBe(
      'Checking your dagboards that use github.com/acme/rates at commit bbbbbbb…'
    );
    expect(document.activeElement).toBe(status);

    await act(async () =>
      checked({
        repo: REPO.namespace,
        to: SECOND,
        dagboards: [{ id: 'Cash', from: [FIRST], outcome: 'passes' }],
      })
    );
    await settle();
    expect(byTestId('library-update-summary')!.textContent).toBe(
      '1 dagboard updated.'
    );
    expect(document.activeElement).toBe(byTestId('library-update-close'));
  });

  it("from edit mode's banner, leaves the open dagboard out, says it moved in its unsaved changes, and closes back to it", async () => {
    const sources = fakeSources([WORKSPACE, REPO]);
    sources.checkLibraryUpdate.mockResolvedValueOnce({
      repo: REPO.namespace,
      to: SECOND,
      dagboards: [
        { id: 'Cash', from: [FIRST], outcome: 'passes' },
        { id: 'FX', from: [FIRST], outcome: 'api', bricks: ['fx.old'] },
      ],
    });
    await render(sources);
    act(() =>
      useOverlayStore.getState().setActiveOverlay({
        type: 'libraryUpdate',
        repo: REPO.namespace,
        to: SECOND,
        version: 'v1.1.0',
        editing: { dagboard: 'Prices' },
      })
    );
    for (let i = 0; i < 20 && !byTestId('library-update-done'); i++) {
      await settle();
    }

    expect(sources.checkLibraryUpdate).toHaveBeenCalledExactlyOnceWith({
      repo: REPO.namespace,
      to: SECOND,
      except: ['Prices'],
    });
    expect(sources.applyLibraryUpdate).toHaveBeenCalledExactlyOnceWith({
      repo: REPO.namespace,
      to: SECOND,
      dagboards: ['Cash'],
    });
    expect(byTestId('library-update-summary')!.textContent).toBe(
      '1 dagboard updated, 1 needs a choice.'
    );
    expect(byTestId('library-update-editing')!.textContent).toBe(
      'This dagboard uses v1.1.0 now, in its unsaved changes: save it to keep them.'
    );
    await click(byTestId('library-update-close'));
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
  });

  it("from edit mode's banner, goes back to the open dagboard at once when no other dagboard uses another commit", async () => {
    const sources = fakeSources([WORKSPACE, REPO]);
    sources.checkLibraryUpdate.mockResolvedValueOnce({
      repo: REPO.namespace,
      to: SECOND,
      dagboards: [],
    });
    await render(sources);
    act(() =>
      useOverlayStore.getState().setActiveOverlay({
        type: 'libraryUpdate',
        repo: REPO.namespace,
        to: SECOND,
        version: 'v1.1.0',
        editing: {},
      })
    );
    for (let i = 0; i < 20 && useOverlayStore.getState().activeOverlay; i++) {
      await settle();
    }
    expect(sources.checkLibraryUpdate).toHaveBeenCalledExactlyOnceWith({
      repo: REPO.namespace,
      to: SECOND,
    });
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
  });

  it("from Edit this brick, uses the user's fork across the other dagboards, leaving the open one out, in a fork's words", async () => {
    const FORK = 'e'.repeat(40);
    const sources = fakeSources([WORKSPACE, REPO]);
    sources.checkLibraryUpdate.mockResolvedValueOnce({
      repo: REPO.namespace,
      to: FORK,
      dagboards: [
        { id: 'Cash', from: [FIRST], outcome: 'passes' },
        { id: 'FX', from: [FIRST], outcome: 'differs', bricks: ['convert'] },
      ],
    });
    await render(sources);
    act(() =>
      useOverlayStore.getState().setActiveOverlay({
        type: 'libraryUpdate',
        repo: REPO.namespace,
        to: FORK,
        version: 'eeeeeee',
        fork: true,
        editing: { dagboard: 'Prices' },
      })
    );
    for (let i = 0; i < 20 && !byTestId('library-update-done'); i++) {
      await settle();
    }

    expect(sources.checkLibraryUpdate).toHaveBeenCalledExactlyOnceWith({
      repo: REPO.namespace,
      to: FORK,
      except: ['Prices'],
    });
    expect(sources.applyLibraryUpdate).toHaveBeenCalledExactlyOnceWith({
      repo: REPO.namespace,
      to: FORK,
      dagboards: ['Cash'],
    });
    expect(
      [...document.querySelectorAll('.mantine-Modal-title')].map(
        (title) => title.textContent
      )
    ).toContain('Use your change to github.com/acme/rates across your dagboards');
    expect(byTestId('library-update-summary')!.textContent).toBe(
      '1 dagboard updated, 1 needs a choice.'
    );
    expect(byTestId('library-update-editing')!.textContent).toBe(
      'This dagboard uses your change eeeeeee now, in its unsaved changes: save it to keep them.'
    );
    expect(byTestId('library-update-done')!.textContent).toContain(
      'Each was checked with your change eeeeeee, its Logic Bricks and then its results. Those that passed use it now; the others stay on the library as they were until you choose.'
    );
    await click(byTestId('library-update-close'));
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
  });

  it('leaves a source whose version is no commit to its own update', async () => {
    const sources = fakeSources([
      WORKSPACE,
      { ...REPO, status: { writable: false, version: 'sha256-one' } },
    ]);
    sources.reviewUpdate.mockResolvedValueOnce({
      ...REVIEW,
      from: 'sha256-one',
      to: 'sha256-two',
      commits: [],
    });
    await trustUpdate(sources);

    expect(sources.trustGitVersion).not.toHaveBeenCalled();
    expect(sources.checkLibraryUpdate).not.toHaveBeenCalled();
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'settings',
      section: 'sources',
    });
  });
});

describe("Settings' Previous versions", () => {
  const NOW_STATE = '0123456789abcdef';
  const EARLIER = 'fedcba9876543210';
  const OTHER = 'github.com/acme/other';
  const HISTORY = {
    versions: [
      {
        id: NOW_STATE,
        at: '2026-10-21T16:00:00.000Z',
        current: true,
        libraries: [{ repo: REPO.namespace, commit: SECOND, tag: 'v1.1.0' }],
      },
      {
        id: EARLIER,
        at: '2026-10-20T09:00:00.000Z',
        libraries: [
          { repo: OTHER, commit: FIRST },
          { repo: REPO.namespace, commit: FIRST, tag: 'v1.0.0' },
        ],
      },
    ],
  };
  const versionRows = () => [
    ...document.querySelectorAll<HTMLElement>('[data-testid="lock-version"]'),
  ];
  const section = () =>
    document.querySelector<HTMLElement>('[aria-label="Previous versions"]');
  const rollBackButton = (i: number) =>
    versionRows()[i]!.querySelector('[data-testid="lock-version-roll-back"]');

  it("isn't there for a backend that keeps no lock's history", async () => {
    await render({ ...fakeSources([WORKSPACE, REPO]), lockHistory: undefined });
    await openSources();
    expect(byTestId('workspace-sources')).not.toBeNull();
    expect(section()).toBeNull();
  });

  it("lists the lock's states, the latest first, each library's version, and Roll back on each but the one it's in", async () => {
    const sources = fakeSources([WORKSPACE, REPO]);
    sources.lockHistory.mockResolvedValue(HISTORY);
    await render(sources);
    await openSources();

    expect(section()).not.toBeNull();
    expect(
      versionRows().map(({ dataset }) => [dataset.version, dataset.current])
    ).toEqual([
      [NOW_STATE, 'true'],
      [EARLIER, undefined],
    ]);
    expect(
      versionRows().map(
        (r) =>
          r.querySelector('[data-testid="lock-version-libraries"]')?.textContent
      )
    ).toEqual([
      'github.com/acme/rates v1.1.0',
      'github.com/acme/other commit aaaaaaa, github.com/acme/rates v1.0.0',
    ]);
    expect(versionRows()[0]!.textContent).toContain(', now');
    expect(versionRows().map((_, i) => rollBackButton(i) !== null)).toEqual([
      false,
      true,
    ]);
  });

  it('says there are none yet before the dagboards use a git library', async () => {
    await render(fakeSources([WORKSPACE]));
    await openSources();
    expect(byTestId('lock-history-empty')?.textContent).toBe(
      'None yet: the versions show here once your dagboards use a git library.'
    );
  });

  it('rolls back each library whose version differs in turn, as an update across the dagboards, then goes back to Sources', async () => {
    const sources = fakeSources([WORKSPACE, REPO]);
    sources.lockHistory.mockResolvedValue(HISTORY);
    sources.rollBackLock.mockResolvedValueOnce({
      version: EARLIER,
      libraries: [
        { repo: REPO.namespace, to: FIRST, tag: 'v1.0.0' },
        { repo: OTHER, to: FIRST },
      ],
    });
    sources.checkLibraryUpdate.mockResolvedValueOnce({
      repo: REPO.namespace,
      to: FIRST,
      dagboards: [
        { id: 'Cash', from: [SECOND], outcome: 'passes' },
        { id: 'FX', from: [SECOND], outcome: 'api', bricks: ['fx.invert'] },
      ],
    });
    await render(sources);
    await openSources();
    await click(rollBackButton(1));
    for (let i = 0; i < 20 && !byTestId('library-update-done'); i++) {
      await settle();
    }

    expect(sources.rollBackLock).toHaveBeenCalledExactlyOnceWith({
      version: EARLIER,
    });
    expect(
      [...document.querySelectorAll('.mantine-Modal-title')].map(
        (title) => title.textContent
      )
    ).toContain(
      'Roll github.com/acme/rates back to v1.0.0 across your dagboards'
    );
    expect(sources.applyLibraryUpdate).toHaveBeenCalledExactlyOnceWith({
      repo: REPO.namespace,
      to: FIRST,
      dagboards: ['Cash'],
    });
    expect(byTestId('library-update-summary')!.textContent).toBe(
      '1 dagboard updated, 1 needs a choice.'
    );

    // On to the next library's rollback, which no dagboard needs, so it goes back to Sources
    await click(byTestId('library-update-close'));
    for (
      let i = 0;
      i < 20 && useOverlayStore.getState().activeOverlay?.type !== 'settings';
      i++
    ) {
      await settle();
    }
    expect(sources.checkLibraryUpdate).toHaveBeenLastCalledWith({
      repo: OTHER,
      to: FIRST,
    });
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'settings',
      section: 'sources',
    });
  });

  it("lists a state's forks, and a rollback moves the dagboards off the forks it names too", async () => {
    const FORK = 'e'.repeat(40);
    const sources = fakeSources([WORKSPACE, REPO]);
    sources.lockHistory.mockResolvedValue({
      versions: [
        { ...HISTORY.versions[0]!, forks: [{ repo: REPO.namespace, commit: FORK }] },
        HISTORY.versions[1]!,
      ],
    });
    sources.rollBackLock.mockResolvedValueOnce({
      version: EARLIER,
      libraries: [{ repo: REPO.namespace, to: FIRST, tag: 'v1.0.0', forks: [FORK] }],
    });
    sources.checkLibraryUpdate.mockResolvedValueOnce({
      repo: REPO.namespace,
      to: FIRST,
      dagboards: [{ id: 'Cash', from: [FORK], outcome: 'passes' }],
    });
    await render(sources);
    await openSources();
    expect(
      versionRows()[0]!.querySelector('[data-testid="lock-version-libraries"]')
        ?.textContent
    ).toBe('github.com/acme/rates v1.1.0, github.com/acme/rates, your change eeeeeee');

    await click(rollBackButton(1));
    for (let i = 0; i < 20 && !byTestId('library-update-done'); i++) {
      await settle();
    }
    expect(sources.checkLibraryUpdate).toHaveBeenCalledExactlyOnceWith({
      repo: REPO.namespace,
      to: FIRST,
      forks: [FORK],
    });
    expect(sources.applyLibraryUpdate).toHaveBeenCalledExactlyOnceWith({
      repo: REPO.namespace,
      to: FIRST,
      dagboards: ['Cash'],
      forks: [FORK],
    });
    expect(byTestId('library-update-summary')!.textContent).toBe(
      '1 dagboard updated.'
    );
  });

  it('says when the dagboards use those versions already, and why a rollback failed', async () => {
    const sources = fakeSources([WORKSPACE, REPO]);
    sources.lockHistory.mockResolvedValue(HISTORY);
    sources.rollBackLock.mockRejectedValueOnce(
      new Error('The history has no version fedcba9876543210')
    );
    await render(sources);
    await openSources();

    await click(rollBackButton(1));
    const failed = byTestId('lock-rollback-said')!;
    expect(failed.getAttribute('role')).toBe('alert');
    expect(failed.textContent).toBe(
      'The history has no version fedcba9876543210'
    );

    await click(rollBackButton(1));
    const said = byTestId('lock-rollback-said')!;
    expect(said.getAttribute('role')).toBe('status');
    expect(said.textContent).toBe('Your dagboards use these versions already.');
    expect(sources.checkLibraryUpdate).not.toHaveBeenCalled();
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'settings',
      section: 'sources',
    });
  });
});

const FX: Source = {
  ...RATES,
  namespace: 'github.com/acme/fx',
  kind: 'git',
  title: 'acme/fx',
  access: 'read-only',
  published: true,
  untrusted: true,
  status: { writable: false, version: 'a'.repeat(40) },
};

/** One of the app's default sources, which holds the samples: a git source a new workspace starts with. */
const SAMPLES_SOURCE: Source = {
  namespace: 'examples',
  kind: 'git',
  title: 'Samples',
  access: 'read-only',
  library: 'examples',
  libraries: ['examples', 'rexamples'],
  default: true,
  published: false,
  location: 'https://github.com/micro-quant/samples at v1.4.11',
  added: '2026-01-01T00:00:00Z',
  status: { writable: false, version: 'b'.repeat(40) },
  samples: [{ id: 'Roots', line: 'Square roots.' }, { id: 'Means' }],
};

describe("Environments' Python environment", () => {
  const OLDER: EnvironmentStatus = {
    pinned: 'py-2026.10',
    running: 'py-2026.10',
    current: 'py-2026.11',
    update: 'py-2026.11',
    needs: [
      { kind: 'library', name: 'rates', source: 'acme', release: 'py-2026.11' },
      { kind: 'dagboard', name: 'FX', release: 'py-2026.12' },
    ],
  };

  async function check() {
    await click(byTestId('environment-check'));
    for (let i = 0; i < 20 && !byTestId('environment-checked'); i++) {
      await settle();
    }
  }

  it('shows the release the workspace runs, in its own section after Sources, and offers no update when it runs the newest', async () => {
    await render(fakeSources());
    await openEnvironments();
    expect(
      [...document.querySelectorAll<HTMLElement>('[data-section]')].map(
        (link) => link.dataset.section
      )
    ).toEqual(['sources', 'environments', 'appearance']);
    expect(
      document.querySelector('[data-section="environments"]')?.textContent
    ).toBe('Environmentspy-2026.10');
    expect(byTestId('environment-release')!.textContent).toBe('py-2026.10');
    expect(byTestId('environment-update')).toBeNull();
    expect(byTestId('environment-check')).toBeNull();
  });

  it('reads the release again each time Settings opens, as after a restore that changed the lock', async () => {
    const sources = fakeSources();
    await render(sources);
    await openEnvironments();
    expect(byTestId('environment-release')!.textContent).toBe('py-2026.10');

    await act(async () => useOverlayStore.setState({ activeOverlay: null }));
    for (let i = 0; i < 50 && document.querySelector('[data-section]'); i++) {
      await settle();
    }
    sources.environment.mockResolvedValue({
      pinned: 'py-2000.01',
      running: 'py-2000.01',
      current: 'py-2026.10',
      update: 'py-2026.10',
      needs: [],
    });
    await openEnvironments();
    for (let i = 0; i < 20 && byTestId('environment-release')?.textContent !== 'py-2000.01'; i++) {
      await settle();
    }
    expect(byTestId('environment-release')!.textContent).toBe('py-2000.01');
    expect(byTestId('environment-check')).toBeTruthy();
  });

  it("says, as an alert, that it couldn't read the environment, and Try again reads it in place, keeping the focus in the group", async () => {
    // One read, as the test's failure needs, rather than the app's retries
    queryClient.setQueryDefaults(['workspace-environment'], { retry: false });
    try {
      const sources = fakeSources();
      const reading = sources.environment.getMockImplementation()!;
      let failing = true;
      sources.environment.mockImplementation(async () => {
        if (failing) throw new Error('offline');
        return reading();
      });
      await render(sources);
      await openEnvironments();

      const alert = () =>
        byTestId('environment-failed')?.querySelector('[role="alert"]');
      expect(alert()?.textContent).toBe(
        "Couldn't read the workspace's Python environment."
      );
      expect(byTestId('workspace-environment')!.textContent).not.toContain(
        'Reopen Settings'
      );
      expect(byTestId('environment-release')).toBeNull();

      // A read that fails again says so again
      const first = alert();
      const retry = byTestId<HTMLButtonElement>('environment-failed-retry')!;
      retry.focus();
      await click(retry);
      await settle();
      expect(alert()?.textContent).toBe(
        "Couldn't read the workspace's Python environment."
      );
      expect(alert()).not.toBe(first);
      expect(document.activeElement).toBe(retry);

      failing = false;
      await click(retry);
      for (let i = 0; i < 20 && !byTestId('environment-release'); i++) {
        await settle();
      }
      expect(byTestId('environment-failed')).toBeNull();
      expect(byTestId('environment-release')!.textContent).toBe('py-2026.10');
      expect(document.activeElement).toBe(byTestId('workspace-environment'));
    } finally {
      queryClient.setQueryDefaults(['workspace-environment'], {});
    }
  });

  it('keeps Try again, with the focus, while it reads the environment again with retries, and after it fails again', async () => {
    // The app's retries, shortened, so the read again renders as pending between them
    queryClient.setQueryDefaults(['workspace-environment'], { retry: 1, retryDelay: 100 });
    try {
      const sources = fakeSources();
      const reading = sources.environment.getMockImplementation()!;
      let failing = true;
      sources.environment.mockImplementation(async () => {
        if (failing) throw new Error('offline');
        return reading();
      });
      await render(sources);
      await openEnvironments();
      for (let i = 0; i < 20 && !byTestId('environment-failed'); i++) {
        await settle();
      }
      const retry = byTestId<HTMLButtonElement>('environment-failed-retry')!;
      retry.focus();
      await click(retry);
      // Between the read and its retry
      expect(byTestId('environment-failed-retry')).toBe(retry);
      expect(document.activeElement).toBe(retry);
      for (let i = 0; i < 20 && sources.environment.mock.calls.length < 4; i++) {
        await settle();
      }
      await settle();
      expect(byTestId('environment-failed-retry')).toBe(retry);
      expect(document.activeElement).toBe(retry);

      failing = false;
      await click(retry);
      for (let i = 0; i < 20 && !byTestId('environment-release'); i++) {
        await settle();
      }
      expect(byTestId('environment-failed')).toBeNull();
      expect(document.activeElement).toBe(byTestId('workspace-environment'));
    } finally {
      queryClient.setQueryDefaults(['workspace-environment'], {});
    }
  });

  it("isn't there for a backend whose workspace pins none", async () => {
    const sources: Partial<FakeSources> = fakeSources();
    delete sources.environment;
    delete sources.checkEnvironment;
    delete sources.applyEnvironment;
    await render(sources);
    await openEnvironments();
    expect(byTestId('workspace-environment')).toBeNull();
    expect(document.querySelector('[data-section="environments"]')).toBeNull();
  });

  it('says what needs a newer release, recomputes the dagboards on the update, and moves the lock only once the user confirms', async () => {
    const sources = fakeSources();
    sources.environment.mockResolvedValue(OLDER);
    sources.checkEnvironment.mockResolvedValue({
      release: 'py-2026.11',
      from: 'py-2026.10',
      dagboards: [
        { id: 'FX', outcome: 'differs', bricks: ['fx.convert', 'fx.invert'] },
        { id: 'Rates', outcome: 'same' },
        { id: 'Broken', outcome: 'failed', message: 'No module named scipy' },
        { id: 'New', outcome: 'unsaved' },
      ],
    });
    await render(sources);
    await openEnvironments();
    expect(byTestId('environment-update')!.textContent).toBe(
      'Environment update available: py-2026.11. Check recomputes your dagboards on it first.'
    );
    expect(
      [...document.querySelectorAll('[data-testid="environment-need"]')].map(
        (need) => need.textContent
      )
    ).toEqual([
      'Library rates needs py-2026.11. Update the environment to run it as it was made.',
      'Dagboard FX was made on py-2026.12. Reload when the app offers a newer release.',
    ]);

    await check();
    expect(sources.checkEnvironment).toHaveBeenCalledWith('py-2026.11');
    expect(
      [
        ...document.querySelectorAll<HTMLElement>(
          '[data-testid="environment-dagboard"]'
        ),
      ].map((dagboard) => [dagboard.dataset.outcome, dagboard.textContent])
    ).toEqual([
      ['differs', 'FXDifferent results from fx.convert and fx.invert.'],
      ['same', 'RatesSame results.'],
      ['failed', "BrokenCouldn't compute it: No module named scipy"],
      ['unsaved', 'NewIt computed, with no saved results to compare.'],
    ]);

    // Cancel keeps the lock
    await click(button('Cancel'));
    expect(sources.applyEnvironment).not.toHaveBeenCalled();
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'settings',
      section: 'environments',
    });
    for (let i = 0; i < 50 && !byTestId('environment-check'); i++) {
      await settle();
    }

    await check();
    sources.environment.mockResolvedValue({
      pinned: 'py-2026.11',
      running: 'py-2026.11',
      current: 'py-2026.11',
      needs: [],
    });
    await click(byTestId('environment-apply'));
    expect(sources.applyEnvironment).toHaveBeenCalledWith('py-2026.11');
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'settings',
      section: 'environments',
    });
    for (let i = 0; i < 50 && !byTestId('environment-release'); i++) {
      await settle();
    }
    expect(byTestId('environment-release')!.textContent).toBe('py-2026.11');
    expect(byTestId('environment-check')).toBeNull();
  });

  it('says the update meets a need for a release between the pinned one and the update', async () => {
    const sources = fakeSources();
    sources.environment.mockResolvedValue({
      pinned: 'py-2026.10',
      running: 'py-2026.10',
      current: 'py-2026.12',
      update: 'py-2026.12',
      needs: [
        { kind: 'library', name: 'rates', source: 'acme', release: 'py-2026.11' },
        { kind: 'dagboard', name: 'FX', release: 'py-2026.12.1' },
      ],
    });
    await render(sources);
    await openEnvironments();
    expect(
      [...document.querySelectorAll('[data-testid="environment-need"]')].map(
        (need) => need.textContent
      )
    ).toEqual([
      'Library rates needs py-2026.11. Update the environment to run it as it was made.',
      'Dagboard FX was made on py-2026.12.1. Reload when the app offers a newer release.',
    ]);
  });

  it('says why a check failed, and checks again', async () => {
    const sources = fakeSources();
    sources.environment.mockResolvedValue(OLDER);
    sources.checkEnvironment.mockRejectedValueOnce(
      new Error("This app doesn't have Python environment py-2026.11")
    );
    await render(sources);
    await openEnvironments();
    await click(byTestId('environment-check'));
    expect(document.body.textContent).toContain(
      "This app doesn't have Python environment py-2026.11"
    );
    await click(byTestId('environment-retry'));
    for (let i = 0; i < 20 && !byTestId('environment-checked'); i++) {
      await settle();
    }
    expect(sources.checkEnvironment).toHaveBeenCalledTimes(2);
    expect(byTestId('environment-checked')!.textContent).toContain(
      'The workspace has no dagboards.'
    );
  });

  it('says the check as it runs and as it ends, from a status region there from the start', async () => {
    const sources = fakeSources();
    sources.environment.mockResolvedValue(OLDER);
    let finish = () => {};
    sources.checkEnvironment.mockImplementation(
      (release) =>
        new Promise((resolve) => {
          finish = () => resolve({ release, from: 'py-2026.10', dagboards: [] });
        })
    );
    await render(sources);
    await openEnvironments();
    await click(byTestId('environment-check'));
    const status = byTestId('environment-status')!;
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent).toBe('Recomputing your dagboards on py-2026.11…');

    await act(async () => finish());
    await settle();
    expect(byTestId('environment-status')).toBe(status);
    expect(status.textContent).toBe(
      'Your dagboards were recomputed on py-2026.11, and compared with their saved results from py-2026.10. Nothing changes until you update.'
    );
  });

  it('keeps the focus in the dialog while Try again checks again, and gives it to Update once it has', async () => {
    const sources = fakeSources();
    sources.environment.mockResolvedValue(OLDER);
    sources.checkEnvironment.mockRejectedValueOnce(new Error('The worker stopped'));
    await render(sources);
    await openEnvironments();
    await click(byTestId('environment-check'));
    expect(document.body.textContent).toContain('The worker stopped');

    let finish = () => {};
    sources.checkEnvironment.mockImplementationOnce(
      (release) =>
        new Promise((resolve) => {
          finish = () => resolve({ release, dagboards: [] });
        })
    );
    const retry = byTestId('environment-retry')!;
    act(() => retry.focus());
    await click(retry);
    expect(byTestId('environment-checking')).not.toBeNull();
    expect(document.activeElement).toBe(byTestId('environment-status'));

    await act(async () => finish());
    await settle();
    expect(document.activeElement).toBe(byTestId('environment-apply'));
  });

  it('keeps the update dialog open until the update is written, which Escape waits for', async () => {
    const sources = fakeSources();
    sources.environment.mockResolvedValue(OLDER);
    let finish = () => {};
    sources.applyEnvironment.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({
              pinned: 'py-2026.11',
              running: 'py-2026.11',
              current: 'py-2026.11',
              needs: [],
            });
        })
    );
    await render(sources);
    await openEnvironments();
    await check();
    await click(byTestId('environment-apply'));

    await tryToLeave(byTestId('environment-checked')!);

    await act(async () => finish());
    await settle();
    expect(byTestId('environment-checked')).toBeNull();
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'settings',
      section: 'environments',
    });
  });

  it("says, as an alert, why the update couldn't be written", async () => {
    const sources = fakeSources();
    sources.environment.mockResolvedValue(OLDER);
    sources.applyEnvironment.mockRejectedValueOnce(
      new Error('The lock could not be written')
    );
    await render(sources);
    await openEnvironments();
    await check();
    await click(byTestId('environment-apply'));
    await settle();
    expect(
      byTestId('environment-checked')!.querySelector('[role="alert"]')
        ?.textContent
    ).toBe('The lock could not be written');
  });

  it("says the browser's storage is full when the update can't be written, and keeps the dialog open", async () => {
    const sources = fakeSources();
    sources.environment.mockResolvedValue(OLDER);
    sources.checkEnvironment.mockResolvedValue({
      release: 'py-2026.11',
      from: 'py-2026.10',
      dagboards: [],
    });
    sources.applyEnvironment.mockRejectedValueOnce(
      errorResponse({
        code: Code.RESOURCE_EXHAUSTED,
        message: '',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
            reason: STORAGE_FULL,
            domain: BROWSER_STORAGE_ERROR_DOMAIN,
            metadata: {},
          },
        ],
      })
    );
    await render(sources);
    await openEnvironments();
    await check();
    await click(byTestId('environment-apply'));
    for (
      let i = 0;
      i < 20 && !document.body.textContent?.includes('run out of storage');
      i++
    ) {
      await settle();
    }
    expect(byTestId('environment-checked')!.textContent).toContain(
      'The browser has run out of storage for this site. Free up space on the device, or use a normal window instead of a private one, then try again.'
    );
    expect(byTestId('environment-checked')!.textContent).not.toContain(
      'IndexedDB'
    );
  });
});

describe("a save refused because the dagboard uses another source's bricks", () => {
  const refusal = (bricks: string) =>
    new Response(
      JSON.stringify({
        code: Code.FAILED_PRECONDITION,
        message: '"FX" uses a brick from another source',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
            reason: CROSS_SOURCE,
            domain: SOURCES_ERROR_DOMAIN,
            metadata: { source: 'workspace', bricks },
          },
        ],
      }),
      { status: 400 }
    );

  it('names the source and the bricks, and nothing for any other refusal', async () => {
    expect(
      await crossSourceOf(refusal('rates/fx.convert,rates/fx.invert'))
    ).toEqual({
      source: 'workspace',
      bricks: ['rates/fx.convert', 'rates/fx.invert'],
    });
    expect(await crossSourceOf(readOnlyRefusal())).toBeUndefined();
  });

  it("moves to the bricks' one source, where the app may write, while the dagboard uses none of its own", () => {
    const sources = [WORKSPACE, RATES, FX];
    expect(moveTarget(['rates/fx.convert'], false, sources)).toBe(RATES);
    expect(moveTarget(['rates/fx.convert'], true, sources)).toBeUndefined();
    expect(
      moveTarget(['rates/fx.convert', 'github.com/acme/fx/fx.rate'], false, sources)
    ).toBeUndefined();
    // A read-only source takes no dagboard
    expect(moveTarget(['github.com/acme/fx/fx.rate'], false, sources)).toBeUndefined();
    // The workspace's bricks, which the refusal names by their stored ids
    expect(moveTarget([`${BROWSER_BUCKET}/double`], false, sources)).toBe(WORKSPACE);
  });

  it("offers no copy of the bricks, since a copy can't carry what they import, but opens each one's code, and moves the dagboard", async () => {
    const sources = fakeSources([WORKSPACE, RATES]);
    const onMove = vi.fn();
    await render(
      sources,
      <CrossSourceFix
        name="FX"
        refused={{ source: 'workspace', bricks: ['rates/fx.convert'] }}
        usesOwn={false}
        onMove={onMove}
        onCancel={() => {}}
      />
    );

    expect(byTestId('cross-source-bricks')?.textContent).toBe('rates/fx.convert · Open its code');
    const open = byTestId('cross-source-bricks')?.querySelector('a');
    expect([open?.getAttribute('href'), open?.getAttribute('target')]).toEqual(['/functions/rates/fx.convert', '_blank']);
    expect(byTestId('cross-source-copy-by-hand')?.textContent).toBe(
      "Logic Bricks can't be copied into Workspace, since a copy can't bring what its code imports. "
        + 'Copy the code by hand with what it imports, or work in its source.'
    );
    expect(byTestId('cross-source-copy')).toBeNull();
    expect(byTestId('cross-source-fix')?.textContent).not.toMatch(/Copy the bricks|Copy and save/);
    expect(byTestId('cross-source-move')?.textContent).toBe('Move the dagboard to Rates');
    await click(byTestId('cross-source-move'));
    expect(onMove).toHaveBeenCalledWith('rates');
  });

  it("doesn't move a dagboard that uses its own source's bricks", async () => {
    await render(
      fakeSources([WORKSPACE, RATES]),
      <CrossSourceFix
        name="FX"
        refused={{ source: 'workspace', bricks: ['rates/fx.convert'] }}
        usesOwn
        onMove={() => {}}
        onCancel={() => {}}
      />
    );
    expect(byTestId('cross-source-fix')).toBeTruthy();
    expect(byTestId('cross-source-move')).toBeNull();
  });
});

describe("a read-only source's dagboard", () => {
  it("says a default source's opens read-only, as the app's default sources are never written to", async () => {
    await render(
      fakeSources([WORKSPACE, SAMPLES_SOURCE]),
      <ReadOnlySourceBanner source={SAMPLES_SOURCE} org="local" copied={{ kind: 'dagboard', id: 'Roots' }} />
    );
    expect(byTestId('read-only-source-banner')?.textContent).toContain(
      "Roots is in Samples, and the app's default sources are never written to, so it opens read-only."
    );
  });

  it("saves a copy to a source the app may write to, once a dry run shows the bricks it pins rather than copies, trusting what came from outside", async () => {
    const sources = fakeSources([WORKSPACE, RATES, FX]);
    const plan = {
      id: 'FX',
      pinned: [{ from: 'github.com/acme/fx/fx.rate', to: `github.com/acme/fx@${'a'.repeat(40)}/fx.rate` }],
      data: [{ path: 'fx.csv', state: 'copy' as const }],
    };
    sources.copyDagboard.mockResolvedValue(plan);
    await render(
      sources,
      <ReadOnlySourceBanner
        source={FX}
        org="local"
        copied={{ kind: 'dagboard', id: 'FX' }}
      />
    );

    expect(byTestId('read-only-source-banner')?.textContent).toContain(
      'FX is in acme/fx, and repos are never written to, so it opens read-only.'
    );
    await click(byTestId('save-copy-to'));
    // The workspace first
    expect(sources.copyDagboard).toHaveBeenCalledWith({
      from: 'github.com/acme/fx',
      id: 'FX',
      to: 'workspace',
      dryRun: true,
    });
    expect(byTestId('save-copy-plan')?.textContent).toBe(
      'It uses these Logic Bricks of acme/fx, pinned to its current commit, without copying them:'
        + `github.com/acme/fx@${'a'.repeat(40)}/fx.rate`
        + 'Data files it reads: fx.csv (copied).'
    );
    expect(byTestId('save-copy-trust')).toBeTruthy();
    expect(byTestId('save-copy-confirm')?.textContent).toBe('Trust and save a copy');
    await click(byTestId('save-copy-confirm'));
    expect(sources.copyDagboard).toHaveBeenLastCalledWith({
      from: 'github.com/acme/fx',
      id: 'FX',
      to: 'workspace',
      trust: true,
      align: true,
    });
    expect(byTestId('save-copy-dialog')).toBeNull();
  });

  it('uses it, a copy in the workspace, from its banner', async () => {
    const sources = fakeSources([WORKSPACE, RATES, FX]);
    sources.copyDagboard.mockResolvedValue({ id: 'FX', pinned: [], data: [] });
    await render(
      sources,
      <ReadOnlySourceBanner
        source={FX}
        org="local"
        copied={{ kind: 'dagboard', id: 'FX' }}
      />
    );

    await click(byTestId('use-source-dagboard'));
    expect(document.querySelector('.mantine-Modal-title')?.textContent).toBe('Use FX');
    expect(byTestId('save-copy-target')).toBeNull();
    expect(byTestId('save-copy-dialog')?.textContent).toContain(
      'A copy of it goes in Workspace, where you can change it.'
    );
    expect(sources.copyDagboard).toHaveBeenCalledWith({
      from: 'github.com/acme/fx',
      id: 'FX',
      to: 'workspace',
      dryRun: true,
    });
    expect(byTestId('save-copy-confirm')?.textContent).toBe('Trust and use');
    await click(byTestId('save-copy-confirm'));
    expect(sources.copyDagboard).toHaveBeenLastCalledWith({
      from: 'github.com/acme/fx',
      id: 'FX',
      to: 'workspace',
      trust: true,
      align: true,
    });
    expect(byTestId('save-copy-dialog')).toBeNull();
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
  });
  it('keeps the copy dialog open until the copy ends, which Escape and the close button wait for', async () => {
    const sources = fakeSources([WORKSPACE, RATES, FX]);
    sources.copyDagboard.mockResolvedValue({ id: 'FX', pinned: [], data: [] });
    await render(
      sources,
      <ReadOnlySourceBanner
        source={FX}
        org="local"
        copied={{ kind: 'dagboard', id: 'FX' }}
      />
    );
    await click(byTestId('use-source-dagboard'));
    let finish = () => {};
    sources.copyDagboard.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ id: 'FX', pinned: [], data: [] });
        })
    );
    await click(byTestId('save-copy-confirm'));

    await tryToLeave(byTestId('save-copy-dialog')!);
    expect(useOverlayStore.getState().activeOverlay).toMatchObject({
      type: 'useSourceDagboard',
    });

    await act(async () => finish());
    await settle();
    expect(byTestId('save-copy-dialog')).toBeNull();
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
  });
});

describe("a read-only source's brick", () => {
  it("opens read-only, and copies its code to paste by hand rather than copying the brick to another source", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const sources = fakeSources([WORKSPACE, RATES, FX]);
    const code = 'def handle(x):\n    return x\n';
    await render(
      sources,
      <ReadOnlySourceBanner
        source={FX}
        org="local"
        copied={{ kind: 'brick', name: 'fx.rate', code }}
      />
    );

    expect(byTestId('read-only-source-banner')?.textContent).toContain(
      "fx.rate is in acme/fx, and repos are never written to, so it opens read-only. Logic Bricks can't be copied to another "
        + "source, since a copy can't bring what its code imports. Copy its code, with what it imports, to use it elsewhere."
    );
    expect(byTestId('save-copy-to')).toBeNull();
    expect(byTestId('copy-brick-code')?.textContent).toBe('Copy code');
    // A status region, there from the start, says "Copied" for screen readers
    const status = byTestId('read-only-source-banner')!.querySelector('[role="status"]')!;
    expect(status.textContent).toBe('');
    await click(byTestId('copy-brick-code'));
    expect(writeText).toHaveBeenCalledWith(code);
    expect(byTestId('copy-brick-code')?.textContent).toBe('Copied');
    expect(status.textContent).toBe('Copied');
    expect(sources.copyDagboard).not.toHaveBeenCalled();
  });
});

describe("a pinned brick's code", () => {
  const brick = `github.com/acme/fx@${'b'.repeat(40)}/fx.rate`;
  const code = 'def handle(x):\n    return x\n';

  it('opens read-only, with the commit, its tag and Copy the code, and offers no Edit this brick outside edit mode', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const sources = fakeSources();
    sources.pinnedCommit.mockResolvedValue({ repo: 'github.com/acme/fx', commit: 'b'.repeat(40), tag: 'v1.2.0' });
    await render(sources, <PinnedBrickBanner brick={brick} code={code} />);

    expect(sources.pinnedCommit).toHaveBeenCalledWith({ repo: 'github.com/acme/fx', commit: 'b'.repeat(40) });
    expect(byTestId('pinned-brick-banner')?.textContent).toBe(
      'fx.rate is pinned to a commit'
        + "It's github.com/acme/fx's Logic Brick at commit bbbbbbb, tagged v1.2.0. Its code never changes, so it opens read-only. "
        + "To change it, choose Edit this brick… on its node in a dagboard's edit mode, or copy its code to use elsewhere."
        + 'Copy code'
    );
    expect(byTestId('pinned-brick-edit')).toBeNull();
    await click(byTestId('copy-brick-code'));
    expect(writeText).toHaveBeenCalledWith(code);
  });

  it('says so when the browser refuses the clipboard, and shows the code selected to copy by hand', async () => {
    const writeText = vi.fn(async () => Promise.reject(new DOMException('Denied', 'NotAllowedError')));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const sources = fakeSources();
    sources.pinnedCommit.mockResolvedValue({ repo: 'github.com/acme/fx', commit: 'b'.repeat(40) });
    await render(sources, <PinnedBrickBanner brick={brick} code={code} />);

    await click(byTestId('copy-brick-code'));
    expect(byTestId('copy-brick-code')?.textContent).toBe('Copy code');
    expect(byTestId('pinned-brick-banner')!.querySelector('[role="status"]')!.textContent).toBe(
      "The browser didn't allow copying, so the text is selected for you to copy."
    );
    const field = byTestId('copy-fallback') as HTMLTextAreaElement;
    expect(field.value).toBe(code);
    expect(document.activeElement).toBe(field);
    expect(field.selectionEnd - field.selectionStart).toBe(code.length);
  });

  it("offers Edit this brick in edit mode, and names the user's own commit", async () => {
    const sources = fakeSources();
    sources.pinnedCommit.mockResolvedValue({ repo: 'github.com/acme/fx', commit: 'c'.repeat(40), local: true });
    const onEdit = vi.fn();
    await render(sources, <PinnedBrickBanner brick={`github.com/acme/fx@${'c'.repeat(40)}/fx.rate`} code={code} onEdit={onEdit} />);

    expect(byTestId('pinned-brick-banner')?.textContent).toContain(
      "at commit ccccccc, a commit of your own. Its code never changes, so it opens read-only. Edit it to make your own commit"
    );
    await click(byTestId('pinned-brick-edit'));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });
});

describe("the sources' dialogs' busy buttons", () => {
  // As Chrome does to a focused button that turns disabled, which jsdom doesn't: the button
  // blurs, and the focus falls to the page
  const dropFocus = () =>
    act(() => {
      const away = document.body.appendChild(document.createElement('button'));
      away.focus();
      away.remove();
    });

  /**
   * Presses the button with the focus on it, while its request waits, and lets the browser take
   * the focus from it. Returns the button.
   */
  async function press(id: string) {
    const pressed = byTestId<HTMLButtonElement>(id)!;
    pressed.focus();
    await act(async () => pressed.click());
    await settle();
    expect(pressed.disabled).toBe(true);
    dropFocus();
    expect(document.activeElement).toBe(document.body);
    return pressed;
  }

  // A request that waits until `fail` refuses it with the message
  function waiting(message: string) {
    let fail = () => {};
    const request = () =>
      new Promise<never>((_resolve, reject) => {
        fail = () =>
          reject(
            new Response(
              JSON.stringify({ code: Code.FAILED_PRECONDITION, message, details: [] }),
              { status: 400 }
            )
          );
      });
    return { request, fail: () => act(async () => fail()) };
  }

  it('gives Remove back the focus where the removal fails', async () => {
    const sources = fakeSources([WORKSPACE, RATES]);
    const { request, fail } = waiting('The folder Rates is busy');
    sources.remove.mockImplementationOnce(request);
    await render(sources);
    await openSources();
    await openRow('rates');
    await click(row('rates').querySelector('[data-testid="source-remove"]'));

    const remove = await press('remove-source-confirm');
    await fail();
    await settle();
    expect(byTestId('remove-source-dialog')!.textContent).toContain(
      'The folder Rates is busy'
    );
    expect(document.activeElement).toBe(remove);
  });

  it('gives Add source back the focus where adding fails', async () => {
    const sources = fakeSources();
    const { request, fail } = waiting('The folder Rates is busy');
    sources.preview.mockImplementationOnce(request);
    await render(sources);
    await addSource();
    await click(byTestId('source-choose-folder'));

    const add = await press('source-add');
    await fail();
    await settle();
    expect(byTestId('source-failed')!.textContent).toContain('The folder Rates is busy');
    expect(document.activeElement).toBe(add);
  });

  it("gives the preview's Add anyway back the focus where adding fails", async () => {
    const sources = fakeSources();
    sources.preview.mockResolvedValue({
      title: 'Rates',
      library: 'rates',
      access: 'read-write',
      workspace: 'py-2026.10',
      blocked: true,
      differences: [{ kind: 'not-allowed', package: 'seaborn' }],
    });
    const { request, fail } = waiting('The folder Rates is busy');
    sources.add.mockImplementationOnce(request);
    await render(sources);
    await addSource();
    await click(byTestId('source-choose-folder'));
    await click(byTestId('source-add'));

    const anyway = await press('source-add-anyway');
    await fail();
    await settle();
    expect(byTestId('source-failed')!.textContent).toContain('The folder Rates is busy');
    expect(document.activeElement).toBe(anyway);
  });
  it("gives the environment's Update back the focus where the update fails", async () => {
    const sources = fakeSources();
    sources.environment.mockResolvedValue({
      pinned: 'py-2026.10',
      running: 'py-2026.10',
      current: 'py-2026.11',
      update: 'py-2026.11',
      needs: [],
    });
    sources.checkEnvironment.mockResolvedValue({
      release: 'py-2026.11',
      from: 'py-2026.10',
      dagboards: [],
    });
    const { request, fail } = waiting("The workspace's lock is busy");
    sources.applyEnvironment.mockImplementationOnce(request);
    await render(sources);
    await openEnvironments();
    await click(byTestId('environment-check'));
    for (let i = 0; i < 20 && !byTestId('environment-checked'); i++) {
      await settle();
    }

    const apply = await press('environment-apply');
    await fail();
    await settle();
    expect(document.body.textContent).toContain("The workspace's lock is busy");
    expect(document.activeElement).toBe(apply);
  });

  it("gives a read-only source's Save a copy back the focus where the copy fails", async () => {
    const sources = fakeSources([WORKSPACE, RATES, FX]);
    sources.copyDagboard.mockResolvedValue({ id: 'FX', pinned: [], data: [] });
    await render(
      sources,
      <ReadOnlySourceBanner source={FX} org="local" copied={{ kind: 'dagboard', id: 'FX' }} />
    );
    await click(byTestId('save-copy-to'));
    const { request, fail } = waiting('The workspace has an FX already');
    sources.copyDagboard.mockImplementationOnce(request);

    const copy = await press('save-copy-confirm');
    await fail();
    await settle();
    expect(byTestId('save-copy-dialog')!.textContent).toContain(
      'The workspace has an FX already'
    );
    expect(document.activeElement).toBe(copy);
  });
});
