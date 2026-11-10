// @vitest-environment jsdom
// Sources from outside: the repo and ref a pasted URL names, Import from a repo or folder,
// for a backend with sources, which reads a repo, a folder or a folder in a cloud drive,
// never a .zip, and opens it untrusted, in its sandbox, the
// sources listed in Settings' Storage and their Update, which reads one again for the user to review its changes
// in the trust dialog, the page a link opens, and what the preview's banners say of where a source
// came from. jsdom provides the browser globals that React, Mantine and the router read.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import {
  Code,
  errorResponse,
  type BundleImport,
  type BundleOrigin,
  type BundlePreview,
  type Bundles,
  type BundleWidget,
  type CodeReview,
  type CodeReviewResult,
  type DagboardSource,
  type Sandbox,
  type SourceRead,
  type SourceDrive,
  type Sources,
  type SourceUpdate,
  type UpdatedFile,
  type WorkspaceStorage,
} from '@microquant/api-core';
import { openLink } from '@microquant/contracts/bundles';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useLocation,
  useNavigate,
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

import type { DefaultAppearance } from '../../appearance/Appearance.types.ts';
import { AppearanceProvider } from '../../appearance/AppearanceProvider.tsx';
import { BackendProvider } from '../../backend/BackendProvider.tsx';
import {
  blurWhenDisabled,
  focusFromKeyboard,
  stopBlurring,
} from '../../hooks/useBusyFocus.testing.ts';
import { fakeBackend, type FakePorts } from '../../backend/fake-backend.ts';
import useOverlayStore from '../../hooks/useOverlayStore.ts';
import { ShellSlotsProvider } from '../../layouts/main-layout/ShellSlots.tsx';
import { CombinedOverlays } from '../../overlays/CombinedOverlays.tsx';
import type { Scope } from '../../tenant/scope.ts';
import { TenantProvider } from '../../tenant/TenantProvider.tsx';
import { queryClient } from '../../utils/queryClient.tsx';
import {
  useUntrustedStore,
  type OutsideBundle,
} from '../untrusted/untrusted-store.ts';
import {
  SandboxBanner,
  UntrustedPreviewBanner,
} from '../untrusted/UntrustedBanner.tsx';
import { OpenLinkPage } from './OpenLinkPage.tsx';
import { originText, repoInput, sourceGroups } from './sources.ts';

vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon({ icon }: { icon: string }, _ref) {
    return <svg data-iconify={icon} />;
  }),
}));
vi.mock('./../../overlays/spotlight/AppSpotlight.tsx', () => ({
  AppSpotlight: () => null,
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const ADA = { host: 'github.com', path: 'ada/dagboards' } as const;
const TEAM = { host: 'gitlab.com', path: 'team/finance/dagboards' } as const;
const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const GIT: BundleOrigin = { kind: 'git', repo: ADA, ref: 'v1', commit: COMMIT };
const BUNDLE = new Uint8Array([80, 75, 5, 6]);
const READ: SourceRead = { origin: GIT, bundle: BUNDLE, skipped: [] };
const IN_DRIVE: BundleOrigin = {
  kind: 'drive',
  drive: 'google-drive',
  id: 'g1',
  name: 'Rates',
};

describe('a pasted URL', () => {
  it('names the repo, as its page, its clone URLs or <host>/<path> give it', () => {
    for (const text of [
      'https://github.com/ada/dagboards',
      ' github.com/ada/dagboards/ ',
      'git@github.com:ada/dagboards.git',
      'https://github.com/ada/dagboards.git',
    ]) {
      expect(repoInput(text), text).toEqual({ repo: ADA });
    }
    expect(repoInput('https://gitlab.com/team/finance/dagboards')).toEqual({
      repo: TEAM,
    });
  });

  it('names its ref, as a page of the repo at a branch or tag does', () => {
    expect(repoInput('https://github.com/ada/dagboards/tree/v1')).toEqual({
      repo: ADA,
      ref: 'v1',
    });
    expect(
      repoInput('https://github.com/ada/dagboards/tree/release/2026')
    ).toEqual({ repo: ADA, ref: 'release/2026' });
    expect(
      repoInput('https://gitlab.com/team/finance/dagboards/-/tree/main')
    ).toEqual({ repo: TEAM, ref: 'main' });
  });

  it("leaves out the query and fragment the host's pages add", () => {
    expect(
      repoInput(
        'https://gitlab.com/team/finance/dagboards/-/tree/main?ref_type=heads'
      )
    ).toEqual({ repo: TEAM, ref: 'main' });
    expect(
      repoInput(
        'https://gitlab.com/team/finance/dagboards/-/tree/v1.0?ref_type=tags'
      )
    ).toEqual({ repo: TEAM, ref: 'v1.0' });
    expect(
      repoInput('https://github.com/ada/dagboards/tree/v1/?tab=readme#notes')
    ).toEqual({ repo: ADA, ref: 'v1' });
    for (const text of [
      'https://github.com/ada/dagboards?tab=readme-ov-file',
      'https://github.com/ada/dagboards#readme',
      'github.com/ada/dagboards/?tab=readme-ov-file#readme',
    ]) {
      expect(repoInput(text), text).toEqual({ repo: ADA });
    }
    expect(
      repoInput('https://gitlab.com/team/finance/dagboards?ref_type=heads')
    ).toEqual({ repo: TEAM });
  });

  it('names the repo, its ref and its dagboard, as a link that opens it does', () => {
    const link = openLink({
      source: { kind: 'git', repo: ADA, ref: 'release/1' },
      dagboard: 'Q1 prices',
    });
    expect(repoInput(link)).toEqual({
      repo: ADA,
      ref: 'release/1',
      dagboard: 'Q1 prices',
    });
    expect(
      repoInput(openLink({ source: { kind: 'folder', folder: 'Shared' } }))
    ).toBeUndefined();
  });

  it("names nothing for another host's URL, or a repo's that isn't one", () => {
    for (const text of [
      '',
      'ada/dagboards',
      'https://example.com/ada/dagboards',
      'https://github.com/ada',
      'https://github.com/ada/dagboards/tree/a..b',
    ]) {
      expect(repoInput(text), text).toBeUndefined();
    }
  });
});

describe("a source's origin", () => {
  it('says the repo, at its ref and commit, or the folder, or the file', () => {
    expect(originText(GIT)).toBe(
      'the repo github.com/ada/dagboards at v1, commit 0123456'
    );
    expect(originText({ kind: 'folder', name: 'Shared' })).toBe(
      'the folder Shared'
    );
    expect(originText({ kind: 'file', name: 'shared.zip' })).toBe('shared.zip');
    expect(originText(IN_DRIVE)).toBe('the folder Rates in Google Drive');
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
    untrustedPreview: (id) => `/preview/${id}`,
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

const PREVIEW: BundlePreview = {
  formatVersion: 2,
  readable: true,
  edition: '',
  build: '',
  backup: false,
  runtimes: [],
  dagboards: [
    { id: 'prices', searchMetadata: null, snapshot: true, exists: false },
    { id: 'rates', searchMetadata: null, snapshot: false, exists: false },
  ],
  functions: [{ id: 'mine/clean', exists: false }],
  data: [],
  settings: [],
  missingRuntimes: [],
  missingBricks: [],
};

const IDS = { dagboards: [], functions: [], data: [], settings: [] };
const UNTRUSTED: BundleImport = {
  imported: { ...IDS, dagboards: ['prices', 'rates'] },
  skipped: IDS,
  missingRuntimes: [],
  missingBricks: [],
  untrusted: {
    dagboards: ['prices', 'rates'].map((id) => ({
      id,
      dagboard: { tabs: [{ name: 'Main' }] },
      searchMetadata: null,
      snapshot: null,
    })),
    files: [
      {
        path: 'ada/clean.py',
        kind: 'brick',
        id: 'mine/clean',
        text: 'def handle(x):\n    return x\n',
      },
    ],
    libraryBricks: [],
  },
};

type FakeSources = {
  [M in 'readRepo' | 'pickFolder']: Mock<Required<Sources>[M]>;
};

function fakeSources(read: SourceRead = READ): FakeSources {
  return {
    readRepo: vi.fn<Sources['readRepo']>(async () => read),
    pickFolder: vi.fn<Required<Sources>['pickFolder']>(async () => read),
  };
}

// A sandbox the preview's page would run on, which these tests' preview page doesn't render
const sandbox = (): Sandbox =>
  ({ close: vi.fn(async () => {}) }) as unknown as Sandbox;

function fakeBundles() {
  return {
    preview: vi.fn<Bundles['preview']>(async () => PREVIEW),
    import: vi.fn<Bundles['import']>(async (_bundle, _conflicts, options) =>
      options?.untrusted ? UNTRUSTED : { ...UNTRUSTED, untrusted: undefined }
    ),
    openSandbox: vi.fn<Bundles['openSandbox']>(async () => sandbox()),
    listSources: vi.fn<Bundles['listSources']>(async () => []),
    update: vi.fn<Bundles['update']>(async ({ origin }) => ({
      origin,
      files: [],
      modules: [],
    })),
  };
}

beforeAll(async () => {
  await import('../../user-settings/SettingsDialog.tsx');
  await import('../BundleOverlays.tsx');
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
  queryClient.clear();
  useOverlayStore.setState({ activeOverlay: null });
  useUntrustedStore.getState().discard();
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
});

// The /open route, as the app has it: the page of the link at this URL
function OpenRoute() {
  const { searchStr } = useLocation();
  const navigate = useNavigate();
  return (
    <OpenLinkPage
      search={searchStr}
      go={(to) => void navigate({ to, replace: true })}
    />
  );
}

/** Renders the page at `path` and the overlays, over a backend with these bundles and sources, and the other ports given, if any. */
async function render(path: string, ports: FakePorts) {
  const backend = fakeBackend({
    ...ports,
    dagboardRepository: { listSummaries: async () => [] },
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
  const page = (path: string, component: () => React.ReactNode) =>
    createRoute({ path, getParentRoute: () => rootRoute, component });
  router = createRouter({
    routeTree: rootRoute.addChildren([
      page('/', () => <p data-testid="home">home</p>),
      page('dashboards/$bucket/$dashboardId', () => <p>a dagboard</p>),
      page('preview/$dashboardId', () => <p>a preview</p>),
      page('open', OpenRoute),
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

const button = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent === text
  );

async function click(element: HTMLElement | undefined) {
  expect(element).toBeDefined();
  await act(async () => element!.click());
  await settle();
}

const byTestId = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.querySelector<T>(`[data-testid="${id}"]`);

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

/** Opens Import from a repo or folder, which Settings' Storage doesn't offer, from the overlay store. */
async function addSource() {
  await act(async () =>
    useOverlayStore.setState({ activeOverlay: { type: 'addSource' } })
  );
  await settle();
}

const held = () => useUntrustedStore.getState().bundle;

describe('Import from a repo or folder', () => {
  it("isn't in Storage, with sources or without, since a repo or folder comes in through Sources", async () => {
    for (const sources of [undefined, fakeSources()]) {
      await render('/', { bundles: fakeBundles(), sources });
      await act(async () =>
        useOverlayStore.setState({
          activeOverlay: { type: 'settings', section: 'storage' },
        })
      );
      await settle();
      expect(document.querySelector('[data-section="storage"]')).not.toBeNull();
      expect(byTestId('add-source')).toBeNull();
      expect(document.body.textContent).not.toContain('Import from a repo or folder');
      act(() => root.unmount());
      root = createRoot(container);
    }
  });

  it('reads a repo at the ref its URL names, and opens its first dagboard in the preview, holding it with its origin', async () => {
    const bundles = fakeBundles();
    const sources = fakeSources();
    await render('/', { bundles, sources });
    await addSource();

    expect(document.querySelector('.mantine-Modal-title')?.textContent).toBe(
      'Import from a repo or folder'
    );
    await type(
      byTestId<HTMLInputElement>('source-repo')!,
      'https://github.com/ada/dagboards/tree/v1'
    );
    expect(document.body.textContent).toContain('The URL names v1.');
    await click(byTestId('source-open-repo')!);

    expect(sources.readRepo).toHaveBeenCalledWith(ADA, 'v1');
    expect(bundles.preview).toHaveBeenCalledWith(BUNDLE);
    expect(bundles.import.mock.calls).toEqual([
      [BUNDLE, 'skip', { untrusted: true }],
    ]);
    expect(router.state.location.pathname).toBe('/preview/prices');
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
    // Its dagboard runs in a sandbox of its own
    expect(bundles.openSandbox.mock.calls).toEqual([[BUNDLE]]);
    expect(useUntrustedStore.getState().sandbox.state).toBe('open');
    expect(held()).toMatchObject({
      name: 'github.com/ada/dagboards',
      origin: GIT,
      skipped: [],
      bytes: BUNDLE,
      preview: PREVIEW,
      untrusted: UNTRUSTED.untrusted,
    });
  });

  it('takes the ref the user gives over the one in the URL, and refuses one git refuses', async () => {
    const sources = fakeSources();
    await render('/', { bundles: fakeBundles(), sources });
    await addSource();
    await type(
      byTestId<HTMLInputElement>('source-repo')!,
      'https://github.com/ada/dagboards/tree/v1'
    );
    await type(byTestId<HTMLInputElement>('source-ref')!, 'a..b');
    expect(byTestId<HTMLButtonElement>('source-open-repo')!.disabled).toBe(
      true
    );
    await type(byTestId<HTMLInputElement>('source-ref')!, 'release/2');
    await click(byTestId('source-open-repo')!);
    expect(sources.readRepo).toHaveBeenCalledWith(ADA, 'release/2');
  });

  it("says why a URL isn't a repo's, and opens nothing", async () => {
    const sources = fakeSources();
    await render('/', { bundles: fakeBundles(), sources });
    await addSource();
    await type(
      byTestId<HTMLInputElement>('source-repo')!,
      'https://example.com/ada/dagboards'
    );
    expect(document.body.textContent).toContain(
      "Paste the repo's URL on GitHub or GitLab"
    );
    expect(byTestId<HTMLButtonElement>('source-open-repo')!.disabled).toBe(
      true
    );
    expect(sources.readRepo).not.toHaveBeenCalled();
  });

  it('reads a folder the user picks, where the browser has a picker, and reads nothing once they close it', async () => {
    const folder: SourceRead = {
      ...READ,
      origin: { kind: 'folder', name: 'Shared' },
    };
    const sources = fakeSources(folder);
    await render('/', { bundles: fakeBundles(), sources });
    await addSource();
    await click(button('Choose a folder…'));
    expect(sources.pickFolder).toHaveBeenCalledOnce();
    expect(held()).toMatchObject({ name: 'Shared', origin: folder.origin });

    sources.pickFolder.mockResolvedValueOnce(undefined);
    await act(async () => useUntrustedStore.getState().discard());
    await addSource();
    await click(button('Choose a folder…'));
    expect(held()).toBeNull();
    expect(button('Choose a folder…')).toBeDefined();
  });

  it('has no folder where the browser has no picker, and takes no .zip', async () => {
    const { pickFolder: _none, ...sources } = fakeSources();
    await render('/', { bundles: fakeBundles(), sources });
    await addSource();
    expect(button('Choose a folder…')).toBeUndefined();
    expect(
      document.querySelector('.mantine-Modal-content input[type="file"]')
    ).toBeNull();
    expect(document.body.textContent).not.toContain('.zip');
  });

  it("shows the backend's message when the source can't be read, and holds nothing", async () => {
    const sources = fakeSources();
    sources.readRepo.mockRejectedValue(
      errorResponse({
        code: Code.NOT_FOUND,
        message:
          "There's no public repo github.com/ada/gone. Check its URL; the app reads public repos only.",
        details: [],
      })
    );
    await render('/', { bundles: fakeBundles(), sources });
    await addSource();
    await type(
      byTestId<HTMLInputElement>('source-repo')!,
      'github.com/ada/gone'
    );
    await click(byTestId('source-open-repo')!);

    const text = document.querySelector('.mantine-Modal-content')!.textContent;
    expect(text).toContain("Couldn't open github.com/ada/gone");
    expect(text).toContain("There's no public repo github.com/ada/gone.");
    expect(held()).toBeNull();
  });

  it('says the read as it starts, keeps the focus on Cancel while it reads, and gives it back to Open the repo where it fails', async () => {
    const sources = fakeSources();
    let fail = () => {};
    sources.readRepo.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          fail = () => reject(new Error('The network is down'));
        })
    );
    await render('/', { bundles: fakeBundles(), sources });
    await addSource();
    const status = byTestId('source-reading-status')!;
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent).toBe('');

    await type(byTestId<HTMLInputElement>('source-repo')!, 'github.com/ada/dagboards');
    const open = byTestId('source-open-repo')!;
    act(() => open.focus());
    await click(open);
    expect(status.isConnected).toBe(true);
    expect(status.textContent).toBe('Reading github.com/ada/dagboards…');
    // The form went as the read started: the focus is on Cancel, not on the page
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(byTestId('source-cancel'))
    );

    await act(async () => fail());
    await settle();
    expect(document.querySelector('.mantine-Modal-content')!.textContent).toContain(
      "Couldn't open github.com/ada/dagboards"
    );
    expect(status.textContent).toBe('');
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(byTestId('source-open-repo'))
    );
  });

  it('Cancel stops waiting for a read, goes back to the form with the focus on the button that started it, and opens nothing', async () => {
    const bundles = fakeBundles();
    const sources = fakeSources();
    let finish = () => {};
    sources.pickFolder.mockImplementation(
      () => new Promise((resolve) => (finish = () => resolve(READ)))
    );
    await render('/', { bundles, sources });
    await addSource();
    const folder = byTestId('source-folder')!;
    act(() => folder.focus());
    await click(folder);
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(byTestId('source-cancel'))
    );

    await click(byTestId('source-cancel')!);
    expect(byTestId('source-repo')).not.toBeNull();
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(byTestId('source-folder'))
    );

    // The read's answer, once it comes, is dropped
    await act(async () => finish());
    await settle();
    expect(bundles.preview).not.toHaveBeenCalled();
    expect(held()).toBeNull();
    expect(byTestId('source-repo')).not.toBeNull();
  });

  it("trusting it imports it with its origin, which the dagboards' sources record", async () => {
    const bundles = fakeBundles();
    await render('/', { bundles, sources: fakeSources() });
    await addSource();
    await type(
      byTestId<HTMLInputElement>('source-repo')!,
      'https://github.com/ada/dagboards'
    );
    await click(byTestId('source-open-repo')!);
    await act(async () => useUntrustedStore.getState().openReview('rates'));
    await settle();
    expect(
      [...document.querySelectorAll('.mantine-Modal-title')].map(
        (t) => t.textContent
      )
    ).toContain('Review and trust github.com/ada/dagboards');
    await click(button('Trust and keep'));

    expect(bundles.import).toHaveBeenLastCalledWith(BUNDLE, 'skip', {
      source: GIT,
    });
    expect(router.state.location.pathname).toBe('/dashboards/mine/rates');
  });

  it('opens the trust dialog for a source with no dagboard, with no sandbox to run one in', async () => {
    const bundles = fakeBundles();
    bundles.import.mockResolvedValue({
      ...UNTRUSTED,
      untrusted: { ...UNTRUSTED.untrusted!, dagboards: [] },
    });
    await render('/', { bundles, sources: fakeSources() });
    await addSource();
    await type(
      byTestId<HTMLInputElement>('source-repo')!,
      'https://github.com/ada/dagboards'
    );
    await click(byTestId('source-open-repo')!);

    expect(router.state.location.pathname).toBe('/');
    expect(useUntrustedStore.getState().review).toEqual({});
    expect(bundles.openSandbox).not.toHaveBeenCalled();
    expect(useUntrustedStore.getState().sandbox.state).toBe('none');
  });
});

// ** Update ** //

const NEXT = 'fedcba9876543210fedcba9876543210fedcba98';
const SHARED = { kind: 'folder', name: 'Shared' } as const;
const record = (dagboard: string, origin?: BundleOrigin): DagboardSource => ({
  dagboard,
  file: origin ? 'from a source' : 'shared.zip',
  ...(origin && { origin }),
  trusted: '2026-10-01T00:00:00.000Z',
  bricks: {},
  changed: [],
});
const RECORDS = [
  record('prices', GIT),
  record('q1', SHARED),
  record('rates', GIT),
  record('restored'),
];

// The repo at NEXT: a brick it changed, one it added, one it changed that the user changed too, the
// dagboard it changed, the one it no longer has, and a data file
const UPDATE: SourceUpdate = {
  origin: { ...GIT, commit: NEXT },
  files: [
    {
      path: 'ada/clean.py',
      kind: 'brick',
      id: '_private/clean',
      change: 'changed',
      kept: false,
      text: 'def handle(x):\n    return x * 2\n',
      diff: '--- a/ada/clean.py\n+++ b/ada/clean.py\n@@ -1,2 +1,2 @@\n def handle(x):\n-    return x\n+    return x * 2\n',
    },
    {
      path: 'ada/fill.py',
      kind: 'brick',
      id: '_private/fill',
      change: 'added',
      kept: false,
      text: 'def handle(x):\n    return x\n',
      diff: '--- /dev/null\n+++ b/ada/fill.py\n@@ -0,0 +1,2 @@\n+def handle(x):\n+    return x\n',
    },
    {
      path: 'ada/scale.py',
      kind: 'brick',
      id: '_private/scale',
      change: 'changed',
      kept: true,
      text: 'def handle(x):\n    return x / 100\n',
      diff: '--- a/ada/scale.py\n+++ b/ada/scale.py\n@@ -1,2 +1,2 @@\n def handle(x):\n-    return x / 10\n+    return x / 100\n',
    },
    {
      path: 'dagboards/prices.dgb',
      kind: 'dagboard',
      id: 'prices',
      change: 'changed',
      kept: false,
      text: '{}\n',
      diff: '--- a/dagboards/prices.dgb\n+++ b/dagboards/prices.dgb\n',
    },
    {
      path: 'dagboards/rates.dgb',
      kind: 'dagboard',
      id: 'rates',
      change: 'removed',
      kept: true,
    },
    {
      path: 'data/prices.csv',
      kind: 'data',
      id: 'prices.csv',
      change: 'changed',
      kept: false,
    },
  ],
  modules: ['ada', 'helpers'],
};
const UPDATED: SourceRead = {
  origin: UPDATE.origin,
  bundle: new Uint8Array([80, 75, 5, 6, 1]),
  skipped: [],
  commits: ['Double the prices', 'Add fill'],
};

function updatingBundles(update: SourceUpdate = UPDATE) {
  const bundles = fakeBundles();
  bundles.listSources.mockResolvedValue(RECORDS);
  bundles.update.mockResolvedValue(update);
  return bundles;
}

const REVIEW: CodeReviewResult = {
  summary: 'It doubles the prices.',
  bricks: [],
  concerns: [],
  commits: null,
};

function fakeCodeReview() {
  return {
    scan: vi.fn<CodeReview['scan']>(async () => ({
      schemaVersion: 1,
      files: [],
      hosts: [],
    })),
    review: vi.fn<CodeReview['review']>(async () => REVIEW),
  };
}

/** Opens Settings' Storage, with its imports. */
async function yourData() {
  await act(async () =>
    useOverlayStore.setState({
      activeOverlay: { type: 'settings', section: 'storage' },
    })
  );
  await settle();
}

/** Opens a source's Update from Storage, which takes the dialog's place. */
async function update(source: number) {
  await yourData();
  const row = document.querySelectorAll('[data-testid="source"]')[source];
  await click(
    [...row!.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === 'Update…'
    )
  );
  for (let i = 0; i < 20 && document.querySelector('[data-section]'); i++) {
    await settle();
  }
}

const titles = () =>
  [...document.querySelectorAll('.mantine-Modal-title')].map(
    (t) => t.textContent
  );

/** The trust dialog's file list, each file with its badge, if any. */
const listed = () =>
  [...document.querySelectorAll('[data-testid="trust-file"]')].map(
    (f) => f.textContent
  );

describe('the sources the user added', () => {
  it('are each origin, with its dagboards, and a dagboard the restore modal opened is in none', () => {
    expect(sourceGroups(RECORDS)).toEqual([
      { origin: GIT, dagboards: ['prices', 'rates'] },
      { origin: SHARED, dagboards: ['q1'] },
    ]);
    // Another commit of the same repo is another source
    expect(
      sourceGroups([
        record('prices', GIT),
        record('rates', { ...GIT, commit: NEXT }),
      ]).map(({ dagboards }) => dagboards)
    ).toEqual([['prices'], ['rates']]);
  });

  it('are listed in Storage, each with its dagboards and Update, and not without sources', async () => {
    await render('/', { bundles: updatingBundles(), sources: fakeSources() });
    await yourData();
    expect(
      [...document.querySelectorAll('[data-testid="source"]')].map(
        (row) => row.textContent
      )
    ).toEqual([
      'The repo github.com/ada/dagboards at v1, commit 0123456prices, ratesUpdate…',
      'The folder Sharedq1Update…',
    ]);

    act(() => root.unmount());
    root = createRoot(container);
    await render('/', { bundles: updatingBundles() });
    await yourData();
    expect(byTestId('sources')).toBeNull();
  });

  it("keep a source added from a .zip by an earlier version of the app, whose row says it can't be updated, with no Update", async () => {
    const bundles = updatingBundles();
    bundles.listSources.mockResolvedValue([
      record('prices', GIT),
      record('old', { kind: 'file', name: 'dagboards-main.zip' }),
    ]);
    await render('/', { bundles, sources: fakeSources() });
    await yourData();
    expect(
      [...document.querySelectorAll('[data-testid="source"]')].map(
        (row) => row.textContent
      )
    ).toEqual([
      'The repo github.com/ada/dagboards at v1, commit 0123456pricesUpdate…',
      "dagboards-main.zipoldA .zip can't be updated.",
    ]);
    expect(bundles.update).not.toHaveBeenCalled();
  });

  it('are no list when there are none yet', async () => {
    await render('/', { bundles: fakeBundles(), sources: fakeSources() });
    await yourData();
    expect(byTestId('storage-advanced')).not.toBeNull();
    expect(byTestId('sources')).toBeNull();
  });
});

describe('Update', () => {
  it('reads the repo again at its ref, since the commit trusted, and shows what would change, file by file, writing nothing', async () => {
    const bundles = updatingBundles();
    const sources = fakeSources(UPDATED);
    await render('/', { bundles, sources });
    await update(0);

    expect(sources.readRepo).toHaveBeenCalledExactlyOnceWith(ADA, 'v1', COMMIT);
    expect(bundles.update.mock.calls).toEqual([
      [
        {
          dagboards: ['prices', 'rates'],
          origin: UPDATE.origin,
          bundle: UPDATED.bundle,
          untrusted: true,
        },
      ],
    ]);
    expect(bundles.preview).toHaveBeenCalledWith(UPDATED.bundle);
    expect(titles()).toContain('Review and trust github.com/ada/dagboards');
    expect(document.body.textContent).toContain(
      'What changed in the repo github.com/ada/dagboards at v1, commit fedcba9 since commit 0123456, which you trusted. Your workspace keeps your version of each file you changed too.'
    );
    expect(listed()).toEqual([
      'ada/clean.pychanged',
      'ada/fill.pynew',
      'ada/scale.pykept yours',
      'dagboards/prices.dgbchanged',
      'dagboards/rates.dgbremoved',
    ]);
    // The first brick, as its diff
    expect(byTestId('trust-code')!.textContent).toBe(UPDATE.files[0]!.diff);
    expect(byTestId('update-data')!.textContent).toBe(
      'It also updates the data files prices.csv.'
    );
    expect(button('Trust and update')).toBeDefined();
  });

  it("says a file the user changed too keeps the user's version, and a dagboard the source no longer has stays", async () => {
    await render('/', {
      bundles: updatingBundles(),
      sources: fakeSources(UPDATED),
    });
    await update(0);
    const files = document.querySelectorAll<HTMLElement>(
      '[data-testid="trust-file"]'
    );

    await click(files[2]);
    expect(byTestId('trust-note')!.textContent).toContain(
      'so your workspace keeps your version'
    );
    expect(byTestId('trust-code')!.textContent).toBe(UPDATE.files[2]!.diff);

    await click(files[4]);
    expect(byTestId('trust-code')).toBeNull();
    expect(document.body.textContent).toContain(
      'The source no longer has this dagboard, so your workspace keeps it.'
    );
  });

  it("lists the outside widget packages it installs, with their files' diffs and scan, says why one won't be, and which the user's version keeps", async () => {
    // A widget's script and widget.json, each as a file of its own, as the update lists them
    const widgetFiles = (
      name: string,
      subType: string,
      change: UpdatedFile['change'],
      kept: boolean,
      refused?: string
    ): UpdatedFile[] =>
      ['widget.js', 'widget.json'].map((file) => ({
        path: `widgets/${subType}/${file}`,
        kind: 'widget',
        id: name,
        change,
        kept,
        text: `${name}'s ${file}`,
        diff: `--- a/widgets/${subType}/${file}\n+++ b/widgets/${subType}/${file}\n@@ -1 +1 @@\n+${name}'s ${file}\n`,
        ...(refused !== undefined && { refused }),
      }));
    const listedWidget = (name: string, subType: string): BundleWidget => ({
      name,
      version: '2.0.0',
      sha256: 'b'.repeat(64),
      license: 'MIT',
      repository: `https://github.com/${name.slice(1)}`,
      kind: 'visualization',
      subType,
      exists: true,
    });
    const files = [
      ...UPDATE.files,
      ...widgetFiles('@acme/candlestick', 'Candlestick', 'changed', false),
      ...widgetFiles(
        '@acme/heat',
        'Heat Grid',
        'added',
        false,
        "its widget's type, Heat Grid, is @mine/heatmap's, which is installed"
      ),
      ...widgetFiles('@acme/symbol', 'Symbol', 'changed', true),
    ];
    const bundles = updatingBundles({ ...UPDATE, files });
    bundles.preview.mockResolvedValue({
      ...PREVIEW,
      widgets: [
        listedWidget('@acme/candlestick', 'Candlestick'),
        { ...listedWidget('@acme/heat', 'Heat Grid'), exists: false },
        listedWidget('@acme/symbol', 'Symbol'),
      ],
    });
    const codeReview = fakeCodeReview();
    await render('/', { bundles, sources: fakeSources(UPDATED), codeReview });
    await update(0);

    // Its files to review are the bricks, the dagboards and the widgets' files, each as its diff
    expect(listed().slice(5)).toEqual([
      'widgets/Candlestick/widget.jschanged',
      'widgets/Candlestick/widget.jsonchanged',
      'widgets/Heat Grid/widget.jsnew',
      'widgets/Heat Grid/widget.jsonnew',
      'widgets/Symbol/widget.jskept yours',
      'widgets/Symbol/widget.jsonkept yours',
    ]);
    await click(
      document.querySelectorAll<HTMLElement>('[data-testid="trust-file"]')[5]
    );
    expect(byTestId('trust-code')!.textContent).toBe(
      files.find(({ path }) => path === 'widgets/Candlestick/widget.js')!.diff
    );
    // The scan reads the scripts of the widgets it installs, beside the bricks
    expect(codeReview.scan).toHaveBeenLastCalledWith(
      [
        { path: 'ada/clean.py', text: UPDATE.files[0]!.text },
        { path: 'ada/fill.py', text: UPDATE.files[1]!.text },
        {
          path: 'widgets/Candlestick/widget.js',
          text: "@acme/candlestick's widget.js",
        },
      ],
      ['ada', 'helpers'],
      expect.any(AbortSignal)
    );
    const widgets = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-testid="bundle-widget"]'
      ),
    ];
    expect(widgets.map((widget) => widget.textContent)).toEqual([
      expect.stringContaining('@acme/candlestick 2.0.0'),
      expect.stringContaining('@acme/heat 2.0.0'),
    ]);
    expect(
      widgets[1]!.querySelector('[data-testid="bundle-widget-refused"]')!
        .textContent
    ).toBe(
      "Won't be installed: its widget's type, Heat Grid, is @mine/heatmap's, which is installed"
    );
    expect(byTestId('update-kept-widgets')!.textContent).toBe(
      'Your workspace keeps its own version of the outside widgets @acme/symbol, which you changed too.'
    );
  });

  it("scans the bricks it takes, with the source's other modules, its diff and its commits", async () => {
    const codeReview = fakeCodeReview();
    await render('/', {
      bundles: updatingBundles(),
      sources: fakeSources(UPDATED),
      codeReview,
      assistantKey: {
        status: async () => ({
          vendor: 'anthropic',
          model: 'claude-test',
          set: true,
          remember: false,
        }),
      },
    });
    await update(0);
    expect(codeReview.scan).toHaveBeenCalledExactlyOnceWith(
      [
        { path: 'ada/clean.py', text: UPDATE.files[0]!.text },
        { path: 'ada/fill.py', text: UPDATE.files[1]!.text },
      ],
      ['ada', 'helpers'],
      expect.any(AbortSignal)
    );
    expect(byTestId('code-review-offer')!.textContent).toContain(
      "the update's changes and commit messages"
    );

    await click(
      [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
        b.textContent?.startsWith('Ask ')
      )
    );
    expect(codeReview.review).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        title: 'github.com/ada/dagboards',
        update: {
          diff: UPDATE.files[0]!.diff! + UPDATE.files[1]!.diff!,
          commits: ['Double the prices', 'Add fill'],
        },
      }),
      expect.any(AbortSignal)
    );
  });

  it('writes the update once trusted, and refreshes the sources and what it wrote', async () => {
    const bundles = updatingBundles();
    await render('/', { bundles, sources: fakeSources(UPDATED) });
    await update(0);
    expect(queryClient.getQueryData(['dagboard-sources'])).toBeDefined();
    await click(button('Trust and update'));

    expect(bundles.update).toHaveBeenLastCalledWith({
      dagboards: ['prices', 'rates'],
      origin: UPDATE.origin,
      bundle: UPDATED.bundle,
    });
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
    expect(titles()).not.toContain('Review and trust github.com/ada/dagboards');
    // Data lists them again once it opens
    expect(queryClient.getQueryData(['dagboard-sources'])).toBeUndefined();
  });

  it("shows the backend's message when the update can't be written, and keeps the review", async () => {
    const bundles = updatingBundles();
    await render('/', { bundles, sources: fakeSources(UPDATED) });
    await update(0);
    bundles.update.mockRejectedValueOnce(
      errorResponse({
        code: Code.NOT_FOUND,
        message: 'the dagboard "rates" didn\'t come from outside the app',
        details: [],
      })
    );
    await click(button('Trust and update'));
    expect(document.body.textContent).toContain("It wasn't trusted");
    expect(document.body.textContent).toContain(
      "didn't come from outside the app"
    );
    expect(titles()).toContain('Review and trust github.com/ada/dagboards');
  });

  it('gives Trust and update back the focus that the browser took from it where the update fails', async () => {
    const bundles = updatingBundles();
    await render('/', { bundles, sources: fakeSources(UPDATED) });
    await update(0);
    let fail = () => {};
    bundles.update.mockImplementationOnce(
      () =>
        new Promise<never>((_resolve, reject) => {
          fail = () =>
            reject(
              errorResponse({
                code: Code.NOT_FOUND,
                message: 'the dagboard "rates" didn\'t come from outside the app',
                details: [],
              })
            );
        })
    );
    const blurred = blurWhenDisabled();
    const trust = button('Trust and update')!;
    focusFromKeyboard(trust);
    await click(trust);
    expect(blurred()).toBe(1);
    // Meanwhile the focus waits on the dialog, inside its focus trap
    expect(document.activeElement).toBe(trust.closest('[role="dialog"]'));

    await act(async () => fail());
    await settle();
    expect(document.body.textContent).toContain("It wasn't trusted");
    expect(document.activeElement).toBe(trust);
  });

  it('says when the source changed none of its files, and records the commit it is at once the user agrees', async () => {
    const bundles = updatingBundles({ ...UPDATE, files: [] });
    await render('/', { bundles, sources: fakeSources(UPDATED) });
    await update(0);
    expect(byTestId('source-current')!.textContent).toContain(
      'Nothing to update: the repo github.com/ada/dagboards at v1, commit fedcba9 has what your workspace has of its dagboards.'
    );
    await click(button('OK'));
    expect(bundles.update).toHaveBeenLastCalledWith({
      dagboards: ['prices', 'rates'],
      origin: UPDATE.origin,
      bundle: UPDATED.bundle,
    });
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
  });

  it('closes once the user agrees, writing nothing, for a folder that changed none of its files', async () => {
    const bundles = updatingBundles({ ...UPDATE, origin: SHARED, files: [] });
    await render('/', {
      bundles,
      sources: fakeSources({ ...UPDATED, origin: SHARED }),
    });
    await update(1);
    await click(button('Choose the folder…'));
    expect(byTestId('source-current')!.textContent).toContain(
      'Nothing to update: the folder Shared has what your workspace has of its dagboards.'
    );
    await click(button('OK'));
    expect(bundles.update).toHaveBeenCalledOnce();
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
  });

  it("says why the repo can't be read, and reads it again", async () => {
    const sources = fakeSources(UPDATED);
    sources.readRepo.mockRejectedValueOnce(
      errorResponse({
        code: Code.UNAVAILABLE,
        message:
          "github.com can't be reached. Check your connection, and try again.",
        details: [],
      })
    );
    await render('/', { bundles: updatingBundles(), sources });
    await update(0);
    expect(titles()).toContain('Update from github.com/ada/dagboards');
    expect(document.body.textContent).toContain(
      "Couldn't update from github.com/ada/dagboards"
    );
    await click(button('Try again'));
    expect(sources.readRepo).toHaveBeenCalledTimes(2);
    expect(titles()).toContain('Review and trust github.com/ada/dagboards');
  });

  it('asks for a folder again, which the user picks, and reads nothing until then, and writes the update once trusted', async () => {
    const bundles = updatingBundles();
    const sources = fakeSources({ ...UPDATED, origin: SHARED });
    await render('/', { bundles, sources });
    await update(1);
    expect(sources.pickFolder).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(
      'Choose the folder Shared again, as it is now, to see what changed since you trusted it.'
    );
    await click(button('Choose the folder…'));
    expect(sources.pickFolder).toHaveBeenCalledOnce();
    expect(bundles.update).toHaveBeenCalledWith({
      dagboards: ['q1'],
      origin: SHARED,
      bundle: UPDATED.bundle,
      untrusted: true,
    });
    expect(document.body.textContent).toContain(
      'What changed in the folder Shared since you trusted it.'
    );
    // Though the folder's origin is the same as before
    await click(button('Trust and update'));
    expect(bundles.update).toHaveBeenLastCalledWith({
      dagboards: ['q1'],
      origin: SHARED,
      bundle: UPDATED.bundle,
    });
    expect(useOverlayStore.getState().activeOverlay).toBeNull();
  });
});

describe('a link that opens a dagboard', () => {
  it("reads its repo at once, and opens the dagboard it names in the preview, in the link's place", async () => {
    const bundles = fakeBundles();
    const sources = fakeSources();
    const link = openLink({
      source: { kind: 'git', repo: ADA, ref: 'v1' },
      dagboard: 'rates',
    });
    await render(link.slice(link.indexOf('/open')), { bundles, sources });

    expect(sources.readRepo).toHaveBeenCalledExactlyOnceWith(ADA, 'v1');
    expect(router.state.location.pathname).toBe('/preview/rates');
    expect(router.history.length).toBe(1);
    expect(held()).toMatchObject({ origin: GIT });
    expect(bundles.openSandbox.mock.calls).toEqual([[BUNDLE]]);
  });

  it("opens the repo's first dagboard in the preview when the repo has none by the name it gives, and the store keeps that name", async () => {
    const bundles = fakeBundles();
    const sources = fakeSources();
    const link = openLink({
      source: { kind: 'git', repo: ADA, ref: 'v1' },
      dagboard: 'renamed',
    });
    await render(link.slice(link.indexOf('/open')), { bundles, sources });

    expect(router.state.location.pathname).toBe('/preview/prices');
    expect(held()).toMatchObject({ origin: GIT, missing: 'renamed' });
  });

  it('keeps no missing name for a dagboard the repo has', async () => {
    const link = openLink({
      source: { kind: 'git', repo: ADA, ref: 'v1' },
      dagboard: 'rates',
    });
    await render(link.slice(link.indexOf('/open')), {
      bundles: fakeBundles(),
      sources: fakeSources(),
    });
    expect(held()!.missing).toBeUndefined();
  });

  it("says why its repo can't be read, and reads it again", async () => {
    const sources = fakeSources();
    sources.readRepo.mockRejectedValueOnce(
      errorResponse({
        code: Code.RESOURCE_EXHAUSTED,
        message:
          'github.com has had all the requests it takes from this computer without an account for now.',
        details: [],
      })
    );
    await render('/open?src=git:github.com/ada/dagboards', {
      bundles: fakeBundles(),
      sources,
    });
    expect(byTestId('open-link')!.textContent).toContain(
      "Couldn't open github.com/ada/dagboards"
    );
    expect(byTestId('open-link')!.textContent).toContain(
      'all the requests it takes'
    );
    await click(button('Try again'));
    expect(sources.readRepo).toHaveBeenCalledTimes(2);
    expect(router.state.location.pathname).toBe('/preview/prices');
  });

  it('asks for the folder it names, which the user chooses in the picker', async () => {
    const sources = fakeSources({
      ...READ,
      origin: { kind: 'folder', name: 'Shared' },
    });
    await render('/open?src=folder:Shared&dagboard=rates', {
      bundles: fakeBundles(),
      sources,
    });
    expect(sources.pickFolder).not.toHaveBeenCalled();
    expect(byTestId('open-link')!.textContent).toContain(
      'This link opens rates from the folder Shared'
    );
    await click(button('Choose the folder…'));
    expect(sources.pickFolder).toHaveBeenCalledOnce();
    expect(router.state.location.pathname).toBe('/preview/rates');
  });

  it("says what it can't open: a folder without a picker, a cloud drive the app doesn't offer, or a link that names nothing", async () => {
    const { pickFolder: _none, ...sources } = fakeSources();
    await render('/open?src=folder:Shared', {
      bundles: fakeBundles(),
      sources,
    });
    expect(byTestId('open-link')!.textContent).toContain(
      "This browser can't open a folder on the device"
    );
    expect(button('Choose the folder…')).toBeUndefined();

    act(() => root.unmount());
    root = createRoot(container);
    await render('/open?src=drive:gdrive/abc123', {
      bundles: fakeBundles(),
      sources,
    });
    expect(byTestId('open-link')!.textContent).toContain(
      "This app doesn't open Google Drive"
    );

    act(() => root.unmount());
    root = createRoot(container);
    await render('/open?src=url:https://example.com/x.zip', {
      bundles: fakeBundles(),
      sources,
    });
    expect(byTestId('open-link')!.textContent).toContain(
      "This link doesn't open anything"
    );
    await click(button('Your dagboards'));
    expect(router.state.location.pathname).toBe('/');
    expect(sources.readRepo).not.toHaveBeenCalled();
  });
});

// ** Cloud drives ** //

const GOOGLE: SourceDrive = { id: 'google-drive', name: 'Google Drive', picker: true };
const DROPBOX: SourceDrive = { id: 'dropbox', name: 'Dropbox', picker: false };
const IN_DRIVE_READ: SourceRead = { ...READ, origin: IN_DRIVE };

const rejected = (code: number, message: string) =>
  errorResponse({ code, message, details: [] });

/** Sources with the drives, which read IN_DRIVE_READ, and a sign-in to them, which lists one folder. */
function driveSources(drives: SourceDrive[] = [GOOGLE, DROPBOX]) {
  const sources = {
    ...fakeSources(),
    drives,
    readDrive: vi.fn<Required<Sources>['readDrive']>(async () => IN_DRIVE_READ),
    pickDrive: vi.fn<Required<Sources>['pickDrive']>(async () => ({
      id: 'g2',
      name: 'Shared rates',
    })),
  };
  const storage = {
    status: vi.fn<WorkspaceStorage['status']>(async () => ({
      location: 'browser' as const,
      persisted: true,
    })),
    persist: vi.fn<WorkspaceStorage['persist']>(async () => true),
    signInDrive: vi.fn<Required<WorkspaceStorage>['signInDrive']>(
      async () => true
    ),
    driveFolders: vi.fn<Required<WorkspaceStorage>['driveFolders']>(
      async () => [{ id: 'g1', name: 'Rates' }]
    ),
  };
  return { sources, storage };
}

describe('a source in a cloud drive', () => {
  it('is added from a folder in the app\'s folder there, once the user signs in, and opens in the preview with its origin', async () => {
    const { sources, storage } = driveSources();
    storage.driveFolders.mockRejectedValueOnce(
      rejected(Code.UNAUTHENTICATED, 'Sign in to Google Drive again to sync')
    );
    await render('/', { bundles: fakeBundles(), sources, storage });
    await addSource();
    await click(byTestId('source-drive-google-drive')!);
    expect(storage.driveFolders).toHaveBeenCalledWith('google-drive');
    expect(document.body.textContent).toContain(
      'Sign in to Google Drive to open dagboards and Logic Bricks from a folder there.'
    );
    expect(sources.readDrive).not.toHaveBeenCalled();

    await click(button('Sign in to Google Drive'));
    expect(storage.signInDrive).toHaveBeenCalledExactlyOnceWith('google-drive');
    expect(document.body.textContent).toContain(
      "The folders in the app's folder in Google Drive:"
    );
    await click(byTestId('drive-folder')!);
    expect(sources.readDrive).toHaveBeenCalledExactlyOnceWith('google-drive', 'g1');
    expect(router.state.location.pathname).toBe('/preview/prices');
    expect(held()).toMatchObject({ name: 'Rates', origin: IN_DRIVE });
  });

  it("is picked in Google Drive's own picker, for a folder shared with the user, and Dropbox has none", async () => {
    const { sources, storage } = driveSources();
    await render('/', { bundles: fakeBundles(), sources, storage });
    await addSource();
    await click(byTestId('source-drive-google-drive')!);
    await click(button('Choose it in Google Drive…'));
    expect(sources.pickDrive).toHaveBeenCalledExactlyOnceWith('google-drive', undefined);
    expect(sources.readDrive).toHaveBeenCalledExactlyOnceWith('google-drive', 'g2');

    await act(async () => useUntrustedStore.getState().discard());
    await addSource();
    await click(byTestId('source-drive-dropbox')!);
    expect(storage.driveFolders).toHaveBeenLastCalledWith('dropbox');
    expect(button('Choose it in Dropbox…')).toBeUndefined();
    await click(button('Back'));
    expect(button('Open the repo')).toBeDefined();
  });

  it('says why the drive refused, and the user closing the picker reads nothing', async () => {
    const { sources, storage } = driveSources();
    storage.signInDrive.mockRejectedValueOnce(
      rejected(
        Code.FAILED_PRECONDITION,
        'The browser blocked the window to sign in to Google Drive. Allow pop-ups for this site, and try again.'
      )
    );
    storage.driveFolders.mockRejectedValueOnce(
      rejected(Code.UNAUTHENTICATED, 'Sign in to Google Drive again to sync')
    );
    sources.pickDrive.mockResolvedValueOnce(undefined);
    await render('/', { bundles: fakeBundles(), sources, storage });
    await addSource();
    await click(byTestId('source-drive-google-drive')!);
    await click(button('Sign in to Google Drive'));
    expect(document.body.textContent).toContain(
      'The browser blocked the window to sign in to Google Drive.'
    );
    await click(button('Sign in to Google Drive'));
    await click(button('Choose it in Google Drive…'));
    expect(sources.readDrive).not.toHaveBeenCalled();
    expect(held()).toBeNull();
  });

  it('is updated by reading its folder again by id, and asks for the sign-in or the pick where the drive needs it', async () => {
    const bundles = updatingBundles();
    bundles.listSources.mockResolvedValue([record('rates', IN_DRIVE)]);
    const { sources, storage } = driveSources();
    sources.readDrive
      .mockRejectedValueOnce(
        rejected(Code.UNAUTHENTICATED, 'Sign in to Google Drive again to sync')
      )
      .mockRejectedValueOnce(
        rejected(Code.NOT_FOUND, "The folder g1 isn't in Google Drive")
      );
    await render('/', { bundles, sources, storage });
    await update(0);
    expect(sources.readDrive).toHaveBeenCalledExactlyOnceWith('google-drive', 'g1');
    expect(document.body.textContent).toContain(
      'Sign in to Google Drive to read the folder Rates in Google Drive again, as it is now, and see what changed since you trusted it.'
    );
    expect(document.body.textContent).not.toContain("Couldn't update");

    await click(button('Sign in to Google Drive'));
    expect(sources.readDrive).toHaveBeenCalledTimes(2);
    expect(document.body.textContent).toContain(
      'Google Drive lets the app read the folder Rates in Google Drive again once you choose it there.'
    );
    sources.pickDrive.mockResolvedValueOnce({ id: 'g1', name: 'Rates' });
    await click(button('Choose it in Google Drive…'));
    expect(sources.pickDrive).toHaveBeenCalledExactlyOnceWith('google-drive', 'g1');
    expect(sources.readDrive).toHaveBeenLastCalledWith('google-drive', 'g1');
    expect(bundles.update).toHaveBeenCalledWith({
      dagboards: ['rates'],
      origin: IN_DRIVE,
      bundle: BUNDLE,
      untrusted: true,
    });
    expect(titles()).toContain('Review and trust Rates');
    await click(button('Trust and update'));
    expect(bundles.update).toHaveBeenLastCalledWith({
      dagboards: ['rates'],
      origin: IN_DRIVE,
      bundle: BUNDLE,
    });
  });

  it("is opened from its link, which asks for the sign-in and then the pick the first time, at the link's item", async () => {
    const bundles = fakeBundles();
    const { sources, storage } = driveSources();
    sources.readDrive
      .mockRejectedValueOnce(
        rejected(Code.UNAUTHENTICATED, 'Sign in to Google Drive again to sync')
      )
      .mockRejectedValueOnce(
        rejected(Code.NOT_FOUND, "The folder g1 isn't in Google Drive")
      );
    sources.pickDrive.mockResolvedValueOnce({ id: 'g1', name: 'Rates' });
    const link = openLink({
      source: { kind: 'drive', provider: 'gdrive', item: 'g1' },
      dagboard: 'rates',
    });
    await render(link.slice(link.indexOf('/open')), { bundles, sources, storage });
    expect(sources.readDrive).toHaveBeenCalledExactlyOnceWith('google-drive', 'g1');
    expect(byTestId('open-link')!.textContent).toContain(
      'This link opens rates from a folder in Google Drive, shared with you there. Sign in to Google Drive'
    );

    await click(button('Sign in to Google Drive'));
    expect(byTestId('open-link')!.textContent).toContain(
      'Google Drive lets the app read a folder shared with you once you choose it there.'
    );
    await click(button('Choose it in Google Drive…'));
    expect(sources.pickDrive).toHaveBeenCalledExactlyOnceWith('google-drive', 'g1');
    expect(sources.readDrive).toHaveBeenCalledTimes(3);
    expect(router.state.location.pathname).toBe('/preview/rates');
    expect(held()).toMatchObject({ origin: IN_DRIVE });
  });

  it('opens at once from its link once the user is signed in, and says so for a drive the app doesn\'t offer', async () => {
    const { sources, storage } = driveSources([GOOGLE]);
    const link = (provider: 'gdrive' | 'dropbox') => {
      const at = openLink({ source: { kind: 'drive', provider, item: 'g1' } });
      return at.slice(at.indexOf('/open'));
    };
    await render(link('gdrive'), { bundles: fakeBundles(), sources, storage });
    expect(router.state.location.pathname).toBe('/preview/prices');
    expect(storage.signInDrive).not.toHaveBeenCalled();

    act(() => root.unmount());
    root = createRoot(container);
    await render(link('dropbox'), { bundles: fakeBundles(), sources, storage });
    expect(byTestId('open-link')!.textContent).toContain(
      "This app doesn't open Dropbox"
    );
  });
});

describe("the preview's banner", () => {
  const bundle = (fields: Partial<OutsideBundle>): OutsideBundle => ({
    name: 'github.com/ada/dagboards',
    origin: GIT,
    bytes: BUNDLE,
    preview: PREVIEW,
    untrusted: UNTRUSTED.untrusted!,
    ...fields,
  });

  async function banner(held: OutsideBundle, running = false) {
    const rootRoute = createRootRoute({
      component: () =>
        running ? (
          <SandboxBanner bundle={held} dashboardId="prices" />
        ) : (
          <UntrustedPreviewBanner
            bundle={held}
            dashboardId="prices"
            sandbox={{ state: 'none' }}
          />
        ),
    });
    router = createRouter({
      routeTree: rootRoute,
      history: createMemoryHistory({ initialEntries: ['/'] }),
    });
    await act(async () => {
      root.render(
        <MantineProvider>
          <TenantProvider scope={SCOPE}>
            <RouterProvider router={router} />
          </TenantProvider>
        </MantineProvider>
      );
      await router.load();
    });
    return byTestId(running ? 'sandbox-banner' : 'untrusted-banner')!
      .textContent;
  }

  it('says the repo it came from, at its ref and commit, and the data files the app left out', async () => {
    const text = await banner(
      bundle({ origin: GIT, skipped: ['data/a.csv', 'data/b.csv'] })
    );
    expect(text).toContain(
      'prices is from the repo github.com/ada/dagboards at v1, commit 0123456. It shows its saved results'
    );
    expect(text).toContain(
      'Only 20 MB of it was read, leaving out 2 data files data/a.csv and data/b.csv.'
    );
  });

  it('says the same of a source in its sandbox', async () => {
    const text = await banner(
      bundle({ origin: GIT, skipped: ['data/a.csv'] }),
      true
    );
    expect(text).toContain(
      'prices is from the repo github.com/ada/dagboards at v1, commit 0123456. Its Logic Bricks run in a sandbox'
    );
    expect(text).toContain(
      'Only 20 MB of it was read, leaving out the data file data/a.csv.'
    );
  });

  it("says the link named a dagboard the source doesn't have, and which one shows instead, running or not", async () => {
    for (const running of [false, true]) {
      const text = await banner(
        bundle({ name: 'Shared', origin: SHARED, missing: 'Tripling' }),
        running
      );
      expect(text).toContain(
        "The link names the dagboard Tripling, which the folder Shared doesn't have: it may have been renamed or removed since the link was shared, or be in another folder. prices shows instead."
      );
    }
  });

  it('says the folder it came from, with no data files left out', async () => {
    const text = await banner(bundle({ name: 'Shared', origin: SHARED }));
    expect(text).toContain(
      'prices is from the folder Shared. It shows its saved results'
    );
    expect(byTestId('untrusted-skipped')).toBeNull();
    expect(byTestId('untrusted-missing')).toBeNull();
  });
});
