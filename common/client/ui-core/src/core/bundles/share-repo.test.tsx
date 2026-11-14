// @vitest-environment jsdom
// Share via git over a fake backend: its row in Settings' Your data, which opens its modal
// in the dialog's place; the repo's URL, saved on Enter or on leaving the field, refused when it
// isn't a repo's on GitHub or GitLab, and in the git commands and the README's line; the app's
// commit and push, with the host's token, a branch that moved and the push's failures; the
// folder, as "Kept in" keeps it, where the browser can keep one, and no zip where it can't;
// the cloud option, which keeps the workspace in a folder in a cloud drive and says how to
// share it there; each dagboard's link once the URL names a repo; and each
// dagboard's "Commit its latest results". Also the commands, the URL's check, a dagboard's link
// and what a push says on their own.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import {
  Code,
  errorResponse,
  type HostTokens,
  type HostTokenStatus,
  type NamedObjectMetadataJson,
  type WorkspaceStorageStatus,
} from '@microquant/api-core';
import type { PushRepoRequest, RepoPush } from '@microquant/contracts/bundles';
import type { UserSettingsJson } from '@microquant/contracts/shared/settings';
import { QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendProvider } from '../backend/BackendProvider.tsx';
import { fakeBackend, type FakePorts } from '../backend/fake-backend.ts';
import useOverlayStore from '../hooks/useOverlayStore.ts';
import {
  ShellSlotsProvider,
  type ShellSlots,
} from '../layouts/main-layout/ShellSlots.tsx';
import type { Scope } from '../tenant/scope.ts';
import { TenantProvider } from '../tenant/TenantProvider.tsx';
import { openSettings } from '../user-settings/openSettings.ts';
import SettingsDialog from '../user-settings/SettingsDialog.tsx';
import { queryClient } from '../utils/queryClient.tsx';
import {
  commitLink,
  dagboardLink,
  gitCommands,
  pushSummary,
  REMOTE_PLACEHOLDER,
  remoteError,
  TOKEN_DOCS,
} from './share-repo.ts';
import { ShareRepoModal } from './ShareRepoModal.tsx';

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
  // unused here
  links: {} as Scope['links'],
};

const ZIP = new Uint8Array([80, 75, 3, 4]);
const BROWSER: WorkspaceStorageStatus = { location: 'browser', persisted: true };
const ONEDRIVE = { id: 'onedrive', name: 'OneDrive' } as const;
const DROPBOX = { id: 'dropbox', name: 'Dropbox' } as const;
const ACCOUNT = { id: 'dagboard', name: 'your dagboard.ai account' } as const;
const ADA = { host: 'github.com', path: 'ada/dagboards' } as const;
const COMMIT = 'c0ffee'.padEnd(40, '0');
const PUSHED: RepoPush = {
  kind: 'pushed',
  branch: 'main',
  commit: COMMIT,
  changed: 12,
};

/** A host's token kept as the window keeps it, by its status alone. */
function fakeTokens(start: HostTokenStatus = { set: false, remember: true }) {
  let status = start;
  return {
    status: vi.fn<HostTokens['status']>(async () => status),
    set: vi.fn<HostTokens['set']>(async (_host, { token, remember }) => {
      status = {
        set: status.set || token !== undefined,
        remember: remember ?? status.remember,
      };
      return status;
    }),
    clear: vi.fn<HostTokens['clear']>(async () => {
      status = { ...status, set: false };
    }),
  };
}

/** A dagboard as the store lists it. */
const listed = (name: string): NamedObjectMetadataJson => ({
  org: 'local',
  bucket: 'mine',
  name,
  value: {
    mtimeUtc: '2026-10-20T10:00:00.000Z',
    searchMetadata: { singleValue: {}, multiValue: {} },
  },
});

let container: HTMLDivElement;
let root: Root;
let stored: UserSettingsJson | null;
let slots: ShellSlots;
let downloads: string[];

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
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView = vi.fn();
  // jsdom has no object URLs
  Object.assign(URL, {
    createObjectURL: vi.fn(() => 'blob:1'),
    revokeObjectURL: vi.fn(),
  });
  downloads = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    if (this.download) downloads.push(this.download);
  });
  stored = null;
  slots = {};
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

/**
 * Renders the Settings dialog and Share via git's modal over a backend with bundles, the
 * dagboards given and the ports given, which may add storage.
 */
async function render(ports: FakePorts = {}, dagboards = ['Rates', 'Prices']) {
  const backend = fakeBackend({
    bundles: {
      exportRepo: vi.fn(async () => ZIP),
      pushRepo: vi.fn(async () => PUSHED),
    },
    hostTokens: fakeTokens(),
    dagboardRepository: { listSummaries: async () => dagboards.map(listed) },
    settingsRepository: {
      getUserSettings: async () => stored ?? {},
      saveUserSettings: async (_org, _bucket, settings) => {
        stored = settings;
      },
    },
    functionCatalog: { list: async () => ({ items: {} }) },
    ...ports,
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <TenantProvider scope={SCOPE}>
              <BackendProvider backend={backend}>
                <ShellSlotsProvider slots={slots}>
                  <SettingsDialog />
                  <ShareRepoModal />
                </ShellSlotsProvider>
              </BackendProvider>
            </TenantProvider>
          </MantineEmotionProvider>
        </MantineProvider>
      </QueryClientProvider>
    )
  );
  await settle();
  return backend;
}

/** Lets the queries answer and the requests settle. */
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

/** Opens Share via git's modal, as its row in Your data does. */
async function openShare() {
  await act(async () =>
    useOverlayStore.setState({ activeOverlay: { type: 'shareRepo' } })
  );
  await settle();
}

/** Chooses a way to publish, by its card: push from the app, your own git or a cloud drive. */
async function chooseWay(way: 'push' | 'git' | 'drive') {
  await click(document.querySelector(`[data-way="${way}"]`));
}

/** The ways to publish, by their cards, in order. */
const ways = () =>
  [...document.querySelectorAll<HTMLElement>('[data-way]')].map(
    (card) => card.dataset.way
  );

/** Share via git's modal, by its title: the Settings dialog has a row of that name. */
const modal = () =>
  [...document.querySelectorAll('.mantine-Modal-title')]
    .find((title) => title.textContent === 'Share via git')
    ?.closest('.mantine-Modal-content');
const button = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent === text
  );
const byTestId = (id: string) =>
  document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const remoteField = () => byTestId('git-remote') as HTMLInputElement | null;
const commands = () => byTestId('git-commands')?.textContent;
const styles = () =>
  stored?.siteAppearance?.styles as Record<string, unknown> | undefined;

/** Types `value` in the field, as the user does, replacing what it has. */
async function type(input: HTMLInputElement | null, value: string) {
  expect(input).not.toBeNull();
  await act(async () => {
    input!.focus();
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    )!.set!.call(input, value);
    input!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function enter(input: HTMLInputElement | null) {
  await act(async () => {
    input!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    );
  });
  await settle();
}

async function leave(input: HTMLInputElement | null) {
  await act(async () => input!.blur());
  await settle();
}

describe('Share via git', () => {
  it("isn't in Settings' Storage, which keeps the workspace in a repo instead", async () => {
    await render();
    await act(async () => openSettings('storage'));
    await settle();

    expect(byTestId('storage-advanced')).not.toBeNull();
    expect(byTestId('share-via-git')).toBeNull();
  });

  it("saves the repo's URL on Enter, and names it in the commands and the README's line", async () => {
    await render();
    await openShare();
    // Push from the app comes first, and chosen, while the workspace is in the browser
    expect(ways()).toEqual(['push', 'git']);
    expect(commands()).toBeUndefined();
    await chooseWay('git');
    expect(commands()).toBe(gitCommands());
    expect(commands()).toContain(`git remote add origin ${REMOTE_PLACEHOLDER}`);

    await type(remoteField(), '  git@github.com:ada/dagboards.git ');
    await enter(remoteField());

    expect(styles()?.gitRemote).toBe('git@github.com:ada/dagboards.git');
    expect(remoteField()!.value).toBe('git@github.com:ada/dagboards.git');
    expect(commands()).toContain(
      'git remote add origin git@github.com:ada/dagboards.git'
    );
    expect(byTestId('readme-links')?.textContent).toContain(
      'links to github.com/ada/dagboards, to open its dagboards in the app'
    );
  });

  it('takes its steps in order, numbered, each with a line at most, and keeps the longer notes behind Learn more', async () => {
    await render();
    await openShare();
    // The steps to take, numbered, and the results, which are optional, after them
    const steps = [...modal()!.querySelectorAll('[data-step-number]')].map((number) => number.parentElement?.textContent);
    expect(steps).toEqual(['1Repo URL', '2How to publish', "3Each dagboard's link"]);

    await type(remoteField(), 'https://github.com/ada/dagboards');
    await enter(remoteField());

    // Where the token goes, in sight, and who else can read it, a click away
    const kept = byTestId('host-token-kept')!;
    const more = [...kept.querySelectorAll('button')].find((b) => b.textContent === 'Learn more')!;
    expect(kept.textContent).toContain('The token stays in this browser and goes only to github.com, with each push.');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    await click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(more.textContent).toBe('Show less');
    expect(kept.textContent).toContain('Any script on this page, browser extensions included, can read it.');
  });

  it('saves a URL with a token in it without the token, which the workspace\'s files would share', async () => {
    await render();
    await openShare();
    await chooseWay('git');

    await type(
      remoteField(),
      'https://oauth2:secret-token@gitlab.com/team/dagboards.git'
    );
    await enter(remoteField());

    expect(modal()?.textContent).not.toContain(
      "That's not a GitHub or GitLab repo URL"
    );
    expect(styles()?.gitRemote).toBe('https://gitlab.com/team/dagboards.git');
    expect(remoteField()!.value).toBe('https://gitlab.com/team/dagboards.git');
    expect(modal()?.textContent).not.toContain('secret-token');
  });

  it("refuses a URL that isn't a repo's on GitHub or GitLab, saving nothing, and saves none for an empty field", async () => {
    stored = {
      siteAppearance: {
        styles: { gitRemote: 'https://gitlab.com/team/dagboards' },
      },
    };
    await render();
    await openShare();
    await chooseWay('git');
    expect(remoteField()!.value).toBe('https://gitlab.com/team/dagboards');

    await type(remoteField(), 'https://bitbucket.org/ada/dagboards');
    await leave(remoteField());

    expect(modal()?.textContent).toContain(
      "That's not a GitHub or GitLab repo URL"
    );
    expect(styles()?.gitRemote).toBe('https://gitlab.com/team/dagboards');

    await type(remoteField(), '');
    await leave(remoteField());

    expect(styles()).not.toHaveProperty('gitRemote');
    expect(commands()).toContain(REMOTE_PLACEHOLDER);
  });

  it('keeps the workspace in a folder where the browser can, as "Kept in" does, with the commands to run there', async () => {
    let status: WorkspaceStorageStatus = BROWSER;
    const folder: WorkspaceStorageStatus = {
      location: 'folder',
      folder: { name: 'dagboards', access: 'granted', conflicts: 0, skipped: 0 },
      persisted: true,
    };
    const chooseFolder = vi.fn(async () => (status = folder));
    await render({ storage: { status: async () => status, chooseFolder } });
    await openShare();
    await chooseWay('git');
    expect(modal()?.textContent).toContain('From a folder on this device');
    expect(modal()?.textContent).toContain(
      'In a terminal, in the folder the workspace is kept in:'
    );

    await click(button('Keep in a folder'));

    expect(chooseFolder).toHaveBeenCalledOnce();
    expect(modal()?.textContent).toContain(
      'In a terminal, in the folder dagboards:'
    );
    expect(modal()?.textContent).toContain(
      'The folder syncs as you work'
    );
  });

  it("shows what the first sync with the folder kept adds, with Continue and Cancel, and continues it there", async () => {
    let status: WorkspaceStorageStatus = BROWSER;
    const kept = { name: 'dagboards', access: 'granted' as const, conflicts: 0, skipped: 0 };
    const chooseFolder = vi.fn(
      async () =>
        (status = {
          location: 'folder',
          folder: {
            ...kept,
            review: {
              deleted: [],
              replaced: [],
              first: {
                toFolder: [{ kind: 'dagboard', name: 'Prices' }],
                toBrowser: [{ kind: 'brick', name: 'double' }],
              },
            },
          },
          persisted: true,
        })
    );
    const confirmSync = vi.fn(
      async () => (status = { location: 'folder', folder: kept, persisted: true })
    );
    await render({ storage: { status: async () => status, chooseFolder, confirmSync } });
    await openShare();
    await chooseWay('git');

    await click(button('Keep in a folder'));

    const review = byTestId('storage-sync-review')?.textContent;
    expect(review).toContain('The first sync with dagboards adds these to it from this browser:');
    expect(review).toContain('1 dagboard: Prices');
    expect(review).toContain('It adds these to this browser from dagboards:');
    expect(review).toContain('1 Logic Brick: double');
    expect(button('Keep them')).toBeUndefined();
    expect(button('Cancel')).toBeDefined();

    await click(button('Continue'));

    expect(confirmSync).toHaveBeenCalledOnce();
    expect(byTestId('storage-sync-review')).toBeNull();
    expect(modal()?.textContent).toContain('The folder syncs as you work');
  });

  it("says that it needs a browser that keeps a folder where this one can't, and exports no zip", async () => {
    const backend = await render({ storage: { status: async () => BROWSER } });
    await openShare();
    await chooseWay('git');
    expect(byTestId('share-repo-no-folder')?.textContent).toBe(
      'Writing to a folder on this device needs Chrome or Edge on a computer. In this browser, push from the app.'
    );
    // The app's own push needs no folder
    expect(ways()).toContain('push');
    expect(button('Keep in a folder')).toBeUndefined();
    expect(button('Export as a repo (zip)')).toBeUndefined();
    expect(modal()?.textContent).not.toContain('zip');
    expect(backend.bundles!.exportRepo).not.toHaveBeenCalled();
    expect(downloads).toEqual([]);
  });

  it('keeps the workspace in a folder in a cloud drive, in any browser, and says how to share it there', async () => {
    let status: WorkspaceStorageStatus = BROWSER;
    const signInDrive = vi.fn(async () => true);
    const useDriveFolder = vi.fn(
      async (_drive: string, folder: { id: string } | { name: string }) =>
        (status = {
          location: 'folder',
          folder: {
            name: 'name' in folder ? folder.name : folder.id,
            drive: DROPBOX,
            access: 'granted',
            conflicts: 0,
            skipped: 0,
          },
          persisted: true,
        })
    );
    await render({
      storage: {
        status: async () => status,
        drives: [ONEDRIVE, DROPBOX],
        driveSignedIn: () => false,
        signInDrive,
        driveFolders: async () => [],
        useDriveFolder,
      },
    });
    await openShare();
    expect(ways()).toEqual(['push', 'git', 'drive']);
    await chooseWay('git');
    expect(byTestId('share-repo-no-folder')?.textContent).toContain(
      'In this browser, push from the app or keep them in a cloud drive.'
    );
    await chooseWay('drive');
    expect(byTestId('storage-drives')?.textContent).toContain(
      'Also keeps the workspace in a folder in OneDrive or Dropbox, synced as you work'
    );

    await click(button('Keep in Dropbox'));
    expect(signInDrive).toHaveBeenCalledWith('dropbox');
    await click(button('Use this folder'));

    expect(useDriveFolder).toHaveBeenCalledWith('dropbox', {
      name: 'dagboard.workspace',
    });
    expect(byTestId('share-drive-location')?.textContent).toBe(
      'The folder dagboard.workspace in Dropbox'
    );
    expect(byTestId('share-drive-steps')?.textContent).toBe(
      'In Dropbox, open Apps, then dagboard.ai, select dagboard.workspace and choose Share. Others find it in their own Dropbox.'
    );
    expect(button('Keep in Dropbox')).toBeUndefined();
  });

  it('shows a folder in a drive under the cloud option alone, where the browser can keep a folder too', async () => {
    const signOutDrive = vi.fn(async () => BROWSER);
    await render({
      storage: {
        status: async () => ({
          location: 'folder',
          folder: {
            name: 'team',
            drive: ONEDRIVE,
            access: 'granted',
            conflicts: 0,
            skipped: 0,
          },
          persisted: true,
        }),
        chooseFolder: vi.fn(),
        useBrowser: vi.fn(),
        drives: [ONEDRIVE],
        signInDrive: vi.fn(),
        signOutDrive,
      },
    });
    await openShare();

    // The cloud option is chosen first, for the workspace kept there
    expect(byTestId('share-drive-steps')?.textContent).toBe(
      'In OneDrive, open My files, then Apps, then dagboard.ai, select team and choose Share. Others find it under Shared.'
    );
    expect(button('Keep in this browser only')).toBeDefined();
    await click(button('Sign out of OneDrive'));
    expect(signOutDrive).toHaveBeenCalledWith('onedrive');

    await chooseWay('git');
    expect(byTestId('storage-location')?.textContent).toBe(
      'This browser, and the folder team in OneDrive'
    );
    expect(modal()?.textContent).toContain(
      'Choose In a cloud drive to manage it.'
    );
    expect(button('Keep in this browser only')).toBeUndefined();
  });

  it('offers no drive while the workspace is kept in a folder on the device', async () => {
    await render({
      storage: {
        status: async () => ({
          location: 'folder',
          folder: {
            name: 'dagboards',
            access: 'granted',
            conflicts: 0,
            skipped: 0,
          },
          persisted: true,
        }),
        chooseFolder: vi.fn(),
        drives: [ONEDRIVE],
        signInDrive: vi.fn(),
      },
    });
    await openShare();
    // Your own git is chosen first, for the folder on the device
    expect(byTestId('storage-location')).not.toBeNull();
    await chooseWay('drive');

    expect(byTestId('share-drive-device')?.textContent).toBe(
      'The workspace is kept in the folder dagboards on this device. To use a drive instead, first keep it in this browser only.'
    );
    expect(button('Keep in OneDrive')).toBeUndefined();
  });

  it("doesn't offer the subscriber's account, which only they open", async () => {
    await render({
      storage: {
        status: async () => BROWSER,
        drives: [ONEDRIVE, ACCOUNT],
        driveSignedIn: () => false,
        signInDrive: vi.fn(),
      },
    });
    await openShare();
    await chooseWay('drive');
    expect(byTestId('storage-drives')?.textContent).toContain(
      'Also keeps the workspace in a folder in OneDrive, synced as you work'
    );
    expect(button('Keep in OneDrive')).toBeDefined();
    expect(button('Keep in your dagboard.ai account')).toBeUndefined();
  });

  it("has no cloud option where the app offers the subscriber's account alone", async () => {
    await render({
      storage: {
        status: async () => BROWSER,
        drives: [ACCOUNT],
        driveSignedIn: () => false,
        signInDrive: vi.fn(),
      },
    });
    await openShare();
    expect(ways()).toEqual(['push', 'git']);
    await chooseWay('git');
    expect(byTestId('share-repo-no-folder')?.textContent).toContain(
      'In this browser, push from the app.'
    );
  });

  it("shows a folder in the subscriber's account under Kept in, with its buttons, and offers no drive", async () => {
    const signOutDrive = vi.fn(async () => BROWSER);
    await render({
      storage: {
        status: async () => ({
          location: 'folder',
          folder: {
            name: 'team',
            drive: ACCOUNT,
            access: 'granted',
            conflicts: 0,
            skipped: 0,
          },
          persisted: true,
        }),
        chooseFolder: vi.fn(),
        useBrowser: vi.fn(),
        drives: [ONEDRIVE, ACCOUNT],
        signInDrive: vi.fn(),
        signOutDrive,
      },
    });
    await openShare();

    // Your own git is chosen first, for the folder in the account
    expect(byTestId('storage-location')?.textContent).toBe(
      'This browser, and the folder team in your dagboard.ai account'
    );
    expect(modal()?.textContent).not.toContain('Choose In a cloud drive');
    expect(button('Keep in this browser only')).toBeDefined();
    await click(button('Sign out of your dagboard.ai account'));
    expect(signOutDrive).toHaveBeenCalledWith('dagboard');

    await chooseWay('drive');
    expect(byTestId('share-drive-device')?.textContent).toBe(
      'The workspace is kept in the folder team in your dagboard.ai account, which only you can open. To use a drive instead, first keep it in this browser only.'
    );
    expect(button('Keep in OneDrive')).toBeUndefined();
  });

  it('has no cloud option where the app offers no drive', async () => {
    await render({ storage: { status: async () => BROWSER } });
    await openShare();
    expect(ways()).toEqual(['push', 'git']);
    await chooseWay('git');
    expect(byTestId('share-repo-no-folder')?.textContent).toContain(
      'In this browser, push from the app.'
    );
  });

  it('commits a dagboard\'s latest results once its box is ticked, and says what that exposes', async () => {
    stored = { siteAppearance: { styles: { committedResults: ['Rates'] } } };
    await render();
    await openShare();
    const box = (id: string) =>
      document.querySelector<HTMLInputElement>(
        `[aria-label="Commit the latest results of ${id}"]`
      );
    expect(
      [...byTestId('commit-results')!.querySelectorAll('tbody tr')].map(
        (row) => row.querySelector('td')?.textContent
      )
    ).toEqual(['Prices', 'Rates']);
    expect(box('Rates')!.checked).toBe(true);
    expect(box('Prices')!.checked).toBe(false);
    expect(modal()?.textContent).toContain(
      'which can include the data the bricks read or fetched. Anyone who can read the repo sees them'
    );

    await click(box('Prices'));
    expect(styles()?.committedResults).toEqual(['Rates', 'Prices']);
    await click(box('Rates'));
    expect(styles()?.committedResults).toEqual(['Prices']);
  });

  it('says when there are no dagboards to commit results of', async () => {
    await render({}, []);
    await openShare();
    expect(byTestId('commit-results')).toBeNull();
    expect(modal()?.textContent).toContain('No dagboards yet.');
  });

  it("shows each dagboard's link once the URL names a repo, which opens it from the default branch", async () => {
    await render();
    await openShare();
    expect(byTestId('dagboard-links')).toBeNull();
    expect(modal()?.textContent).toContain(
      "Add the URL to get each dagboard's link"
    );

    await type(remoteField(), 'https://gitlab.com/team/finance/dagboards');
    await leave(remoteField());

    const rows = [...byTestId('dagboard-links')!.querySelectorAll('tbody tr')];
    expect(rows.map((row) => row.querySelector('td')?.textContent)).toEqual([
      'Prices',
      'Rates',
    ]);
    expect(
      rows.map((row) => row.querySelector('a')?.getAttribute('href'))
    ).toEqual([
      'https://dagboard.ai/open?src=git:gitlab.com/team/finance/dagboards&dagboard=Prices',
      'https://dagboard.ai/open?src=git:gitlab.com/team/finance/dagboards&dagboard=Rates',
    ]);
    expect(rows[0]!.querySelector('a')?.textContent).toBe(
      rows[0]!.querySelector('a')?.getAttribute('href')
    );
    expect(
      document.querySelector('[aria-label="Copy the link of Rates"]')
    ).not.toBeNull();
    expect(modal()?.textContent).toContain(
      "Each link opens its dagboard from the repo's default branch"
    );
  });

  it('says when there are no dagboards to link to', async () => {
    stored = {
      siteAppearance: {
        styles: { gitRemote: 'https://github.com/ada/dagboards' },
      },
    };
    await render({}, []);
    await openShare();
    expect(byTestId('dagboard-links')).toBeNull();
    expect(modal()?.textContent).not.toContain(
      "Add the URL to get each dagboard's link"
    );
    // Under the links' step, and the results'
    expect(modal()?.textContent?.split('No dagboards yet.')).toHaveLength(3);
  });
});

describe("Share via git's commit and push", () => {
  const GITHUB = {
    siteAppearance: {
      styles: { gitRemote: 'https://github.com/ada/dagboards' },
    },
  };
  const tokenField = () => byTestId('host-token') as HTMLInputElement | null;
  const messageField = () =>
    byTestId('push-message') as HTMLInputElement | null;
  const outcome = () => byTestId('push-outcome');
  const remember = () =>
    [...document.querySelectorAll<HTMLLabelElement>('label')].find(
      (label) => label.textContent === 'Remember on this device'
    )?.control as HTMLInputElement | null | undefined;

  /** Renders the modal for ada/dagboards on GitHub, with the token and pushes given. */
  async function renderPush(
    tokens = fakeTokens(),
    pushRepo = vi.fn(async (_request: PushRepoRequest) => PUSHED)
  ) {
    stored = GITHUB;
    await render({
      bundles: { exportRepo: vi.fn(async () => ZIP), pushRepo },
      hostTokens: tokens,
    });
    await openShare();
    return { tokens, pushRepo };
  }

  it('asks for the URL first', async () => {
    await render();
    await openShare();
    expect(modal()?.textContent).toContain("Add the repo's URL first.");
    expect(tokenField()).toBeNull();
  });

  it('commits and pushes with the token pasted, which it keeps for the host first, and links to the commit', async () => {
    const { tokens, pushRepo } = await renderPush();
    expect(tokens.status).toHaveBeenCalledWith('github.com');
    expect(modal()?.textContent).toContain('Your GitHub token');
    expect(modal()?.textContent).toContain(
      'A fine-grained token with this repo under Repository access, and Contents set to Read and write under Repository permissions, and nothing else.'
    );
    expect(tokenField()!.type).toBe('password');
    expect(tokenField()!.placeholder).toBe('Paste your GitHub token');
    expect(messageField()!.value).toBe('Share my dagboards');
    expect(messageField()!.required).toBe(true);
    expect(button('Commit and push')!.disabled).toBe(true);

    await type(tokenField(), 'a-token-of-ada');
    await type(messageField(), '  Add the rates  ');
    await click(button('Commit and push'));

    expect(tokens.set).toHaveBeenCalledWith('github.com', {
      token: 'a-token-of-ada',
    });
    expect(pushRepo).toHaveBeenCalledWith({
      repo: ADA,
      message: 'Add the rates',
    });
    expect(JSON.stringify(pushRepo.mock.calls)).not.toContain('a-token-of-ada');
    expect(outcome()?.textContent).toBe(
      'Pushed 12 files to main. See the commit'
    );
    expect(outcome()?.querySelector('a')?.getAttribute('href')).toBe(
      `https://github.com/ada/dagboards/commit/${COMMIT}`
    );
    // The field only takes a new token
    expect(tokenField()!.value).toBe('');
    expect(tokenField()!.placeholder).toBe(
      'A token is set. Paste another to replace it.'
    );

    await click(button('Commit and push'));
    expect(tokens.set).toHaveBeenCalledOnce();
    expect(pushRepo).toHaveBeenCalledTimes(2);
  });

  it('keeps the token and the commit message typed while another way to publish shows', async () => {
    await renderPush();
    await type(tokenField(), 'a-token-of-ada');
    await type(messageField(), 'Add the rates');

    await chooseWay('git');
    expect(tokenField()!.closest('[hidden]')).not.toBeNull();
    await chooseWay('push');

    expect(tokenField()!.closest('[hidden]')).toBeNull();
    expect(tokenField()!.value).toBe('a-token-of-ada');
    expect(messageField()!.value).toBe('Add the rates');
  });

  it('shows the commits of a branch that moved since the last push, and pushes on top only once asked', async () => {
    const moved: RepoPush = {
      kind: 'moved',
      branch: 'main',
      head: 'b'.repeat(40),
      last: 'a'.repeat(40),
      commits: ['Fix the README\n\nAnd the licence', 'Add notes'],
    };
    const pushRepo = vi.fn(async ({ onTop }: PushRepoRequest) =>
      onTop ? PUSHED : moved
    );
    await renderPush(fakeTokens({ set: true, remember: true }), pushRepo);

    await click(button('Commit and push'));

    expect(outcome()?.textContent).toContain(
      'Nothing was pushed: main moved since your last push, with these 2 commits:'
    );
    expect(
      [...outcome()!.querySelectorAll('li')].map((item) => item.textContent)
    ).toEqual(['Fix the README', 'Add notes']);
    expect(outcome()?.textContent).toContain(
      "Pushing on top replaces the workspace's files on main and keeps its other files."
    );

    await click(button('Push on top'));

    expect(pushRepo).toHaveBeenLastCalledWith({
      repo: ADA,
      message: 'Share my dagboards',
      onTop: true,
    });
    expect(outcome()?.textContent).toBe(
      'Pushed 12 files to main. See the commit'
    );
    expect(button('Push on top')).toBeUndefined();
  });

  // As Chrome does to a focused button that turns disabled, which jsdom doesn't: the button
  // blurs, and the focus falls to the page
  const dropFocus = () =>
    act(() => {
      const away = document.body.appendChild(document.createElement('button'));
      away.focus();
      away.remove();
    });

  it('gives Commit and push back the focus that the browser took from it while it pushed', async () => {
    let done = () => {};
    const pushRepo = vi.fn(
      (_request: PushRepoRequest) =>
        new Promise<RepoPush>((resolve) => {
          done = () => resolve(PUSHED);
        })
    );
    await renderPush(fakeTokens({ set: true, remember: true }), pushRepo);
    const push = button('Commit and push')!;

    push.focus();
    await act(async () => push.click());
    await settle();
    expect(push.disabled).toBe(true);
    dropFocus();
    expect(document.activeElement).toBe(document.body);

    await act(async () => done());
    await settle();
    expect(outcome()?.textContent).toBe('Pushed 12 files to main. See the commit');
    expect(document.activeElement).toBe(button('Commit and push'));
  });

  it("gives Connect back the focus that the browser took from it where the host's sign-in fails", async () => {
    let fail = () => {};
    const tokens = {
      ...fakeTokens(),
      signIns: [{ host: 'github.com' as const }],
      signIn: vi.fn(
        () =>
          new Promise<never>((_resolve, reject) => {
            fail = () =>
              reject(
                errorResponse({
                  code: Code.UNAVAILABLE,
                  message: "GitHub's sign-in closed",
                  details: [],
                })
              );
          })
      ),
    };
    await renderPush(tokens);
    const connect = button('Connect GitHub')!;

    connect.focus();
    await act(async () => connect.click());
    await settle();
    expect(connect.disabled).toBe(true);
    dropFocus();

    await act(async () => fail());
    await settle();
    expect(modal()?.textContent).toContain("GitHub's sign-in closed");
    expect(document.activeElement).toBe(button('Connect GitHub'));
  });

  it('says when there was nothing to push, and why a push failed', async () => {
    const pushRepo = vi
      .fn<(request: PushRepoRequest) => Promise<RepoPush>>()
      .mockResolvedValueOnce({
        kind: 'unchanged',
        branch: 'main',
        commit: COMMIT,
      })
      .mockRejectedValueOnce(
        errorResponse({
          code: Code.UNAUTHENTICATED,
          message:
            'github.com refused your token: it may be wrong or expired. Paste a new one.',
          details: [],
        })
      );
    await renderPush(fakeTokens({ set: true, remember: true }), pushRepo);

    await click(button('Commit and push'));
    expect(outcome()?.textContent).toBe(
      'Nothing to push: main already has the workspace as it is. See the commit'
    );

    await click(button('Commit and push'));
    expect(outcome()).toBeNull();
    expect(byTestId('push-failed')?.textContent).toBe(
      'github.com refused your token: it may be wrong or expired. Paste a new one.'
    );
  });

  it('says how the push went, and why it failed, to screen readers', async () => {
    const pushRepo = vi
      .fn<(request: PushRepoRequest) => Promise<RepoPush>>()
      .mockResolvedValueOnce({
        kind: 'unchanged',
        branch: 'main',
        commit: COMMIT,
      })
      .mockRejectedValueOnce(
        errorResponse({
          code: Code.UNAUTHENTICATED,
          message: 'github.com refused your token',
          details: [],
        })
      );
    await renderPush(fakeTokens({ set: true, remember: true }), pushRepo);
    // There before the push, so that its change is said
    const status = byTestId('push-status');
    expect(status?.getAttribute('role')).toBe('status');
    expect(status?.textContent).toBe('');

    await click(button('Commit and push'));
    expect(byTestId('push-status')).toBe(status);
    expect(status?.textContent).toBe(
      'Nothing to push: main already has the workspace as it is.'
    );

    await click(button('Commit and push'));
    expect(status?.textContent).toBe('');
    expect(byTestId('push-failed')?.getAttribute('role')).toBe('alert');
  });

  it('keeps Remember as it changes, and removes the token', async () => {
    const tokens = fakeTokens({ set: true, remember: true });
    await renderPush(tokens);
    expect(remember()!.checked).toBe(true);

    await click(remember());
    expect(tokens.set).toHaveBeenCalledWith('github.com', { remember: false });
    expect(remember()!.checked).toBe(false);

    await click(button('Remove token'));
    expect(tokens.clear).toHaveBeenCalledWith('github.com');
    expect(button('Remove token')).toBeUndefined();
    expect(button('Commit and push')!.disabled).toBe(true);
    expect(tokenField()!.placeholder).toBe('Paste your GitHub token');
  });

  it('asks for a GitLab token for a repo on GitLab, and needs a commit message', async () => {
    stored = {
      siteAppearance: {
        styles: { gitRemote: 'https://gitlab.com/team/finance/dagboards' },
      },
    };
    const tokens = fakeTokens({ set: true, remember: false });
    await render({ hostTokens: tokens });
    await openShare();
    expect(tokens.status).toHaveBeenCalledWith('gitlab.com');
    expect(modal()?.textContent).toContain('Your GitLab token');
    expect(modal()?.textContent).toContain(
      'a project access token with the Developer role'
    );
    expect(remember()!.checked).toBe(false);

    await type(messageField(), ' ');
    expect(button('Commit and push')!.disabled).toBe(true);

    await click(byTestId('host-token-how'));
    expect(
      [...byTestId('host-token-guide')!.querySelectorAll('li')].map(
        (item) => item.textContent
      )
    ).toEqual([
      "A project access token, in the project's Settings under Access tokens, or a personal access token, which has your own role in the project.",
      "Role: Developer or higher, since Reporter can't push.",
      "Scopes: api, since the app commits through GitLab's API.",
      'Expiration date: once the token expires, make a new one and paste it here.',
    ]);
  });

  it('says how to make a GitHub token, setting by setting, and links to the docs on it', async () => {
    slots = {
      docs: {
        home: { path: 'index', title: 'Docs', description: '' },
        pages: [{ path: 'sources', title: 'Sources', description: '' }],
        loadHeadings: async () => ({}),
      },
      sitePages: {
        docs: (page) => `/docs/${page}/`,
        legal: (path) => `/legal/${path}/`,
      },
    };
    await renderPush();
    const how = byTestId('host-token-how')!;
    expect(how.textContent).toBe('How to make one');
    expect(how.getAttribute('aria-expanded')).toBe('false');

    await click(how);
    expect(how.getAttribute('aria-expanded')).toBe('true');
    const guide = byTestId('host-token-guide')!;
    expect(guide.textContent).toContain('Make it on GitHub like this:');
    expect(
      [...guide.querySelectorAll('li')].map((item) => item.textContent)
    ).toEqual([
      'Resource owner: the account or organization that owns the repo. An organization may have to approve the token before it works.',
      "Repository access: Only select repositories, with this repo selected. A repo you make later isn't in the token until you add it.",
      "Repository permissions: Contents set to Read and write, since Read-only can't push. GitHub adds Metadata, read-only, itself.",
      'Expiration: once the token expires, make a new one and paste it here.',
    ]);
    expect(guide.textContent).toContain(
      "The token needs nothing else, since the app reads the repo and commits to it through GitHub's API."
    );
    const docs = [...guide.querySelectorAll('a')].find(
      (link) => link.textContent === 'More in the docs'
    );
    expect(docs?.getAttribute('href')).toBe(
      `/docs/sources/#${TOKEN_DOCS.section}`
    );
    expect(docs?.getAttribute('target')).toBe('_blank');
  });

  it('leaves the docs out where the app has none', async () => {
    await renderPush();
    await click(byTestId('host-token-how'));
    expect(byTestId('host-token-guide')?.textContent).not.toContain(
      'More in the docs'
    );
  });
});

describe('the helpers', () => {
  it('give the commands that commit the folder and push it to the repo, on main', () => {
    expect(gitCommands('https://github.com/ada/dagboards')).toBe(
      [
        'git init -b main',
        'git add .',
        'git commit -m "Share my dagboards"',
        'git remote add origin https://github.com/ada/dagboards',
        'git push -u origin main',
      ].join('\n')
    );
    expect(gitCommands('  ')).toContain(
      `git remote add origin ${REMOTE_PLACEHOLDER}`
    );
  });

  it("refuse a URL that isn't a repo's on GitHub or GitLab", () => {
    expect(remoteError('https://github.com/ada/dagboards')).toBeUndefined();
    expect(remoteError('git@gitlab.com:team/finance/dagboards.git')).toBeUndefined();
    expect(remoteError('https://github.com/ada/dagboards/tree/main')).toMatch(
      /GitHub or GitLab/
    );
    expect(remoteError('dagboards')).toMatch(/GitHub or GitLab/);
  });

  it('link a commit on its host, and say what a push did', () => {
    expect(commitLink(ADA, COMMIT)).toBe(
      `https://github.com/ada/dagboards/commit/${COMMIT}`
    );
    expect(
      commitLink({ host: 'gitlab.com', path: 'team/finance/dagboards' }, COMMIT)
    ).toBe(`https://gitlab.com/team/finance/dagboards/-/commit/${COMMIT}`);
    expect(pushSummary({ ...PUSHED, changed: 1 })).toBe(
      'Pushed 1 file to main.'
    );
    const moved: Extract<RepoPush, { kind: 'moved' }> = {
      kind: 'moved',
      branch: 'main',
      head: 'b'.repeat(40),
      commits: [],
    };
    expect(pushSummary(moved)).toBe(
      "Nothing was pushed: main has a workspace this one didn't push."
    );
    expect(pushSummary({ ...moved, last: COMMIT })).toBe(
      'Nothing was pushed: main moved since your last push.'
    );
    expect(
      pushSummary({ ...moved, last: COMMIT, commits: ['Add notes'] })
    ).toBe(
      'Nothing was pushed: main moved since your last push, with this commit:'
    );
  });

  it("link a dagboard to the repo's default branch, its title percent-encoded", () => {
    const repo = { host: 'github.com', path: 'ada/dagboards' } as const;
    expect(dagboardLink(repo, 'Prices (EU)')).toBe(
      'https://dagboard.ai/open?src=git:github.com/ada/dagboards&dagboard=Prices%20%28EU%29'
    );
  });
});
