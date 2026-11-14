// @vitest-environment jsdom
// The workspace's storage over a fake storage port: the Settings dialog's cards and
// their button, the request after a tab's first dagboard save, brick save or import, and none
// after other saves, once persisted, or without the port, and the first save's warning reading the
// status from the port. Storage's Workspace storage is one dropdown of where the workspace is
// kept, and choosing a place asks only what it needs. Where the port can keep the workspace
// in a folder too: the dropdown's folder with its picker, the folder's buttons and Sync
// now, the notice that asks to allow access to the folder again, once per visit, and no first
// save's warning while the folder keeps it. A folder in the earlier releases' layout:
// Workspace storage and the notice offering to upgrade it. The cloud drives: the
// dropdown offering each, the sign-in and the folder chooser, and a folder in a drive with its
// sign-in again, there and in the notice, and its sign-out. A repo on a git host: the
// dropdown offering it, the chooser with the token, and a new token for a repo whose token is lost
// or refused, there and from the notice. A folder's git history: the switch as the folder
// is chosen, and while it's kept, off for a folder whose git is the user's own.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { notifications } from '@mantine/notifications';
import type {
  BundleImport,
  BundlePreview,
  GitHost,
  HostSignIn,
  HostTokens,
  NamedObjectMetadataJson,
  RepoHost,
  WorkspaceDrive,
  WorkspaceDriveFolder,
  WorkspaceDriveId,
  WorkspaceFolder,
  WorkspaceStorage,
  WorkspaceStorageStatus,
  WorkspaceSyncReview,
} from '@microquant/api-core';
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

import useDashboardSaver from '../../dashboards/hooks/useDashboardSaver.ts';
import {
  OVER_THE_PAGE,
  useFullView,
} from '../../dashboards/toolbar/useFullView.ts';
import useFunctionSaver from '../../functions/hooks/useFunctionSaver.ts';
import type { DefaultAppearance } from '../appearance/Appearance.types.ts';
import { AppearanceProvider } from '../appearance/AppearanceProvider.tsx';
import { BackendProvider } from '../backend/BackendProvider.tsx';
import { fakeBackend, type FakePorts } from '../backend/fake-backend.ts';
import { useExportReminderSaver } from '../bundles/useExportReminderSaver.ts';
import useLayoutStore from '../hooks/useLayoutStore.ts';
import useOverlayStore from '../hooks/useOverlayStore.ts';
import { ShellSlotsProvider } from '../layouts/main-layout/ShellSlots.tsx';
import { CombinedOverlays } from '../overlays/CombinedOverlays.tsx';
import type { Scope } from '../tenant/scope.ts';
import { TenantProvider } from '../tenant/TenantProvider.tsx';
import useUserSettingsSaver from '../user-settings/hooks/useUserSettingsSaver.ts';
import { queryClient } from '../utils/queryClient.tsx';
import { formatBytes } from './format-bytes.ts';
import { repoPath as typedRepoPath } from './RepoChooser.tsx';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon({ icon }: { icon: string }, _ref) {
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

const USAGE = 15_780_000;
const QUOTA = 2_147_483_648;
const ZIP = new Uint8Array([80, 75, 3, 4, 1, 2, 3]);
const PREVIEW: BundlePreview = {
  formatVersion: 1,
  readable: true,
  edition: 'single-user',
  build: 'dev',
  backup: true,
  runtimes: [],
  dagboards: [
    { id: 'rates', searchMetadata: null, snapshot: false, exists: false },
  ],
  functions: [],
  data: [],
  settings: [],
  missingRuntimes: [],
  missingBricks: [],
};
const IMPORTED: BundleImport = {
  imported: { dagboards: ['rates'], functions: [], data: [], settings: [] },
  skipped: { dagboards: [], functions: [], data: [], settings: [] },
  missingRuntimes: [],
  missingBricks: [],
};

/**
 * The storage port of a test: a browser that keeps the workspace once asked, unless `grants` is
 * false, and, with `folders`, one that can keep it in a folder too, as Chromium on desktop does,
 * and, with `drives`, one that can keep it in a folder in OneDrive or Dropbox, as any can.
 */
type FakeStorage = {
  [M in keyof WorkspaceStorage as M extends 'drives' | 'repoHosts' | 'gitServers'
    ? never
    : M]: Mock<
    Extract<NonNullable<WorkspaceStorage[M]>, (...args: never[]) => unknown>
  >;
} & {
  drives?: WorkspaceStorage['drives'];
  repoHosts?: WorkspaceStorage['repoHosts'];
  gitServers?: boolean;
  state: WorkspaceStorageStatus;
};

const SYNCED = '2026-10-19T09:30:00.000Z';
const ONEDRIVE: WorkspaceDrive = { id: 'onedrive', name: 'OneDrive' };
const DROPBOX: WorkspaceDrive = { id: 'dropbox', name: 'Dropbox' };
const ACCOUNT: WorkspaceDrive = {
  id: 'dagboard',
  name: 'your dagboard.ai account',
};
/** The folders in the app's own folder in each drive. */
const DRIVE_FOLDERS: WorkspaceDriveFolder[] = [
  { id: 'f1', name: 'reports' },
  { id: 'f2', name: 'models' },
];
/** The backend's answer where the drive refuses the token, or the app has none. */
const signInAgain = (drive: WorkspaceDrive) =>
  new Response(
    JSON.stringify({
      code: 16,
      message: `Sign in to ${drive.name} again to sync`,
    }),
    { status: 401 }
  );
/** The folder the picker gives, synced at once. */
const FOLDER: WorkspaceFolder = {
  name: 'workspace',
  access: 'granted',
  lastSync: SYNCED,
  conflicts: 0,
  skipped: 0,
};

function fakeStorage({
  persisted = false,
  grants = true,
  sizes = true,
  folders = false,
  drives = false,
  account = false,
  signedIn = [],
  repos = false,
  servers = false,
  folder,
}: {
  persisted?: boolean;
  grants?: boolean;
  sizes?: boolean;
  folders?: boolean;
  drives?: boolean;
  /** The subscriber's account, after the drives, or alone without them. */
  account?: boolean;
  /** The drives this browser keeps a sign-in to. */
  signedIn?: WorkspaceDriveId[];
  /** Whether it can keep the workspace in a repo on GitHub, as any browser can, or on the hosts named. */
  repos?: boolean | GitHost[];
  /** Whether it can keep the workspace in a repo on a git server by its URL too, with `repos`. */
  servers?: boolean;
  /** The folder the workspace is kept in too. */
  folder?: Partial<WorkspaceFolder>;
} = {}): FakeStorage {
  const state: WorkspaceStorageStatus = {
    location: folder ? 'folder' : 'browser',
    ...(folder && { folder: { ...FOLDER, ...folder } }),
    persisted,
    ...(sizes && { usage: USAGE, quota: QUOTA }),
  };
  const keepIn = (kept?: WorkspaceFolder) => {
    state.location = kept ? 'folder' : 'browser';
    if (kept) state.folder = kept;
    else delete state.folder;
    return { ...state };
  };
  const signIns = new Set(signedIn);
  const offered = [
    ...(drives ? [ONEDRIVE, DROPBOX] : []),
    ...(account ? [ACCOUNT] : []),
  ];
  const driveOf = (id: WorkspaceDriveId) =>
    offered.find((drive) => drive.id === id)!;
  return {
    state,
    status: vi.fn(async () => ({ ...state })),
    persist: vi.fn(async () => {
      state.persisted ||= grants;
      return state.persisted;
    }),
    ...(folders && {
      chooseFolder: vi.fn(
        async ({ history = true }: { history?: boolean } = {}) =>
          keepIn({ ...FOLDER, ...(history && { history: true }) })
      ),
      folderHistory: vi.fn(async (history: boolean) => {
        const { history: _history, ...kept } = state.folder!;
        return keepIn({ ...kept, ...(history && { history: true }) });
      }),
    }),
    ...((drives || account) && {
      drives: offered,
      driveSignedIn: vi.fn((drive: WorkspaceDriveId) => signIns.has(drive)),
      signInDrive: vi.fn(async (drive: WorkspaceDriveId) => {
        signIns.add(drive);
        return true;
      }),
      driveFolders: vi.fn(async (drive: WorkspaceDriveId) => {
        if (!signIns.has(drive)) throw signInAgain(driveOf(drive));
        return [...DRIVE_FOLDERS];
      }),
      useDriveFolder: vi.fn(
        async (
          drive: WorkspaceDriveId,
          chosen: { id: string } | { name: string }
        ) =>
          keepIn({
            ...FOLDER,
            name:
              'id' in chosen
                ? DRIVE_FOLDERS.find(({ id }) => id === chosen.id)!.name
                : chosen.name,
            drive: driveOf(drive),
          })
      ),
      signOutDrive: vi.fn(async (drive: WorkspaceDriveId) => {
        signIns.delete(drive);
        return keepIn({ ...state.folder!, access: 'prompt' });
      }),
    }),
    ...(repos && {
      repoHosts: repos === true ? ['github.com' as const] : repos,
      ...(servers && { gitServers: true }),
      useRepo: vi.fn(
        async ({
          host,
          path,
          branch = 'main',
        }: {
          host: RepoHost;
          path: string;
          branch?: string;
        }) =>
          keepIn({
            ...FOLDER,
            name: `${host}/${path}`,
            repo: { host, path, branch },
          })
      ),
      useBrowser: vi.fn(async () => keepIn()),
      sync: vi.fn(async () => keepIn({ ...state.folder!, lastSync: SYNCED })),
      confirmSync: vi.fn(async () => {
        const { review, ...synced } = state.folder!;
        return keepIn({
          ...synced,
          lastSync: SYNCED,
          ...(review && !review.first && { undo: { at: SYNCED, ...review } }),
        });
      }),
      keepSync: vi.fn(async () => {
        const { review: _review, ...synced } = state.folder!;
        return keepIn({ ...synced, lastSync: SYNCED });
      }),
      undoSync: vi.fn(async () => {
        const { undo: _undo, ...undone } = state.folder!;
        return keepIn({ ...undone, lastSync: SYNCED });
      }),
    }),
    ...((folders || drives || account) && {
      allowFolder: vi.fn(async () => {
        if (state.folder?.drive) signIns.add(state.folder.drive.id);
        return keepIn({
          ...state.folder!,
          access: 'granted',
          lastSync: SYNCED,
        });
      }),
      useBrowser: vi.fn(async () => keepIn()),
      sync: vi.fn(async () => keepIn({ ...state.folder!, lastSync: SYNCED })),
      confirmSync: vi.fn(async () => {
        const { review, ...synced } = state.folder!;
        return keepIn({
          ...synced,
          lastSync: SYNCED,
          ...(review && !review.first && { undo: { at: SYNCED, ...review } }),
        });
      }),
      keepSync: vi.fn(async () => {
        const { review: _review, ...synced } = state.folder!;
        return keepIn({ ...synced, lastSync: SYNCED });
      }),
      undoSync: vi.fn(async () => {
        const { undo: _undo, ...undone } = state.folder!;
        return keepIn({ ...undone, lastSync: SYNCED });
      }),
      upgradeFolder: vi.fn(async () => {
        const { upgrade: _upgrade, ...upgraded } = state.folder!;
        return keepIn({ ...upgraded, lastSync: SYNCED });
      }),
    }),
  };
}

/** The window's tokens for the git hosts, in memory. */
function fakeHostTokens(set: RepoHost[] = [], signIns?: HostSignIn[]) {
  const tokens = new Map<RepoHost, string>(set.map((host) => [host, 'a-token']));
  const connected = new Set<RepoHost>();
  const status = async (host: RepoHost) => ({
    set: tokens.has(host),
    remember: true,
    ...(connected.has(host) && { connected: 'write' as const }),
  });
  return {
    tokens,
    port: {
      status: vi.fn(status),
      set: vi.fn(async (host: RepoHost, { token }: { token?: string }) => {
        if (token !== undefined) {
          tokens.set(host, token.trim());
          connected.delete(host);
        }
        return status(host);
      }),
      clear: vi.fn(async (host: RepoHost) => {
        tokens.delete(host);
        connected.delete(host);
      }),
      ...(signIns && {
        signIns,
        // The one-click sign-in, whose token replaces a pasted one
        signIn: vi.fn(async (host: GitHost) => {
          tokens.set(host, 'signed-in-token');
          connected.add(host);
          return status(host);
        }),
      }),
    } satisfies HostTokens,
  };
}

// The savers a test calls, as the dagboard and brick pages, the Settings dialog and the reminder save
let savers: {
  dagboard: ReturnType<typeof useDashboardSaver>;
  brick: ReturnType<typeof useFunctionSaver>;
  settings: ReturnType<typeof useUserSettingsSaver>;
  reminder: ReturnType<typeof useExportReminderSaver>;
};
function Savers() {
  savers = {
    dagboard: useDashboardSaver(),
    brick: useFunctionSaver(),
    settings: useUserSettingsSaver(),
    reminder: useExportReminderSaver(),
  };
  return null;
}

beforeAll(async () => {
  await import('../user-settings/SettingsDialog.tsx');
  await import('../bundles/BundleOverlays.tsx');
});

let container: HTMLDivElement;
let root: Root;
let dagboards: NamedObjectMetadataJson[];
let stored: UserSettingsJson | null;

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
  dagboards = [];
  stored = null;
  queryClient.clear();
  useOverlayStore.setState({ activeOverlay: null });
  // Mantine keeps its notifications between renders
  act(() => notifications.clean());
  localStorage.clear();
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

/** Renders the savers and the overlays over a backend with the ports given, and the bundles unless left out. */
async function render(ports: FakePorts, { bundles = true } = {}) {
  const backend = fakeBackend({
    ...(bundles && {
      bundles: {
        export: async () => ZIP,
        preview: async () => PREVIEW,
        import: async () => IMPORTED,
      },
    }),
    dagboardRepository: {
      listSummaries: async () => [...dagboards],
      put: async () => undefined,
    },
    functionCatalog: { saveTemp: async () => ({}) },
    settingsRepository: {
      getUserSettings: async () => stored ?? {},
      saveUserSettings: async (_org, _bucket, settings) => {
        stored = settings;
      },
      getAppearance: async () => {
        throw new Response('{"code":5}', { status: 404 });
      },
    },
    ...ports,
  });
  const rootRoute = createRootRoute({
    component: () => (
      <>
        <Savers />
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
        component: () => <p>home</p>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <TenantProvider scope={NO_ORGS}>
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

/** Lets the lazy overlays load, the queries answer and the requests settle. */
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

async function openSettings() {
  await act(async () =>
    useOverlayStore.setState({ activeOverlay: { type: 'settings' } })
  );
  await settle();
}

/** The switch for the folder's git history. */
const historySwitch = () =>
  document.querySelector<HTMLInputElement>(
    'input[data-testid="storage-history"], [data-testid="storage-history"] input'
  ) ?? undefined;
const row = (testId: string) =>
  document.querySelector(`[data-testid="${testId}"]`)?.textContent;
const WARNING =
  'Warning: Your dagboards are kept only in this browserBack up in Storage';
/** The first save's warning, a notification. */
const warning = () =>
  [...document.querySelectorAll('.mantine-Notification-root')].find((n) =>
    n.textContent?.includes('kept only in this browser')
  ) ?? null;
const notice = () => document.querySelector('[aria-label="Folder access"]');
const upgradeNotice = () =>
  document.querySelector<HTMLElement>('[aria-label="Folder upgrade"]');
/** A button of the Settings dialog, by its text. */
const dialogButton = (text: string) =>
  [
    ...document.querySelectorAll<HTMLButtonElement>(
      '.mantine-Modal-content button'
    ),
  ].find((b) => b.textContent === text);
/** A choice of the drive's folder chooser, by its label. */
const radio = (label: string) =>
  [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find(
    (input) =>
      document.querySelector(`label[for="${input.id}"]`)?.textContent === label
  );
const newFolderName = () =>
  document.querySelector<HTMLInputElement>(
    'input[aria-label="New folder name"]'
  );

async function type(input: HTMLInputElement | null, value: string) {
  expect(input).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    )!.set!.call(input, value);
    input!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
}
const lastSynced = `Last synced ${new Date(SYNCED).toLocaleString()}`;
// What Workspace storage says on whether the browser keeps its copy when space runs low
const KEEPS = 'The browser keeps its copy when storage is low.';
const MAY_DELETE = 'The browser may clear its copy when storage is low.';

/** Workspace storage's dropdown. */
const choice = () =>
  document.querySelector<HTMLInputElement>('[data-testid="storage-choice"]');
/** The places its dropdown lists, once open. */
const options = () =>
  [...document.querySelectorAll<HTMLElement>('[role="option"]')].map(
    (option) => option.textContent
  );
/** Opens the dropdown. */
async function openChoices() {
  await click(choice() ?? undefined);
}
/** Picks a place in the dropdown, as the user does. */
async function pick(label: string) {
  await openChoices();
  await click(
    [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (option) => option.textContent === label
    )
  );
}

/** Saves a dagboard as the dagboard page does, and lets the request settle. */
async function saveDagboard() {
  await act(async () => {
    await savers.dagboard.mutateAsync({
      org: 'local',
      bucket: 'mine',
      dashboardId: 'prices',
      dashboard: { dag: { arcs: [], nodes: {} } },
      searchMetadata: { singleValue: {}, multiValue: {} },
    });
  });
  await settle();
}

/** Saves a brick as the brick page does, and lets the request settle. */
async function saveBrick() {
  await act(async () => {
    await savers.brick.mutateAsync({
      functionId: 'mine/clean',
      runtimeOrgAndEnv: 'local.lib/pyodide',
      code: 'def handle(): ...',
    });
  });
  await settle();
}

describe('the Settings dialog', () => {
  it('shows where the workspace is kept, that the browser may evict it, and the space the site uses', async () => {
    await render({ storage: fakeStorage() });
    await openSettings();

    expect(document.body.textContent).toContain('Workspace storage');
    expect(choice()?.value).toBe('This browser');
    expect(row('storage-location')).toBeUndefined();
    expect(row('storage-persisted')).toBe(MAY_DELETE);
    expect(button('Ask the browser')).toBeDefined();
    expect(row('storage-refused')).toBeUndefined();
    expect(row('storage-usage')).toBe(
      `${formatBytes(USAGE)} of ${formatBytes(QUOTA)}`
    );
  });

  it('asks the browser with its button, and shows Yes once the browser keeps the workspace', async () => {
    const storage = fakeStorage();
    await render({ storage });
    await openSettings();

    await click(button('Ask the browser'));

    expect(storage.persist).toHaveBeenCalledTimes(1);
    expect(row('storage-persisted')).toBe(KEEPS);
    expect(button('Ask the browser')).toBeUndefined();
  });

  it('says so when the browser says no', async () => {
    const storage = fakeStorage({ grants: false });
    await render({ storage });
    await openSettings();

    await click(button('Ask the browser'));

    expect(storage.persist).toHaveBeenCalledTimes(1);
    expect(row('storage-persisted')).toBe(MAY_DELETE);
    expect(row('storage-refused')).toBe(
      'The browser refused. Install the app, or in Safari add it to the Dock or Home Screen, then ask again.'
    );
    expect(button('Ask the browser')).toBeDefined();
  });

  it("keeps the focus in the dialog after the browser's yes, on the line that says it, as the button goes", async () => {
    await render({ storage: fakeStorage() });
    await openSettings();
    button('Ask the browser')!.focus();

    await click(button('Ask the browser'));

    expect(document.activeElement).toBe(
      document.querySelector('[data-testid="storage-persisted"]')
    );
    expect(document.activeElement?.textContent).toBe(KEEPS);
    // The focus reads it, so the status region doesn't say it too
    expect(row('storage-answer')).toBe('');
  });

  it("says the browser's yes in the status region when the focus went elsewhere meanwhile", async () => {
    const storage = fakeStorage();
    await render({ storage });
    await openSettings();
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    storage.persist.mockImplementationOnce(async () => {
      elsewhere.focus();
      storage.state.persisted = true;
      return true;
    });

    await click(button('Ask the browser'));

    expect(document.activeElement).toBe(elsewhere);
    expect(document.querySelector('[data-testid="storage-answer"]')?.getAttribute('role')).toBe('status');
    expect(row('storage-answer')).toBe(KEEPS);
    elsewhere.remove();
  });

  it("says the browser's no each time it's asked, and leaves the focus on the button", async () => {
    await render({ storage: fakeStorage({ grants: false }) });
    await openSettings();
    button('Ask the browser')!.focus();

    await click(button('Ask the browser'));
    expect(row('storage-answer')).toBe(row('storage-refused'));
    expect(document.activeElement).toBe(button('Ask the browser'));

    // Said again for a second press: the region empties as the browser is asked
    const said: string[] = [];
    const region = document.querySelector('[data-testid="storage-answer"]')!;
    const observer = new MutationObserver(() => said.push(region.textContent ?? ''));
    observer.observe(region, { childList: true, characterData: true, subtree: true });
    await click(button('Ask the browser'));
    observer.disconnect();
    expect(said).toEqual(['', row('storage-refused')]);
  });

  it('shows Yes, with no button, once the workspace is persisted, and the sizes as not known when the browser gives none', async () => {
    await render({ storage: fakeStorage({ persisted: true, sizes: false }) });
    await openSettings();

    expect(row('storage-persisted')).toBe(KEEPS);
    expect(button('Ask the browser')).toBeUndefined();
    expect(row('storage-usage')).toBe('Not known');
  });

  it('reads the status again each time it opens', async () => {
    const storage = fakeStorage();
    await render({ storage });
    await openSettings();
    expect(row('storage-persisted')).toBe(MAY_DELETE);

    // Another tab's request was granted
    storage.state.persisted = true;
    await act(async () => useOverlayStore.setState({ activeOverlay: null }));
    // The dialog's content unmounts once its transition ends
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(row('storage-persisted')).toBeUndefined();
    await openSettings();

    expect(row('storage-persisted')).toBe(KEEPS);
  });

  it.each([
    ['with bundles', true],
    ['without bundles', false],
  ])('has no storage rows without the port, %s', async (_, bundles) => {
    await render({}, { bundles });
    await openSettings();

    // Data only for Export and import, with bundles
    expect(
      [...document.querySelectorAll('[data-section]')].map((section) =>
        section.getAttribute('data-section')
      )
    ).toEqual([...(bundles ? ['storage'] : []), 'appearance']);
    expect(document.body.textContent).not.toContain('Workspace storage');
    expect(row('storage-location')).toBeUndefined();
    expect(row('storage-usage')).toBeUndefined();
  });
});

describe('the warning on this browser alone', () => {
  const CLEARS =
    'The browser can delete the workspace' +
    'A browser can clear what a site keeps without asking: when storage runs low, when its site data is cleared, or when a private window closes.';
  const ADVICE = ' To keep the workspace safe, choose a folder or a repo above.';
  const browserWarning = () => row('storage-browser-warning');

  it('says the browser can delete the workspace, and advises a folder or a repo, while the workspace is kept in this browser', async () => {
    await render({ storage: fakeStorage({ folders: true, repos: true }) });
    await openSettings();

    expect(choice()?.value).toBe('This browser');
    expect(browserWarning()).toBe(CLEARS + ADVICE);
  });

  it('gives no advice where the dropdown offers no other place', async () => {
    await render({ storage: fakeStorage() });
    await openSettings();

    expect(browserWarning()).toBe(CLEARS);
  });

  it('stays while the user sets up another place, and goes once the workspace is kept in a folder', async () => {
    const storage = fakeStorage({ folders: true });
    await render({ storage });
    await openSettings();

    await pick('Folder on this device');
    expect(row('storage-setup')).toBeDefined();
    expect(browserWarning()).toBe(CLEARS + ADVICE);
    await click(button('Cancel'));
    expect(browserWarning()).toBe(CLEARS + ADVICE);

    await pick('Folder on this device');
    await click(button('Choose folder'));

    expect(row('storage-location')).toBe('workspace');
    expect(browserWarning()).toBeUndefined();
  });

  it.each([
    ['a folder', () => fakeStorage({ folders: true, folder: {} })],
    [
      'a repo',
      () =>
        fakeStorage({
          repos: true,
          folder: {
            name: 'ada/dagboards',
            repo: { host: 'github.com', path: 'ada/dagboards', branch: 'main' },
          },
        }),
    ],
    [
      'a folder in a drive',
      () =>
        fakeStorage({
          drives: true,
          folder: {
            name: 'dagboards',
            drive: { id: 'dropbox', name: 'Dropbox' },
          },
        }),
    ],
  ])('is not shown for %s', async (_, storage) => {
    await render({ storage: storage() });
    await openSettings();

    expect(row('storage-usage')).toBeDefined();
    expect(browserWarning()).toBeUndefined();
  });
});

describe("the Settings dialog's folder", () => {
  it('offers to keep the workspace in a folder too, from the picker, and shows the folder once chosen', async () => {
    const storage = fakeStorage({ folders: true });
    await render({ storage });
    await openSettings();
    await openChoices();
    expect(options()).toEqual(['This browser', 'Folder on this device']);

    await pick('Folder on this device');
    // Nothing yet: the picker opens from a click
    expect(storage.chooseFolder).not.toHaveBeenCalled();
    expect(choice()?.value).toBe('Folder on this device');
    await click(button('Choose folder'));

    expect(storage.chooseFolder).toHaveBeenCalledTimes(1);
    expect(choice()?.value).toBe('Folder on this device');
    expect(row('storage-setup')).toBeUndefined();
    expect(row('storage-location')).toBe('workspace');
    expect(row('storage-folder')).toContain(lastSynced);
    expect(button('Choose folder')).toBeUndefined();
    expect(button('Sync now')).toBeDefined();
    // Back to the browser is the dropdown's
    expect(button('Keep in this browser only')).toBeUndefined();
  });

  it("keeps the folder's git history by default, or not, as the switch says when the folder is chosen", async () => {
    const storage = fakeStorage({ folders: true });
    await render({ storage });
    await openSettings();
    await pick('Folder on this device');
    expect(historySwitch()?.checked).toBe(true);

    await click(historySwitch());
    expect(historySwitch()?.checked).toBe(false);
    await click(button('Choose folder'));

    expect(storage.chooseFolder).toHaveBeenCalledWith({ history: false });
    expect(row('storage-location')).toBe('workspace');
    expect(historySwitch()?.checked).toBe(false);
  });

  it("turns the kept folder's git history on and off", async () => {
    const storage = fakeStorage({ folders: true, folder: { history: true } });
    await render({ storage });
    await openSettings();
    expect(historySwitch()?.checked).toBe(true);
    expect(historySwitch()?.disabled).toBe(false);

    await click(historySwitch());
    expect(storage.folderHistory).toHaveBeenLastCalledWith(false);
    expect(historySwitch()?.checked).toBe(false);

    await click(historySwitch());
    expect(storage.folderHistory).toHaveBeenLastCalledWith(true);
    expect(historySwitch()?.checked).toBe(true);
    expect(row('storage-own-git')).toBeUndefined();
  });

  it("shows the switch off and disabled for a folder whose git is the user's own", async () => {
    const storage = fakeStorage({ folders: true, folder: { ownGit: true } });
    await render({ storage });
    await openSettings();

    expect(historySwitch()?.checked).toBe(false);
    expect(historySwitch()?.disabled).toBe(true);
    expect(row('storage-own-git')).toBe(
      'The folder has its own git repo, which the app leaves alone.'
    );
  });

  it('shows no history switch for a folder the app may not read', async () => {
    await render({
      storage: fakeStorage({ folders: true, folder: { access: 'prompt' } }),
    });
    await openSettings();
    expect(historySwitch()).toBeUndefined();
  });

  it('syncs the folder now with Sync now', async () => {
    const storage = fakeStorage({
      folders: true,
      folder: { lastSync: '2026-10-18T09:30:00.000Z' },
    });
    await render({ storage });
    await openSettings();
    expect(row('storage-folder')).not.toContain(lastSynced);

    await click(button('Sync now'));

    expect(storage.sync).toHaveBeenCalledTimes(1);
    expect(row('storage-folder')).toContain(lastSynced);
  });

  it("says the folder's new line as Sync now's sync ends, again on each sync, and nothing where it fails", async () => {
    const storage = fakeStorage({
      folders: true,
      folder: { lastSync: '2026-10-18T09:30:00.000Z' },
    });
    await render({ storage });
    await openSettings();
    const said = () =>
      document.querySelector('[data-testid="storage-sync-said"]');
    // There before the sync, so a screen reader reads what changes in it
    expect(said()).not.toBeNull();
    expect(said()!.getAttribute('role')).toBe('status');
    expect(said()!.textContent).toBe('');

    await click(button('Sync now'));
    expect(said()!.textContent).toBe(lastSynced);
    const first = said()!.firstElementChild;

    // The same line, said again as a new one
    await click(button('Sync now'));
    expect(said()!.textContent).toBe(lastSynced);
    expect(said()!.firstElementChild).not.toBe(first);

    storage.sync!.mockRejectedValueOnce(new Error("Couldn't reach the folder"));
    await click(button('Sync now'));
    expect(said()!.textContent).toBe('');
    expect(
      document.querySelector('[data-testid="storage-folder-failed"]')
    ).not.toBeNull();
  });

  // As Chrome does to a focused button that turns disabled, which jsdom doesn't: the button
  // blurs, and the focus falls to the page
  const dropFocus = () =>
    act(() => {
      const away = document.body.appendChild(document.createElement('button'));
      away.focus();
      away.remove();
    });

  it('gives Sync now back the focus that the browser took from it while it was busy', async () => {
    const storage = fakeStorage({ folders: true, folder: {} });
    let done = () => {};
    storage.sync!.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          done = () => resolve({ ...storage.state });
        })
    );
    await render({ storage });
    await openSettings();
    const sync = () =>
      document.querySelector<HTMLButtonElement>('[data-testid="storage-sync"]')!;

    sync().focus();
    await act(async () => sync().click());
    expect(sync().disabled).toBe(true);
    dropFocus();
    expect(document.activeElement).toBe(document.body);

    await act(async () => done());
    await settle();
    expect(sync().disabled).toBe(false);
    expect(document.activeElement).toBe(sync());
  });

  it("gives the review's Continue back the focus where its sync fails and the review stays", async () => {
    const storage = fakeStorage({ folders: true, folder: {} });
    storage.sync!.mockImplementationOnce(async () => {
      storage.state.folder = { ...storage.state.folder!, review: REVIEW };
      return { ...storage.state };
    });
    let fail = () => {};
    storage.confirmSync!.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = () =>
            reject(
              new Response(
                JSON.stringify({ code: 14, message: "Couldn't reach the folder" }),
                { status: 503 }
              )
            );
        })
    );
    await render({ storage });
    await openSettings();
    await click(button('Sync now'));
    const continueButton = () => dialogButton('Continue')!;

    continueButton().focus();
    await act(async () => continueButton().click());
    expect(continueButton().disabled).toBe(true);
    dropFocus();

    await act(async () => fail());
    await settle();
    expect(
      document.querySelector('[data-testid="storage-sync-review"]')
    ).not.toBeNull();
    expect(document.activeElement).toBe(continueButton());
  });

  it('leaves the focus where the user moved it while Sync now was busy', async () => {
    const storage = fakeStorage({ folders: true, folder: {} });
    let done = () => {};
    storage.sync!.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          done = () => resolve({ ...storage.state });
        })
    );
    await render({ storage });
    await openSettings();
    const sync = () =>
      document.querySelector<HTMLButtonElement>('[data-testid="storage-sync"]')!;

    sync().focus();
    await act(async () => sync().click());
    dropFocus();
    const other = document.querySelector<HTMLElement>('.mantine-Modal-close')!;
    act(() => other.focus());

    await act(async () => done());
    await settle();
    expect(document.activeElement).toBe(other);
  });

  // What a sync that stopped would delete in this browser, and replace
  const REVIEW = {
    deleted: [
      { kind: 'dagboard' as const, name: 'Prices' },
      { kind: 'dagboard' as const, name: 'Rates' },
      { kind: 'brick' as const, name: 'double' },
    ],
    replaced: [{ kind: 'data' as const, name: 'a.csv' }],
  };

  it('shows what a sync that stopped would delete and replace, and does it once the user continues', async () => {
    const storage = fakeStorage({
      folders: true,
      folder: { lastSync: '2026-10-18T09:30:00.000Z', review: REVIEW },
    });
    await render({ storage });
    await click(button('Not now'));
    await openSettings();

    expect(row('storage-folder')).toContain(
      'Sync paused: it would delete or replace work in this browser.'
    );
    const review = row('storage-sync-review');
    expect(review).toContain(
      'This sync would delete from this browser what workspace no longer has:'
    );
    expect(review).toContain('2 dagboards: Prices and Rates');
    expect(review).toContain('1 Logic Brick: double');
    expect(review).toContain(
      'It would replace these in this browser with the versions in workspace:'
    );
    expect(review).toContain('1 data file: a.csv');

    await click(dialogButton('Continue'));

    expect(storage.confirmSync).toHaveBeenCalledTimes(1);
    expect(storage.sync).not.toHaveBeenCalled();
    expect(row('storage-sync-review')).toBeUndefined();
    expect(row('storage-folder')).toContain(lastSynced);
  });

  it("keeps this browser's versions on Keep them, which syncs as before after, with no undo", async () => {
    const storage = fakeStorage({ folders: true, folder: { review: REVIEW } });
    await render({ storage });
    await click(button('Not now'));
    await openSettings();
    expect(row('storage-sync-review')).toContain(
      "Keep them writes this browser's versions back to workspace instead."
    );

    await click(dialogButton('Keep them'));

    expect(storage.keepSync).toHaveBeenCalledTimes(1);
    expect(storage.confirmSync).not.toHaveBeenCalled();
    expect(storage.sync).not.toHaveBeenCalled();
    expect(row('storage-sync-review')).toBeUndefined();
    expect(row('storage-folder')).not.toContain('Sync paused');
    expect(row('storage-folder')).toContain(lastSynced);
    expect(dialogButton('Undo last sync')).toBeUndefined();
  });

  it('offers no Keep them where the backend cannot keep the browser\'s versions', async () => {
    const storage = fakeStorage({ folders: true, folder: { review: REVIEW } });
    delete storage.keepSync;
    await render({ storage });
    await click(button('Not now'));
    await openSettings();

    expect(row('storage-sync-review')).toContain(
      "Continue copies each to the conflicts folder in workspace first. Cancel leaves the workspace as it is, and it doesn't sync until you decide."
    );
    expect(dialogButton('Keep them')).toBeUndefined();
    expect(dialogButton('Continue')).toBeDefined();
  });

  it('offers Undo last sync once the user continues, with what it brings back, and undoes it', async () => {
    const storage = fakeStorage({ folders: true, folder: { review: REVIEW } });
    await render({ storage });
    await click(button('Not now'));
    await openSettings();
    expect(dialogButton('Undo last sync')).toBeUndefined();

    await click(dialogButton('Continue'));

    const undo = row('storage-sync-undo');
    expect(undo).toContain(
      'Undo last sync brings back what it deleted or replaced, in this browser and then in workspace:'
    );
    expect(undo).toContain('2 dagboards: Prices and Rates');
    expect(undo).toContain('1 Logic Brick: double');
    expect(undo).toContain('1 data file: a.csv');

    await click(dialogButton('Undo last sync'));

    expect(storage.undoSync).toHaveBeenCalledTimes(1);
    expect(storage.sync).not.toHaveBeenCalled();
    expect(dialogButton('Undo last sync')).toBeUndefined();
    expect(row('storage-sync-undo')).toBeUndefined();
    expect(row('storage-folder')).toContain(lastSynced);
  });

  it("moves the focus to the folder's lines once Undo last sync is done, since its button goes", async () => {
    const storage = fakeStorage({ folders: true, folder: { review: REVIEW } });
    await render({ storage });
    await click(button('Not now'));
    await openSettings();
    await click(dialogButton('Continue'));
    const lines = () => document.querySelector('[data-testid="storage-folder"]');

    dialogButton('Undo last sync')!.focus();
    await click(dialogButton('Undo last sync'));

    expect(dialogButton('Undo last sync')).toBeUndefined();
    expect(document.activeElement).toBe(lines());
    expect(lines()?.textContent).toContain(lastSynced);
  });

  it("says aloud why Undo last sync failed, with the focus on the folder's lines", async () => {
    const message =
      'Nothing of the last sync to undo: what it deleted or replaced changed in this browser since';
    const storage = fakeStorage({ folders: true, folder: { review: REVIEW } });
    // The backend forgets the undo before it finds there's nothing to bring back
    storage.undoSync!.mockImplementationOnce(async () => {
      const { undo: _undo, ...undone } = storage.state.folder!;
      storage.state.folder = undone;
      throw new Response(JSON.stringify({ code: 9, message }), { status: 400 });
    });
    await render({ storage });
    await click(button('Not now'));
    await openSettings();
    await click(dialogButton('Continue'));

    dialogButton('Undo last sync')!.focus();
    await click(dialogButton('Undo last sync'));

    const failed = document.querySelector('[data-testid="storage-folder-failed"]');
    expect(failed?.textContent).toBe(message);
    expect(failed?.getAttribute('role')).toBe('alert');
    expect(dialogButton('Undo last sync')).toBeUndefined();
    expect(document.activeElement).toBe(
      document.querySelector('[data-testid="storage-folder"]')
    );
  });

  it('offers no Undo last sync where no sync the user confirmed is kept', async () => {
    const storage = fakeStorage({ folders: true, folder: { lastSync: SYNCED } });
    await render({ storage });
    await openSettings();

    await click(button('Sync now'));

    expect(storage.sync).toHaveBeenCalledTimes(1);
    expect(button('Undo last sync')).toBeUndefined();
    expect(row('storage-sync-undo')).toBeUndefined();
  });

  it('leaves the workspace as it is on Cancel, and shows the review again from Review sync', async () => {
    const storage = fakeStorage({ folders: true, folder: { review: REVIEW } });
    await render({ storage });
    await click(button('Not now'));
    await openSettings();

    await click(dialogButton('Cancel'));

    expect(row('storage-sync-review')).toBeUndefined();
    expect(row('storage-folder')).toContain('Sync paused');
    expect(storage.confirmSync).not.toHaveBeenCalled();

    await click(dialogButton('Review sync'));
    expect(row('storage-sync-review')).toContain('2 dagboards');
  });

  it('shows the review once Sync now stops for it', async () => {
    const storage = fakeStorage({ folders: true, folder: {} });
    storage.sync!.mockImplementationOnce(async () => {
      storage.state.folder = { ...storage.state.folder!, review: REVIEW };
      return { ...storage.state };
    });
    await render({ storage });
    await openSettings();
    expect(row('storage-sync-review')).toBeUndefined();

    await click(button('Sync now'));

    expect(row('storage-sync-review')).toContain('1 Logic Brick: double');
  });

  it('moves the focus into the review as it shows, and to the folder\'s lines as it goes', async () => {
    const storage = fakeStorage({ folders: true, folder: {} });
    storage.sync!.mockImplementationOnce(async () => {
      storage.state.folder = { ...storage.state.folder!, review: REVIEW };
      return { ...storage.state };
    });
    await render({ storage });
    await openSettings();
    const review = () =>
      document.querySelector('[data-testid="storage-sync-review"]');
    const lines = () => document.querySelector('[data-testid="storage-folder"]');

    button('Sync now')!.focus();
    await click(button('Sync now'));
    expect(review()?.getAttribute('role')).toBe('alertdialog');
    expect(document.activeElement).toBe(review());

    dialogButton('Cancel')!.focus();
    await click(dialogButton('Cancel'));
    expect(review()).toBeNull();
    expect(document.activeElement).toBe(lines());
    expect(lines()?.textContent).toContain('Sync paused');

    dialogButton('Review sync')!.focus();
    await click(dialogButton('Review sync'));
    expect(document.activeElement).toBe(review());

    dialogButton('Continue')!.focus();
    await click(dialogButton('Continue'));
    expect(review()).toBeNull();
    expect(document.activeElement).toBe(lines());
    expect(lines()?.textContent).toContain(lastSynced);
  });

  it("leaves the focus in a field the user is typing in as a review shows", async () => {
    const storage = fakeStorage({ folders: true, folder: {} });
    await render({ storage });
    await openSettings();
    const field = document.createElement('input');
    document.querySelector('[data-testid="workspace-storage"]')!.appendChild(field);
    field.focus();

    await act(async () => {
      storage.state.folder = { ...storage.state.folder!, review: REVIEW };
      await queryClient.invalidateQueries();
    });
    await settle();

    expect(row('storage-sync-review')).toContain('2 dagboards');
    expect(document.activeElement).toBe(field);
  });

  // What the first sync with a folder just chosen adds to it, and to this browser
  const FIRST = {
    deleted: [],
    replaced: [],
    first: {
      toFolder: [
        { kind: 'dagboard' as const, name: 'Prices' },
        { kind: 'dagboard' as const, name: 'Rates' },
        { kind: 'data' as const, name: 'a.csv' },
      ],
      toBrowser: [{ kind: 'brick' as const, name: 'double' }],
    },
  };
  // The first sync's review of a folder that keeps another workspace: this browser's, and the folder's
  const ANOTHER: WorkspaceSyncReview = {
    deleted: [],
    replaced: [],
    first: {
      toFolder: [
        { kind: 'dagboard', name: 'Prices' },
        { kind: 'brick', name: 'double' },
      ],
      toBrowser: [{ kind: 'dagboard', name: 'Rates' }],
      another: true,
    },
  };
  // The picker gives the folder `name`, whose first sync stops for its review
  const choosing = (
    storage: FakeStorage,
    name: string,
    review: WorkspaceSyncReview = FIRST
  ) =>
    storage.chooseFolder!.mockImplementationOnce(async () => {
      const { lastSync: _lastSync, ...folder } = FOLDER;
      storage.state.location = 'folder';
      storage.state.folder = { ...folder, name, review };
      return { ...storage.state };
    });

  it('shows what the first sync with a folder just chosen adds to each side, with Continue and Cancel, and syncs it on Continue', async () => {
    const storage = fakeStorage({ folders: true });
    choosing(storage, 'workspace');
    await render({ storage });
    await openSettings();

    await pick('Folder on this device');
    await click(button('Choose folder'));

    expect(row('storage-folder')).toContain(
      'Sync paused: review the first sync with workspace.'
    );
    const review = row('storage-sync-review');
    expect(review).toContain(
      'The first sync with workspace adds these to it from this browser:'
    );
    expect(review).toContain('2 dagboards: Prices and Rates');
    expect(review).toContain('1 data file: a.csv');
    expect(review).toContain('It adds these to this browser from workspace:');
    expect(review).toContain('1 Logic Brick: double');
    expect(review).toContain(
      "It deletes nothing. Continue syncs them. Cancel leaves the workspace as it is, and it doesn't sync with workspace until you decide."
    );
    expect(review).not.toContain('conflicts folder');
    expect(dialogButton('Keep them')).toBeUndefined();

    await click(dialogButton('Continue'));

    expect(storage.confirmSync).toHaveBeenCalledTimes(1);
    expect(storage.keepSync).not.toHaveBeenCalled();
    expect(row('storage-sync-review')).toBeUndefined();
    expect(row('storage-folder')).toContain(lastSynced);
    expect(dialogButton('Undo last sync')).toBeUndefined();
  });

  it("shows the first sync's review of a folder chosen again after the user cancelled the last one's", async () => {
    const storage = fakeStorage({ folders: true });
    choosing(storage, 'workspace');
    await render({ storage });
    await openSettings();
    await pick('Folder on this device');
    await click(button('Choose folder'));

    await click(dialogButton('Cancel'));

    expect(row('storage-sync-review')).toBeUndefined();
    expect(row('storage-folder')).toContain('Sync paused');
    expect(storage.confirmSync).not.toHaveBeenCalled();
    await pick('This browser');
    await click(button('Keep in this browser only'));
    choosing(storage, 'workspace');
    await pick('Folder on this device');
    await click(button('Choose folder'));
    expect(row('storage-sync-review')).toContain(
      'The first sync with workspace adds these to it from this browser:'
    );
  });

  it("names both workspaces where the folder chosen keeps another one, and keeps this browser's on Keep this browser's", async () => {
    const storage = fakeStorage({ folders: true });
    choosing(storage, 'workspace', ANOTHER);
    await render({ storage });
    await openSettings();

    await pick('Folder on this device');
    await click(button('Choose folder'));

    expect(row('storage-folder')).toContain(
      'Sync paused: workspace keeps another workspace.'
    );
    const review = row('storage-sync-review');
    expect(review).toContain(
      "workspace keeps another workspace, with nothing in common with this browser's. Which one do you keep?"
    );
    expect(review).toContain("This browser's has:");
    expect(review).toContain('1 dagboard: Prices');
    expect(review).toContain('1 Logic Brick: double');
    expect(review).toContain('The one in workspace has:');
    expect(review).toContain('1 dagboard: Rates');
    expect(review).toContain(
      "Keep this browser's writes it to workspace in place of the one there. Keep the one in workspace replaces this browser's with it, which Undo last sync can take back. Either copies what it replaces to the conflicts folder in workspace first. Cancel leaves both as they are, and the workspace doesn't sync with workspace until you decide."
    );
    expect(dialogButton('Continue')).toBeUndefined();
    expect(dialogButton('Keep them')).toBeUndefined();

    await click(dialogButton("Keep this browser's"));

    expect(storage.keepSync).toHaveBeenCalledTimes(1);
    expect(storage.confirmSync).not.toHaveBeenCalled();
    expect(row('storage-sync-review')).toBeUndefined();
    expect(row('storage-folder')).toContain(lastSynced);
  });

  it("keeps the workspace of a folder that keeps another one on Keep the one in it, after the user cancelled and reviews it again", async () => {
    const storage = fakeStorage({ folders: true });
    choosing(storage, 'workspace', ANOTHER);
    await render({ storage });
    await openSettings();
    await pick('Folder on this device');
    await click(button('Choose folder'));

    await click(dialogButton('Cancel'));

    expect(row('storage-sync-review')).toBeUndefined();
    expect(row('storage-folder')).toContain('Sync paused');
    expect(storage.confirmSync).not.toHaveBeenCalled();
    expect(storage.keepSync).not.toHaveBeenCalled();

    await click(dialogButton('Review sync'));
    await click(dialogButton('Keep the one in workspace'));

    expect(storage.confirmSync).toHaveBeenCalledTimes(1);
    expect(storage.keepSync).not.toHaveBeenCalled();
    expect(row('storage-sync-review')).toBeUndefined();
    expect(row('storage-folder')).toContain(lastSynced);
  });

  it('offers no folder in a browser that keeps the workspace in the browser only', async () => {
    await render({ storage: fakeStorage() });
    await openSettings();

    await openChoices();
    expect(options()).toEqual(['This browser']);
    expect(row('storage-folder')).toBeUndefined();
    expect(notice()).toBeNull();
  });

  it('changes nothing when the user closes the picker', async () => {
    const storage = fakeStorage({ folders: true });
    storage.chooseFolder!.mockResolvedValueOnce(undefined);
    await render({ storage });
    await openSettings();

    await pick('Folder on this device');
    await click(button('Choose folder'));

    expect(choice()?.value).toBe('This browser');
    expect(row('storage-setup')).toBeUndefined();
    expect(row('storage-folder-failed')).toBeUndefined();
  });

  it("shows the backend's message when it refuses the folder", async () => {
    const message =
      'The folder photos has other files, and no workspace: choose an empty folder, or one that keeps a workspace';
    const storage = fakeStorage({ folders: true });
    storage.chooseFolder!.mockRejectedValueOnce(
      new Response(JSON.stringify({ code: 9, message }), { status: 400 })
    );
    await render({ storage });
    await openSettings();

    await pick('Folder on this device');
    await click(button('Choose folder'));

    expect(row('storage-folder-failed')).toBe(message);
    expect(button('Choose folder')).toBeDefined();
  });

  it('says where the conflict copies and the skipped files are, and goes back to the browser alone', async () => {
    const storage = fakeStorage({
      folders: true,
      folder: { conflicts: 2, skipped: 1 },
    });
    await render({ storage });
    await openSettings();
    expect(row('storage-folder')).toContain(lastSynced);
    expect(row('storage-folder')).toContain(
      "2 conflict copies in the folder's conflicts folder, each the version that lost to a newer one."
    );
    expect(row('storage-folder')).toContain(
      "1 file the last sync couldn't read or write, left where it is."
    );

    await pick('This browser');
    expect(row('storage-setup')).toBe(
      'Stops syncing workspace. Its files stay there.Keep in this browser onlyCancel'
    );
    await click(button('Keep in this browser only'));

    expect(storage.useBrowser).toHaveBeenCalledTimes(1);
    expect(choice()?.value).toBe('This browser');
    expect(row('storage-location')).toBeUndefined();
    expect(row('storage-folder')).toBeUndefined();
  });

  it('asks for access to the folder again with a click, and syncs it', async () => {
    const storage = fakeStorage({
      folders: true,
      folder: { access: 'prompt', lastSync: '2026-10-18T09:30:00.000Z' },
    });
    await render({ storage });
    await openSettings();
    expect(row('storage-folder')).toContain(
      'The browser asks for access on each visit before the folder syncs.'
    );

    await click(button('Allow access to workspace'));

    expect(storage.allowFolder).toHaveBeenCalledTimes(1);
    expect(row('storage-folder')).toContain(lastSynced);
    expect(button('Allow access to workspace')).toBeUndefined();
  });

  it("says when the folder isn't there anymore, and offers another", async () => {
    const storage = fakeStorage({
      folders: true,
      folder: { access: 'prompt', missing: true },
    });
    await render({ storage });
    await openSettings();

    expect(row('storage-folder')).toContain(
      'The folder was moved or deleted. Choose a folder.'
    );
    expect(button('Allow access to workspace')).toBeUndefined();
    expect(notice()).toBeNull();

    await click(button('Choose a folder'));

    expect(storage.chooseFolder).toHaveBeenCalledTimes(1);
    expect(row('storage-folder')).toContain(lastSynced);
  });

  it('offers to upgrade a folder in the earlier layout, and syncs it once upgraded', async () => {
    const storage = fakeStorage({
      folders: true,
      folder: { upgrade: true, lastSync: '2026-10-18T09:30:00.000Z' },
    });
    await render({ storage });
    await click(button('Not now'));
    await openSettings();
    expect(row('storage-folder')).toContain(
      "The folder uses an older layout and doesn't sync. Upgrade it: its old files move to its conflicts folder."
    );
    expect(row('storage-folder')).not.toContain('Last synced');

    await click(dialogButton('Upgrade folder'));

    expect(storage.upgradeFolder).toHaveBeenCalledTimes(1);
    expect(row('storage-folder')).toContain(lastSynced);
    expect(row('storage-folder')).not.toContain('older layout');
    expect(dialogButton('Upgrade folder')).toBeUndefined();
  });

  it("shows the backend's message when the upgrade fails, and offers it again", async () => {
    const storage = fakeStorage({ folders: true, folder: { upgrade: true } });
    storage.upgradeFolder!.mockRejectedValueOnce(
      new Response(
        JSON.stringify({
          code: 13,
          message: 'The folder could not be written',
        }),
        { status: 500 }
      )
    );
    await render({ storage });
    await click(button('Not now'));
    await openSettings();

    await click(dialogButton('Upgrade folder'));

    expect(row('storage-folder-failed')).toBe(
      'The folder could not be written'
    );
    expect(dialogButton('Upgrade folder')).toBeDefined();
  });

  it('asks for access before it offers the upgrade', async () => {
    await render({
      storage: fakeStorage({
        folders: true,
        folder: { access: 'prompt', upgrade: true },
      }),
    });
    await click(button('Not now'));
    await openSettings();

    expect(dialogButton('Allow access to workspace')).toBeDefined();
    expect(dialogButton('Upgrade folder')).toBeUndefined();
  });

  it("says when the browser doesn't let the app use the folder", async () => {
    await render({
      storage: fakeStorage({ folders: true, folder: { access: 'denied' } }),
    });
    await openSettings();

    expect(row('storage-folder')).toContain(
      'The browser blocked access to the folder. Choose a folder.'
    );
    expect(button('Choose a folder')).toBeDefined();
  });
});

describe("the Settings dialog's cloud drives", () => {
  it('offers each drive beside the folder, signs in from the click, and keeps the workspace in a new folder there', async () => {
    const storage = fakeStorage({ folders: true, drives: true });
    await render({ storage });
    await openSettings();
    await openChoices();
    expect(options()).toEqual([
      'This browser',
      'OneDrive',
      'Dropbox',
      'Folder on this device',
    ]);

    await pick('OneDrive');
    // The sign-in opens from a click
    expect(storage.signInDrive).not.toHaveBeenCalled();
    await click(button('Sign in to OneDrive'));

    expect(storage.signInDrive).toHaveBeenCalledWith('onedrive');
    expect(storage.driveFolders).toHaveBeenCalledWith('onedrive');
    expect(row('drive-folders')).toContain('Choose a folder in OneDrive');
    expect(radio('reports')?.checked).toBe(true);
    // The folders are a radio group named by the line above them
    const folders = radio('reports')!.closest('[role="radiogroup"]')!;
    expect(
      document.getElementById(folders.getAttribute('aria-labelledby') ?? '')
        ?.textContent
    ).toBe('Choose a folder in OneDrive');
    expect(radio('models')).toBeDefined();
    expect(newFolderName()).toBeNull();

    await click(radio('New folder'));
    expect(newFolderName()?.value).toBe('dagboard.workspace');
    await type(newFolderName(), ' ');
    expect(button('Use this folder')?.disabled).toBe(true);
    await type(newFolderName(), ' team ');
    await click(button('Use this folder'));

    expect(storage.useDriveFolder).toHaveBeenCalledWith('onedrive', {
      name: 'team',
    });
    expect(row('drive-folders')).toBeUndefined();
    expect(choice()?.value).toBe('OneDrive');
    expect(row('storage-location')).toBe('team, in OneDrive');
    expect(row('storage-folder')).toContain(lastSynced);
    expect(button('Sign out of OneDrive')).toBeDefined();
    expect(button('Sync now')).toBeDefined();
  });

  it('lists the folders at once where the browser keeps a sign-in, and keeps the workspace in one, on a browser without folders', async () => {
    const storage = fakeStorage({ drives: true, signedIn: ['dropbox'] });
    await render({ storage });
    await openSettings();
    await openChoices();
    expect(options()).toEqual(['This browser', 'OneDrive', 'Dropbox']);

    await pick('Dropbox');
    expect(storage.signInDrive).not.toHaveBeenCalled();
    await click(radio('models'));
    await click(button('Use this folder'));

    expect(storage.useDriveFolder).toHaveBeenCalledWith('dropbox', {
      id: 'f2',
    });
    expect(row('storage-location')).toBe('models, in Dropbox');
  });

  it("changes nothing when the user closes the drive's sign-in, and closes the chooser on Cancel", async () => {
    const storage = fakeStorage({ drives: true });
    storage.signInDrive!.mockResolvedValueOnce(false);
    await render({ storage });
    await openSettings();
    await pick('OneDrive');

    await click(button('Sign in to OneDrive'));

    expect(storage.driveFolders).not.toHaveBeenCalled();
    expect(row('drive-folders')).toBeUndefined();
    expect(row('storage-folder-failed')).toBeUndefined();

    await click(button('Sign in to OneDrive'));
    expect(row('drive-folders')).toBeDefined();
    await click(button('Cancel'));

    expect(row('drive-folders')).toBeUndefined();
    expect(storage.useDriveFolder).not.toHaveBeenCalled();
    expect(choice()?.value).toBe('This browser');
  });

  it("signs in again from the chooser where the drive refuses the browser's sign-in", async () => {
    const storage = fakeStorage({ drives: true, signedIn: ['onedrive'] });
    storage.driveFolders!.mockRejectedValueOnce(signInAgain(ONEDRIVE));
    await render({ storage });
    await openSettings();

    await pick('OneDrive');

    expect(row('drive-folders-failed')).toBe(
      'Sign in to OneDrive again to sync'
    );
    expect(button('Use this folder')?.disabled).toBe(true);

    await click(button('Sign in to OneDrive'));

    expect(storage.signInDrive).toHaveBeenCalledWith('onedrive');
    expect(row('drive-folders-failed')).toBeUndefined();
    await click(button('Use this folder'));
    expect(storage.useDriveFolder).toHaveBeenCalledWith('onedrive', {
      id: 'f1',
    });
  });

  it("shows the backend's message when it refuses the folder, and keeps the chooser", async () => {
    const message =
      'The folder reports has other files, and no workspace: choose an empty folder, or one that keeps a workspace';
    const storage = fakeStorage({ drives: true, signedIn: ['onedrive'] });
    storage.useDriveFolder!.mockRejectedValueOnce(
      new Response(JSON.stringify({ code: 9, message }), { status: 400 })
    );
    await render({ storage });
    await openSettings();

    await pick('OneDrive');
    await click(button('Use this folder'));

    expect(row('storage-folder-failed')).toBe(message);
    expect(row('drive-folders')).toBeDefined();
  });

  it('asks for a sign-in again for a folder in a drive, and signs out', async () => {
    const storage = fakeStorage({
      drives: true,
      folder: { drive: ONEDRIVE, access: 'prompt' },
    });
    await render({ storage });
    await click(button('Not now'));
    await openSettings();
    expect(choice()?.value).toBe('OneDrive');
    expect(row('storage-location')).toBe('workspace, in OneDrive');
    expect(row('storage-folder')).toContain(
      "Not signed in to OneDrive in this browser, so the folder doesn't sync."
    );
    expect(dialogButton('Sign out of OneDrive')).toBeUndefined();

    await click(dialogButton('Sign in to OneDrive'));

    expect(storage.allowFolder).toHaveBeenCalledTimes(1);
    expect(row('storage-folder')).toContain(lastSynced);

    await click(dialogButton('Sign out of OneDrive'));

    expect(storage.signOutDrive).toHaveBeenCalledWith('onedrive');
    expect(dialogButton('Sign in to OneDrive')).toBeDefined();
  });

  it("offers another folder in the drive when the folder isn't there anymore", async () => {
    const storage = fakeStorage({
      drives: true,
      signedIn: ['onedrive'],
      folder: { drive: ONEDRIVE, missing: true },
    });
    await render({ storage });
    await openSettings();
    expect(row('storage-folder')).toContain(
      'The folder was moved or deleted. Choose a folder.'
    );

    await click(button('Choose a folder in OneDrive'));
    await click(button('Use this folder'));

    expect(storage.useDriveFolder).toHaveBeenCalledWith('onedrive', {
      id: 'f1',
    });
    expect(row('storage-folder')).toContain(lastSynced);
  });
});

/** The error a field shows and is described by, or undefined where it isn't marked invalid. */
function fieldError(input: HTMLInputElement | null): string | undefined {
  if (input?.getAttribute('aria-invalid') !== 'true') return undefined;
  return (input.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id))
    .find((it) => it?.className.includes('error'))?.textContent ?? undefined;
}

describe("the Settings dialog's git repos", () => {
  const repoPath = () =>
    document.querySelector<HTMLInputElement>('[data-testid="repo-path"]');
  const repoBranch = () =>
    document.querySelector<HTMLInputElement>('[data-testid="repo-branch"]');
  const tokenField = () =>
    document.querySelector<HTMLInputElement>('[data-testid="host-token"]');

  it('offers a GitHub repo beside the folder, takes the repo, the branch and the token, and keeps the workspace there', async () => {
    const storage = fakeStorage({ folders: true, repos: true });
    const hostTokens = fakeHostTokens();
    await render({ storage, hostTokens: hostTokens.port });
    await openSettings();
    await openChoices();
    expect(options()).toEqual([
      'This browser',
      'GitHub',
      'Folder on this device',
    ]);

    await pick('GitHub');
    expect(row('repo-chooser')).toContain('Keep in a GitHub repo');
    // The name it suggests for a new repo, as a drive's new folder has it
    expect(repoPath()?.placeholder).toBe('owner/dagboard.workspace');
    expect(button('Use this repo')?.disabled).toBe(true);
    await type(repoPath(), 'https://github.com/ada/dagboards.git');
    // No token yet
    expect(button('Use this repo')?.disabled).toBe(true);
    await type(tokenField(), ' github-token ');
    await type(repoBranch(), ' trunk ');
    expect(row('repo-chooser')).toContain(
      'goes only to github.com, with each sync'
    );
    await click(button('Use this repo'));

    expect(hostTokens.port.set).toHaveBeenCalledWith('github.com', {
      token: ' github-token ',
    });
    expect(storage.useRepo).toHaveBeenCalledWith({
      host: 'github.com',
      path: 'ada/dagboards',
      branch: 'trunk',
    });
    // The token reached the window before the repo was named
    expect(hostTokens.port.set.mock.invocationCallOrder[0]!).toBeLessThan(
      storage.useRepo!.mock.invocationCallOrder[0]!
    );
    expect(row('repo-chooser')).toBeUndefined();
    expect(choice()?.value).toBe('GitHub');
    expect(row('storage-location')).toBe('ada/dagboards, branch trunk');
    expect(row('storage-folder')).toContain(lastSynced);

    await pick('This browser');
    await click(button('Keep in this browser only'));
    expect(storage.useBrowser).toHaveBeenCalled();
    expect(choice()?.value).toBe('This browser');
  });

  it("takes the repo's default branch and the token kept, and shows the backend's message when it refuses the repo", async () => {
    const message =
      'The repo ada/notes has other files, and no workspace: choose an empty repo, or one that keeps a workspace';
    const storage = fakeStorage({ repos: true });
    storage.useRepo!.mockRejectedValueOnce(
      new Response(JSON.stringify({ code: 9, message }), { status: 400 })
    );
    const hostTokens = fakeHostTokens(['github.com']);
    await render({ storage, hostTokens: hostTokens.port });
    await openSettings();

    await pick('GitHub');
    expect(repoPath()?.required).toBe(true);
    expect(fieldError(repoPath())).toBeUndefined();
    await type(repoPath(), 'ada');
    expect(button('Use this repo')?.disabled).toBe(true);
    // It says what's wrong, and what to type
    expect(fieldError(repoPath())).toBe(
      "That's not a GitHub repo. Type it as owner/name, or paste its URL."
    );
    await type(repoPath(), 'ada/notes');
    expect(fieldError(repoPath())).toBeUndefined();
    await click(button('Use this repo'));

    expect(hostTokens.port.set).not.toHaveBeenCalled();
    expect(storage.useRepo).toHaveBeenCalledWith({
      host: 'github.com',
      path: 'ada/notes',
    });
    expect(row('storage-folder-failed')).toBe(message);
    expect(row('repo-chooser')).toBeDefined();

    await click(button('Cancel'));
    expect(row('repo-chooser')).toBeUndefined();
    expect(choice()?.value).toBe('This browser');
  });

  it('takes a new token for a repo whose token is lost or refused, there and from the notice', async () => {
    const storage = fakeStorage({
      folders: true,
      repos: true,
      folder: {
        name: 'github.com/ada/dagboards',
        repo: { host: 'github.com', path: 'ada/dagboards', branch: 'main' },
        access: 'prompt',
      },
    });
    const hostTokens = fakeHostTokens();
    storage.status.mockImplementation(async () => ({
      ...storage.state,
      folder: {
        ...storage.state.folder!,
        access: hostTokens.tokens.has('github.com') ? 'granted' : 'prompt',
      },
    }));
    await render({ storage, hostTokens: hostTokens.port });
    expect(notice()?.textContent).toContain(
      'The workspace is kept in the repo ada/dagboards on GitHub too.'
    );

    await click(button('Add token'));

    expect(storage.allowFolder).not.toHaveBeenCalled();
    expect(notice()).toBeNull();
    expect(row('storage-folder')).toContain(
      "No GitHub token in this browser, or GitHub refused it, so the repo doesn't sync."
    );
    expect(
      dialogButton('Allow access to github.com/ada/dagboards')
    ).toBeUndefined();
    expect(button('Use token')?.disabled).toBe(true);
    await type(tokenField(), 'new-token');
    await click(button('Use token'));

    expect(hostTokens.tokens.get('github.com')).toBe('new-token');
    expect(row('repo-token')).toBeUndefined();
    expect(row('storage-folder')).toContain(lastSynced);
  });

  it("says which token the repo syncs with, takes one of its own for this repo alone, and forgets it to sync with the host's again", async () => {
    const storage = fakeStorage({
      repos: true,
      folder: {
        name: 'github.com/ada/dagboards',
        repo: { host: 'github.com', path: 'ada/dagboards', branch: 'main' },
      },
    });
    const hostTokens = fakeHostTokens(['github.com']);
    let own = { set: false, remember: true };
    const port = {
      ...hostTokens.port,
      repoStatus: vi.fn(async () => own),
      setRepo: vi.fn(async (_repo: unknown, { token }: { token?: string }) => {
        own = { ...own, set: own.set || token !== undefined };
        return own;
      }),
      clearRepo: vi.fn(async () => {
        own = { ...own, set: false };
      }),
    };
    await render({ storage, hostTokens: port });
    await openSettings();
    expect(port.repoStatus).toHaveBeenCalledWith({ host: 'github.com', path: 'ada/dagboards' });
    expect(row('repo-token-used')).toBe('Uses your GitHub token.');

    await click(button('Use a different token for this repo'));
    expect(row('repo-own-token')).toContain('A token for this repo alone');
    await type(tokenField(), 'fine-grained-token-for-ada');
    const read = storage.status.mock.calls.length;
    await click(button('Use token'));

    expect(port.setRepo).toHaveBeenCalledWith({ host: 'github.com', path: 'ada/dagboards' }, { token: 'fine-grained-token-for-ada' });
    expect(hostTokens.port.set).not.toHaveBeenCalled();
    // The folder's status is read again, as the monoserver syncs with it at once
    expect(storage.status.mock.calls.length).toBeGreaterThan(read);
    expect(row('repo-token-used')).toBe('Uses a token of its own.');
    expect(tokenField()?.value).toBe('');
    expect(button('Replace token')).toBeDefined();

    await click(button('Forget token'));
    expect(port.clearRepo).toHaveBeenCalledWith({ host: 'github.com', path: 'ada/dagboards' });
    expect(hostTokens.port.clear).not.toHaveBeenCalled();
    expect(row('repo-token-used')).toBe('Uses your GitHub token.');
  });

  it("takes a new token of the repo's own where the host refused it, in place of the host's", async () => {
    const storage = fakeStorage({
      repos: true,
      folder: {
        name: 'github.com/ada/dagboards',
        repo: { host: 'github.com', path: 'ada/dagboards', branch: 'main' },
        access: 'prompt',
      },
    });
    const hostTokens = fakeHostTokens(['github.com']);
    const port = {
      ...hostTokens.port,
      repoStatus: vi.fn(async () => ({ set: true, remember: true })),
      setRepo: vi.fn(async () => ({ set: true, remember: true })),
      clearRepo: vi.fn(async () => {}),
    };
    await render({ storage, hostTokens: port });
    await openSettings();
    // One field, the prompt's, which replaces the repo's own
    expect(row('repo-own-token')).toBeUndefined();
    expect(row('repo-token')).toContain('A token for this repo alone');
    await type(tokenField(), 'new-fine-grained-token');
    await click(button('Use token'));
    expect(port.setRepo).toHaveBeenCalledWith({ host: 'github.com', path: 'ada/dagboards' }, { token: 'new-fine-grained-token' });
    expect(hostTokens.port.set).not.toHaveBeenCalled();
  });

  it("reads the repo from its URL as the host's page gives it, with a query or fragment", () => {
    for (const typed of [
      'https://github.com/ada/dagboards?tab=readme-ov-file',
      'https://github.com/ada/dagboards#readme',
      'github.com/ada/dagboards/?tab=readme-ov-file#readme',
      'ada/dagboards.git',
    ]) {
      expect(typedRepoPath('github.com', typed), typed).toBe('ada/dagboards');
    }
    expect(
      typedRepoPath(
        'gitlab.com',
        'https://gitlab.com/team/research/dagboards?ref_type=heads'
      )
    ).toBe('team/research/dagboards');
  });

  it('offers a GitLab project beside a GitHub repo, which may be in groups within groups', async () => {
    const storage = fakeStorage({ repos: ['github.com', 'gitlab.com'] });
    const hostTokens = fakeHostTokens(['gitlab.com']);
    await render({ storage, hostTokens: hostTokens.port });
    await openSettings();
    await openChoices();
    expect(options()).toEqual(['This browser', 'GitHub', 'GitLab']);

    await pick('GitLab');
    expect(repoPath()?.placeholder).toBe('group/dagboard.workspace');
    await type(repoPath(), 'dagboards');
    expect(fieldError(repoPath())).toBe(
      "That's not a GitLab repo. Type it as group/name, or paste its URL."
    );
    await type(repoPath(), 'https://gitlab.com/team/research/dagboards');
    await click(button('Use this repo'));

    expect(hostTokens.port.set).not.toHaveBeenCalled();
    expect(storage.useRepo).toHaveBeenCalledWith({
      host: 'gitlab.com',
      path: 'team/research/dagboards',
    });
    expect(row('storage-location')).toBe(
      'team/research/dagboards, branch main'
    );
  });

  it('connects GitHub with one click, in place of a token, and says where to pick the repos its app reaches', async () => {
    const storage = fakeStorage({ repos: true });
    const install = 'https://github.com/apps/dagboard-ai/installations/new';
    const hostTokens = fakeHostTokens([], [{ host: 'github.com', install }]);
    await render({ storage, hostTokens: hostTokens.port });
    await openSettings();

    await pick('GitHub');
    await type(repoPath(), 'ada/dagboards');
    expect(button('Use this repo')?.disabled).toBe(true);
    expect(
      row('repo-chooser')!
    ).toContain('dagboard.ai reaches only the repos you install its app on.');
    expect(
      document
        .querySelector<HTMLAnchorElement>('[data-testid="host-connect"] a')
        ?.getAttribute('href')
    ).toBe(install);
    await click(button('Connect GitHub'));

    expect(hostTokens.port.signIn).toHaveBeenCalledWith('github.com', 'write');
    expect(row('repo-chooser')).toContain('Connected to GitHub.');
    expect(tokenField()).toBeNull();
    await click(button('Use this repo'));
    expect(hostTokens.port.set).not.toHaveBeenCalled();
    expect(storage.useRepo).toHaveBeenCalledWith({
      host: 'github.com',
      path: 'ada/dagboards',
    });
  });

  it("takes a sign-in for a repo whose token is lost, and shows the host's refusal", async () => {
    const storage = fakeStorage({
      repos: true,
      folder: {
        name: 'github.com/ada/dagboards',
        repo: { host: 'github.com', path: 'ada/dagboards', branch: 'main' },
        access: 'prompt',
      },
    });
    const hostTokens = fakeHostTokens([], [{ host: 'github.com' }]);
    storage.status.mockImplementation(async () => ({
      ...storage.state,
      folder: {
        ...storage.state.folder!,
        access: hostTokens.tokens.has('github.com') ? 'granted' : 'prompt',
      },
    }));
    hostTokens.port.signIn!.mockRejectedValueOnce(
      new Response(
        JSON.stringify({ code: 7, message: 'GitHub refused the app\'s sign-in' }),
        { status: 403 }
      )
    );
    await render({ storage, hostTokens: hostTokens.port });
    await click(button('Add token'));

    await click(button('Connect GitHub'));
    expect(row('host-connect')).toContain("GitHub refused the app's sign-in");
    await click(button('Connect GitHub'));
    expect(row('repo-token')).toBeUndefined();
    expect(row('storage-folder')).toContain(lastSynced);
  });

  it("offers no repo without the port's repos", async () => {
    await render({ storage: fakeStorage({ folders: true }) });
    await openSettings();
    await openChoices();
    expect(options()).not.toContain('GitHub');
  });
});

describe("the Settings dialog's git servers by URL", () => {
  const repoUrl = () =>
    document.querySelector<HTMLInputElement>('[data-testid="repo-url"]');
  const tokenField = () =>
    document.querySelector<HTMLInputElement>('[data-testid="host-token"]');
  const LOCAL = 'http://localhost:3000';

  it('groups GitHub, GitLab, a server by URL and one on this device under Git server, and keeps the workspace on a server by its https URL with no token', async () => {
    const storage = fakeStorage({
      repos: ['github.com', 'gitlab.com'],
      servers: true,
    });
    const hostTokens = fakeHostTokens();
    await render({ storage, hostTokens: hostTokens.port });
    await openSettings();
    await openChoices();
    expect(options()).toEqual([
      'This browser',
      'GitHub',
      'GitLab',
      'Git server by URL',
      'Git server on this device',
    ]);
    expect(document.querySelector('[role="listbox"]')?.textContent).toMatch(
      /^This browserGit serverGitHub/
    );

    await pick('Git server by URL');
    expect(row('repo-chooser')).toContain('Keep in a repo on a git server');
    expect(repoUrl()?.placeholder).toBe(
      'https://git.example.com/ada/dagboard.workspace.git'
    );
    // Plain HTTP reaches only this device, and a URL names a repo
    for (const typed of [
      'http://git.example.com/ada/dagboards.git',
      'https://git.example.com/',
      'https://ada:secret@git.example.com/ada/dagboards.git',
      'git.example.com/ada/dagboards.git',
    ]) {
      await type(repoUrl(), typed);
      expect(button('Use this repo')?.disabled, typed).toBe(true);
      expect(fieldError(repoUrl()), typed).toBe("That's not a repo's https URL.");
    }
    expect(repoUrl()?.required).toBe(true);
    await type(repoUrl(), ' https://git.example.com/ada/dagboards.git/ ');
    expect(fieldError(repoUrl())).toBeUndefined();
    // The server's own token, which it may not ask for
    expect(row('repo-chooser')).toContain(
      'goes only to https://git.example.com, with each sync'
    );
    expect(tokenField()?.placeholder).toBe(
      'Paste your git.example.com token'
    );
    expect(button('Use this repo')?.disabled).toBe(false);
    await click(button('Use this repo'));

    expect(hostTokens.port.set).not.toHaveBeenCalled();
    expect(storage.useRepo).toHaveBeenCalledWith({
      host: 'https://git.example.com',
      path: 'ada/dagboards.git',
    });
    expect(row('repo-chooser')).toBeUndefined();
    expect(choice()?.value).toBe('Git server by URL');
    expect(row('storage-location')).toBe(
      'https://git.example.com/ada/dagboards.git, branch main'
    );
  });

  it("keeps the workspace on a server on this device, with the server's own token and a branch", async () => {
    const storage = fakeStorage({ repos: true, servers: true });
    const hostTokens = fakeHostTokens(['github.com']);
    await render({ storage, hostTokens: hostTokens.port });
    await openSettings();

    await pick('Git server on this device');
    expect(row('repo-chooser')).toContain(
      'Keep in a repo on a git server on this device'
    );
    for (const typed of [
      'https://git.example.com/ada/dagboards.git',
      'http://192.168.1.20:3000/ada/dagboards.git',
      'http://localhost:3000/',
    ]) {
      await type(repoUrl(), typed);
      expect(button('Use this repo')?.disabled, typed).toBe(true);
      expect(fieldError(repoUrl()), typed).toBe(
        "That's not a repo URL on this device."
      );
    }
    await type(repoUrl(), `${LOCAL}/ada/dagboards.git`);
    expect(fieldError(repoUrl())).toBeUndefined();
    // GitHub's token is GitHub's alone
    expect(tokenField()?.placeholder).toBe('Paste your localhost:3000 token');
    await type(tokenField(), 'server-token');
    await type(
      document.querySelector<HTMLInputElement>('[data-testid="repo-branch"]'),
      'trunk'
    );
    await click(button('Use this repo'));

    expect(hostTokens.port.set).toHaveBeenCalledWith(LOCAL, {
      token: 'server-token',
    });
    expect(storage.useRepo).toHaveBeenCalledWith({
      host: LOCAL,
      path: 'ada/dagboards.git',
      branch: 'trunk',
    });
    expect(hostTokens.port.set.mock.invocationCallOrder[0]!).toBeLessThan(
      storage.useRepo!.mock.invocationCallOrder[0]!
    );
    expect(choice()?.value).toBe('Git server on this device');
    expect(row('storage-location')).toBe(
      `${LOCAL}/ada/dagboards.git, branch trunk`
    );
  });

  it('takes a new token for a server that refused its token, there and from the notice', async () => {
    const storage = fakeStorage({
      repos: true,
      servers: true,
      folder: {
        name: `${LOCAL}/ada/dagboards.git`,
        repo: { host: LOCAL, path: 'ada/dagboards.git', branch: 'main' },
        access: 'prompt',
      },
    });
    const hostTokens = fakeHostTokens();
    storage.status.mockImplementation(async () => ({
      ...storage.state,
      folder: {
        ...storage.state.folder!,
        access: hostTokens.tokens.has(LOCAL) ? 'granted' : 'prompt',
      },
    }));
    await render({ storage, hostTokens: hostTokens.port });
    expect(notice()?.textContent).toContain(
      'The workspace is kept in the repo ada/dagboards.git on localhost:3000 too.'
    );

    await click(button('Add token'));
    expect(choice()?.value).toBe('Git server on this device');
    expect(row('storage-folder')).toContain(
      "No localhost:3000 token in this browser, or localhost:3000 refused it, so the repo doesn't sync."
    );
    await type(tokenField(), 'new-token');
    await click(button('Use token'));

    expect(hostTokens.tokens.get(LOCAL)).toBe('new-token');
    expect(row('repo-token')).toBeUndefined();
    expect(row('storage-folder')).toContain(lastSynced);
  });

  it("offers another repo on the server when the branch isn't there anymore", async () => {
    const storage = fakeStorage({
      repos: true,
      servers: true,
      folder: {
        name: 'https://git.example.com/ada/dagboards.git',
        repo: {
          host: 'https://git.example.com',
          path: 'ada/dagboards.git',
          branch: 'main',
        },
        missing: true,
      },
    });
    await render({ storage, hostTokens: fakeHostTokens().port });
    await openSettings();

    await click(button('Choose a git.example.com repo'));
    await type(repoUrl(), 'https://git.example.com/ada/models.git');
    await click(button('Use this repo'));
    expect(storage.useRepo).toHaveBeenCalledWith({
      host: 'https://git.example.com',
      path: 'ada/models.git',
    });
  });

  it("offers no server by URL without the port's git servers", async () => {
    await render({
      storage: fakeStorage({ repos: true }),
      hostTokens: fakeHostTokens().port,
    });
    await openSettings();
    await openChoices();
    expect(options()).toEqual(['This browser', 'GitHub']);
  });
});

describe("the Settings dialog's dagboard.ai account", () => {
  it('offers the account after the drives, signs in from the click, and keeps the workspace in a folder there', async () => {
    const storage = fakeStorage({ folders: true, drives: true, account: true });
    await render({ storage });
    await openSettings();
    await openChoices();
    expect(options()).toEqual([
      'This browser',
      'OneDrive',
      'Dropbox',
      'Folder on this device',
      'dagboard.ai account',
    ]);

    await pick('dagboard.ai account');
    await click(button('Sign in to your dagboard.ai account'));

    expect(storage.signInDrive).toHaveBeenCalledWith('dagboard');
    expect(row('drive-folders')).toContain(
      'Choose a folder in your dagboard.ai account'
    );
    expect(row('drive-folders')).toContain(
      'The dagboard.ai account keeps the workspace in a folder only you can open, in each browser you sign in to.'
    );
    await click(button('Use this folder'));

    expect(storage.useDriveFolder).toHaveBeenCalledWith('dagboard', {
      id: 'f1',
    });
    expect(choice()?.value).toBe('dagboard.ai account');
    expect(row('storage-location')).toBe(
      'reports, in your dagboard.ai account'
    );
    expect(button('Sign out of your dagboard.ai account')).toBeDefined();
  });

  it('names the account alone, where the app offers no drive', async () => {
    await render({ storage: fakeStorage({ account: true }) });
    await openSettings();
    await openChoices();
    expect(options()).toEqual(['This browser', 'dagboard.ai account']);
  });

  it('asks for a sign-in to the account again for a folder kept there', async () => {
    const storage = fakeStorage({
      account: true,
      folder: { drive: ACCOUNT, access: 'prompt' },
    });
    await render({ storage });
    expect(notice()?.textContent).toContain(
      'The workspace is kept in the folder workspace in your dagboard.ai account too. Until you sign in to your dagboard.ai account in this browser'
    );
    await click(button('Not now'));
    await openSettings();

    expect(row('storage-folder')).toContain(
      "Not signed in to your dagboard.ai account in this browser, so the folder doesn't sync."
    );
    await click(dialogButton('Sign in to your dagboard.ai account'));
    expect(storage.allowFolder).toHaveBeenCalledTimes(1);
    expect(row('storage-folder')).toContain(lastSynced);
  });
});

describe("the library's name, asked for before others reach the workspace", () => {
  const libraryName = () =>
    document.querySelector<HTMLInputElement>(
      '[data-testid="storage-library-name"]'
    );
  const repoPath = () =>
    document.querySelector<HTMLInputElement>('[data-testid="repo-path"]');

  it("asks for a name from the repo's, while the library is unnamed, and keeps the workspace there with the name typed", async () => {
    const storage = fakeStorage({ repos: true });
    storage.state.unnamedLibrary = true;
    await render({ storage, hostTokens: fakeHostTokens(['github.com']).port });
    await openSettings();

    await pick('GitHub');
    await type(repoPath(), 'https://github.com/ada/dagboards');
    expect(libraryName()?.value).toBe('ada_dagboards');
    expect(libraryName()?.required).toBe(true);
    expect(row('repo-chooser')).toContain(
      "Others will reach the workspace there, so name its library first: its bricks' files go in a folder of this name, as in ada_dagboards/double.py."
    );

    // A name that isn't a lower-case package's, or is the unnamed one, keeps the repo from being used
    for (const [name, error] of [
      ['Rates', 'Use lower case: a library name has lower-case letters, digits and _.'],
      ['class', "class is one of Python's keywords: pick another name."],
      ['workspace', "Every workspace's library is called workspace until it's named: pick another name."],
    ]) {
      await type(libraryName(), name!);
      expect(fieldError(libraryName()), name).toBe(error);
      expect(button('Use this repo')?.disabled, name).toBe(true);
    }

    await type(libraryName(), ' ada_rates ');
    expect(fieldError(libraryName())).toBeUndefined();
    await click(button('Use this repo'));
    expect(storage.useRepo).toHaveBeenCalledWith({
      host: 'github.com',
      path: 'ada/dagboards',
      library: 'ada_rates',
    });
  });

  it("asks for one from a drive's folder, but not for the account's, which no one else opens", async () => {
    const storage = fakeStorage({
      drives: true,
      account: true,
      signedIn: ['dropbox', ACCOUNT.id],
    });
    storage.state.unnamedLibrary = true;
    await render({ storage });
    await openSettings();

    await pick('Dropbox');
    await click(radio('models'));
    expect(libraryName()?.value).toBe('models');
    await click(radio('New folder'));
    expect(libraryName()?.value).toBe('dagboard_workspace');
    await click(radio('models'));
    await click(button('Use this folder'));
    expect(storage.useDriveFolder).toHaveBeenLastCalledWith(
      'dropbox',
      { id: 'f2' },
      { library: 'models' }
    );

    await pick('dagboard.ai account');
    await click(radio('reports'));
    expect(libraryName()).toBeNull();
    await click(button('Use this folder'));
    expect(storage.useDriveFolder).toHaveBeenLastCalledWith(ACCOUNT.id, {
      id: 'f1',
    });
  });

  it('asks for no name where the library has one, or the workspace has no bricks', async () => {
    const storage = fakeStorage({ repos: true });
    await render({ storage, hostTokens: fakeHostTokens(['github.com']).port });
    await openSettings();

    await pick('GitHub');
    await type(repoPath(), 'ada/dagboards');
    expect(libraryName()).toBeNull();
    await click(button('Use this repo'));
    expect(storage.useRepo).toHaveBeenCalledWith({
      host: 'github.com',
      path: 'ada/dagboards',
    });
  });
});

describe("the notice on the folder's access", () => {
  it('asks once the browser wants access again, and goes once allowed', async () => {
    const storage = fakeStorage({
      folders: true,
      folder: { access: 'prompt' },
    });
    await render({ storage });
    expect(notice()?.textContent).toContain('Allow access to workspace');
    expect(notice()?.textContent).toContain(
      'until you allow it changes stay only in this browser.'
    );

    await click(button('Allow access'));

    expect(storage.allowFolder).toHaveBeenCalledTimes(1);
    expect(notice()).toBeNull();
  });

  it("sits beside the page, so the page's Escape still leaves the full view while it shows", async () => {
    const storage = fakeStorage({
      folders: true,
      folder: { access: 'prompt' },
    });
    await render({ storage });
    expect(notice()).not.toBeNull();
    expect(notice()!.getAttribute('role')).toBe('dialog');
    expect(document.querySelector(OVER_THE_PAGE)).toBeNull();

    // The dagboard's full view, on beside the card
    function FullView() {
      useFullView(true);
      return null;
    }
    const page = document.createElement('div');
    document.body.appendChild(page);
    const pageRoot = createRoot(page);
    try {
      act(() => pageRoot.render(<FullView />));
      act(() => useLayoutStore.getState().setDashboardFullView(true));
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      });
      expect(useLayoutStore.getState().dashboardFullView).toBe(false);
      expect(notice()).not.toBeNull();
    } finally {
      act(() => pageRoot.unmount());
      page.remove();
      useLayoutStore.getState().setDashboardFullView(false);
    }
  });

  it('asks for a sign-in again to the drive of a folder kept there, and goes once signed in', async () => {
    const storage = fakeStorage({
      drives: true,
      folder: { drive: DROPBOX, access: 'prompt' },
    });
    await render({ storage });
    expect(notice()?.textContent).toContain('Sign in to Dropbox');
    expect(notice()?.textContent).toContain(
      'The workspace is kept in the folder workspace in Dropbox too. Until you sign in to Dropbox in this browser, changes stay only in this browser.'
    );

    await click(button('Sign in'));

    expect(storage.allowFolder).toHaveBeenCalledTimes(1);
    expect(notice()).toBeNull();
  });

  it('shows once per visit, and again in a new tab', async () => {
    const storage = fakeStorage({
      folders: true,
      folder: { access: 'prompt' },
    });
    await render({ storage });

    await click(button('Not now'));
    expect(notice()).toBeNull();
    // The dialog reads the status again
    await openSettings();
    expect(row('storage-folder')).toContain('The browser asks for access');
    expect(notice()).toBeNull();
    expect(storage.allowFolder).not.toHaveBeenCalled();

    act(() => root.unmount());
    queryClient.clear();
    useOverlayStore.setState({ activeOverlay: null });
    root = createRoot(container);
    await render({ storage });
    expect(notice()).not.toBeNull();
  });

  it("stays, with the backend's message, when the sync fails", async () => {
    const storage = fakeStorage({
      folders: true,
      folder: { access: 'prompt' },
    });
    storage.allowFolder!.mockRejectedValueOnce(
      new Response(
        JSON.stringify({ code: 13, message: 'The folder could not be read' }),
        { status: 500 }
      )
    );
    await render({ storage });

    await click(button('Allow access'));

    expect(notice()?.textContent).toContain('The folder could not be read');
    expect(button('Allow access')).toBeDefined();
  });

  it('offers to upgrade a folder in the earlier layout, and goes once upgraded', async () => {
    const storage = fakeStorage({ folders: true, folder: { upgrade: true } });
    await render({ storage });
    expect(notice()).toBeNull();
    expect(upgradeNotice()?.textContent).toContain('Upgrade workspace');
    expect(upgradeNotice()?.textContent).toContain(
      "until it's upgraded changes stay only in this browser. Its old files move to its conflicts folder."
    );

    await click(button('Upgrade folder'));

    expect(storage.upgradeFolder).toHaveBeenCalledTimes(1);
    expect(upgradeNotice()).toBeNull();
  });

  it('offers the upgrade once the user allows access to a folder in the earlier layout', async () => {
    const storage = fakeStorage({
      folders: true,
      folder: { access: 'prompt', upgrade: true },
    });
    await render({ storage });
    expect(upgradeNotice()).toBeNull();

    await click(button('Allow access'));

    expect(notice()).toBeNull();
    expect(upgradeNotice()).not.toBeNull();
    expect(storage.upgradeFolder).not.toHaveBeenCalled();
  });

  it('offers the upgrade once per visit, and not without the port', async () => {
    const storage = fakeStorage({ folders: true, folder: { upgrade: true } });
    await render({ storage });

    await click(button('Not now'));
    expect(upgradeNotice()).toBeNull();
    await openSettings();
    expect(row('storage-folder')).toContain('older layout');
    expect(upgradeNotice()).toBeNull();
    expect(storage.upgradeFolder).not.toHaveBeenCalled();

    act(() => root.unmount());
    queryClient.clear();
    useOverlayStore.setState({ activeOverlay: null });
    root = createRoot(container);
    await render({ storage: fakeStorage({ folder: { upgrade: true } }) });
    expect(upgradeNotice()).toBeNull();
  });

  it('says a sync stopped for the review, and opens Storage, whose sync row shows it', async () => {
    const storage = fakeStorage({
      folders: true,
      folder: {
        review: { deleted: [{ kind: 'dagboard', name: 'Prices' }], replaced: [] },
      },
    });
    await render({ storage });
    const card = document.querySelector('[aria-label="Sync review"]');
    expect(card?.textContent).toContain('Sync paused');
    expect(card?.textContent).toContain(
      "so the workspace doesn't sync with workspace until you review it."
    );

    await click(button('Review sync'));

    expect(row('storage-sync-review')).toContain('1 dagboard: Prices');
    expect(storage.confirmSync).not.toHaveBeenCalled();
  });

  it("says the first sync with a folder just chosen waits for its review, and opens Storage, whose sync row shows it", async () => {
    const storage = fakeStorage({
      folders: true,
      folder: {
        lastSync: undefined,
        review: {
          deleted: [],
          replaced: [],
          first: { toFolder: [], toBrowser: [{ kind: 'dagboard', name: 'Prices' }] },
        },
      },
    });
    await render({ storage });
    const card = document.querySelector('[aria-label="Sync review"]');
    expect(card?.textContent).toContain('Sync paused');
    expect(card?.textContent).toContain(
      "The workspace doesn't sync with workspace until you review what its first sync adds to it and to this browser."
    );

    await click(button('Review sync'));

    expect(row('storage-sync-review')).toContain(
      'The first sync with workspace adds these to this browser from it:'
    );
    expect(row('storage-sync-review')).toContain('1 dagboard: Prices');
    expect(storage.confirmSync).not.toHaveBeenCalled();
  });

  it('says the first sync waits for the user to choose a workspace, where the folder keeps another one', async () => {
    const storage = fakeStorage({
      folders: true,
      folder: {
        lastSync: undefined,
        review: {
          deleted: [],
          replaced: [],
          first: {
            toFolder: [{ kind: 'dagboard', name: 'Prices' }],
            toBrowser: [{ kind: 'dagboard', name: 'Rates' }],
            another: true,
          },
        },
      },
    });
    await render({ storage });
    const card = document.querySelector('[aria-label="Sync review"]');
    expect(card?.textContent).toContain(
      "The workspace doesn't sync with workspace, which keeps another workspace, until you choose which one to keep."
    );

    await click(button('Review sync'));

    expect(row('storage-sync-review')).toContain('The one in workspace has:');
    expect(storage.confirmSync).not.toHaveBeenCalled();
  });

  it('is not shown while the app may sync the folder, or where the port asks for no access', async () => {
    await render({ storage: fakeStorage({ folders: true, folder: {} }) });
    expect(notice()).toBeNull();

    act(() => root.unmount());
    queryClient.clear();
    root = createRoot(container);
    await render({ storage: fakeStorage({ folder: { access: 'prompt' } }) });
    expect(notice()).toBeNull();
  });
});

describe('the request to keep the workspace', () => {
  it("is made once per tab, after the tab's first dagboard save", async () => {
    const storage = fakeStorage({ grants: false });
    await render({ storage });
    expect(storage.persist).not.toHaveBeenCalled();

    await saveDagboard();
    expect(storage.persist).toHaveBeenCalledTimes(1);

    await saveDagboard();
    await saveBrick();
    expect(storage.persist).toHaveBeenCalledTimes(1);
  });

  it("is made after the tab's first brick save", async () => {
    const storage = fakeStorage();
    await render({ storage });

    await saveBrick();

    expect(storage.persist).toHaveBeenCalledTimes(1);
  });

  it('is made again by a new tab, which has a backend of its own', async () => {
    const first = fakeStorage({ grants: false });
    await render({ storage: first });
    await saveDagboard();
    act(() => root.unmount());

    const second = fakeStorage({ grants: false });
    root = createRoot(container);
    await render({ storage: second });
    await saveDagboard();

    expect(first.persist).toHaveBeenCalledTimes(1);
    expect(second.persist).toHaveBeenCalledTimes(1);
  });

  it('is not made once the workspace is persisted', async () => {
    const storage = fakeStorage({ persisted: true });
    await render({ storage });

    await saveDagboard();

    expect(storage.status).toHaveBeenCalled();
    expect(storage.persist).not.toHaveBeenCalled();
  });

  it("is not made after a settings save or the export reminder's save", async () => {
    const storage = fakeStorage();
    await render({ storage });

    await act(() =>
      savers.settings.mutateAsync({
        change: () => ({
          displayKeyboardShortcuts: true,
          colorScheme: 'dark',
          favoriteDashboards: [],
          spotlightResults: 'global',
          functionPage: { runOnSave: false },
        }),
      })
    );
    await act(() => savers.reminder({ lastExport: new Date().toISOString() }));
    await settle();

    expect(stored).not.toBeNull();
    expect(storage.persist).not.toHaveBeenCalled();
  });

  it('is not made after a save that fails', async () => {
    const storage = fakeStorage();
    await render({
      storage,
      dagboardRepository: {
        listSummaries: async () => [],
        put: async () => {
          throw new Response(null, { status: 500 });
        },
      },
    });

    await expect(saveDagboard()).rejects.toBeInstanceOf(Response);

    expect(storage.persist).not.toHaveBeenCalled();
  });

  it('is not made without the port, and the save still succeeds', async () => {
    await render({});

    await saveDagboard();

    expect(savers.dagboard.isSuccess).toBe(true);
  });
});

describe("the first save's warning", () => {
  it('shows after the first dagboard save while the workspace is kept in this browser', async () => {
    await render({ storage: fakeStorage() });

    await saveDagboard();

    expect(warning()?.textContent).toBe(WARNING);
  });

  it('stays away while the workspace is kept in a folder too, and shows on the first save once it no longer is', async () => {
    const storage = fakeStorage({ folders: true, folder: {} });
    await render({ storage });

    await saveDagboard();
    expect(warning()).toBeNull();
    expect(storage.status).toHaveBeenCalled();
    expect(stored).toBeNull();

    // Kept in this browser alone
    storage.state.location = 'browser';
    delete storage.state.folder;
    await saveDagboard();

    expect(warning()?.textContent).toBe(WARNING);
  });

  it('shows when the port fails to give the status, and without the port', async () => {
    const storage = fakeStorage();
    storage.status.mockRejectedValue(new Error('gone'));
    await render({ storage });
    await saveDagboard();
    expect(warning()).not.toBeNull();

    act(() => root.unmount());
    queryClient.clear();
    stored = null;
    document.body.innerHTML = '';
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await render({});
    await saveDagboard();
    expect(warning()).not.toBeNull();
  });

  it("isn't asked for by a brick's save or a settings save", async () => {
    await render({ storage: fakeStorage() });

    await saveBrick();
    await act(() => savers.reminder({ lastExport: new Date().toISOString() }));
    await settle();

    expect(warning()).toBeNull();
  });
});

describe('formatBytes', () => {
  it.each([
    [0, '0 bytes'],
    [512, '512 bytes'],
    [15_780_000, '15.8 MB'],
    [2_147_483_648, '2.1 GB'],
  ])('writes %d as %s', (bytes, text) => {
    expect(formatBytes(bytes)).toBe(text);
  });
});
