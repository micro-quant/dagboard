// @vitest-environment jsdom
// The dagboard's Share dialog over a fake storage port, for each place a dagboard lives: the
// browser alone, with "Make it shareable", which keeps the workspace in a folder or opens Share via
// git, and the link once it's done; a folder, whose link waits for the sharer's word that it's
// shared; a folder in a cloud drive, whose link names it by the drive's id; a repo's branch
// the workspace is kept in, whose link pins the commit the app synced, with a new token where
// the app has none; a folder the app may not read; and a git repo, whose link pins the commit once the dagboard is committed and
// pushed, and until then names what isn't, with the commands or the last pushed version; and under the tabs, the export, once the dagboard is saved. Also the
// commands on their own, and the dialog's tabs: Link, then PDF, which closes the dialog to
// print or to edit the report's layout, PDF alone where the storage can't say where the
// dagboard lives, and the tab it's opened on, as the right-click menu opens PDF. And People, the
// edition's tab, first where it has one.
import { act, forwardRef } from 'react';
import { MantineProvider } from '@mantine/core';
import { emotionTransform, MantineEmotionProvider } from '@mantine/emotion';
import { Code, errorResponse, type DagboardShare } from '@microquant/api-core';
import { readOpenLink } from '@microquant/contracts/bundles';
import type { Source } from '@microquant/contracts/sources';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendProvider } from '../../core/backend/BackendProvider.tsx';
import {
  fakeBackend,
  type FakePorts,
} from '../../core/backend/fake-backend.ts';
import useOverlayStore from '../../core/hooks/useOverlayStore.ts';
import {
  ShellSlotsProvider,
  type ShareTarget,
  type ShellSlots,
} from '../../core/layouts/main-layout/ShellSlots.tsx';
import { pushCommands, type GitShare } from './share.ts';
import type { ShareTab } from './share-dialog.ts';
import { SHARE_TAB_KEY, ShareDialog } from './ShareDialog.tsx';

// Iconify fetches icons over the network
vi.mock('@iconify/react', () => ({
  Icon: forwardRef(function Icon({ icon }: { icon: string }, _ref) {
    return <svg data-iconify={icon} />;
  }),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const HEAD = 'a1b2c3d4'.repeat(5);
const PUSHED = 'f0e1d2c3'.repeat(5);
const PUSHED_AND_CLEAN: GitShare = {
  where: 'git',
  folder: 'dagboards',
  saved: true,
  branch: 'main',
  head: HEAD,
  remote: 'git@github.com:ada/dagboards.git',
  pushed: HEAD,
  upstream: true,
  headPushed: true,
  inPushed: true,
  uncommitted: [],
};

let container: HTMLDivElement;
let root: Root;
const onClose = vi.fn();
const onSave = vi.fn();
const onReport = vi.fn();
const onEditReport = vi.fn();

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
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  onClose.mockReset();
  onSave.mockReset();
  onReport.mockReset();
  onEditReport.mockReset();
  sessionStorage.clear();
  useOverlayStore.setState({ activeOverlay: null });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/**
 * Renders the dialog for the dagboard prices, open, on `tab` when given, over the storage port
 * given, and bundles.
 */
async function render(
  storage: FakePorts['storage'],
  {
    unsaved = false,
    bundles = true,
    tab,
    slots = {},
    place,
    hostTokens,
    workspaceSources,
    editReport = true,
  }: {
    unsaved?: boolean;
    bundles?: boolean;
    tab?: ShareTab;
    slots?: ShellSlots;
    place?: { org: string; bucket: string };
    hostTokens?: FakePorts['hostTokens'];
    workspaceSources?: FakePorts['workspaceSources'];
    /** Whether the page offers to edit the report's layout, which a phone's doesn't */
    editReport?: boolean;
  } = {}
) {
  const backend = fakeBackend({
    storage,
    ...(hostTokens && { hostTokens }),
    ...(workspaceSources && { workspaceSources }),
    ...(bundles && { bundles: {} }),
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <MantineProvider stylesTransform={emotionTransform}>
          <MantineEmotionProvider>
            <BackendProvider backend={backend}>
              <ShellSlotsProvider slots={slots}>
                <ShareDialog
                  dagboard="prices"
                  unsaved={unsaved}
                  place={place}
                  opened
                  tab={tab}
                  onClose={onClose}
                  onSave={onSave}
                  onReport={onReport}
                  onEditReport={editReport ? onEditReport : undefined}
                />
              </ShellSlotsProvider>
            </BackendProvider>
          </MantineEmotionProvider>
        </MantineProvider>
      </QueryClientProvider>
    )
  );
  await settle();
}

/** Lets the queries answer and the requests settle. */
async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
}

const text = () => document.body.textContent ?? '';
const byTestId = (id: string) =>
  document.querySelector<HTMLElement>(`[data-testid='${id}']`);
const button = (label: string) =>
  [...document.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === label
  );
const link = () =>
  document.querySelector<HTMLInputElement>("input[data-testid='share-link']")
    ?.value;
/** The texts of the alerts that show, which screen readers say as they appear. */
const alerts = () =>
  [...document.querySelectorAll('[role="alert"]')].map((alert) =>
    alert.textContent?.trim()
  );
/** The name of the radio group that `element` is or is in, from its aria-labelledby. */
const groupName = (element: Element | null) => {
  const group = element?.closest('[role="radiogroup"]');
  return document.getElementById(group?.getAttribute('aria-labelledby') ?? '')
    ?.textContent;
};

async function click(element: Element | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => (element as HTMLElement).click());
  await settle();
}

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    )!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
}

// An answer of the storage's share, by turns: each call takes the next, and the last stays
const answers = (...shares: DagboardShare[]) => {
  let i = 0;
  return vi.fn(async () => shares[Math.min(i++, shares.length - 1)]!);
};

describe("Share, for a dagboard of a source the user added", () => {
  it("asks where the dagboard lives in the source's bucket, and gives the source's link", async () => {
    const share = answers({
      where: 'repo',
      repo: { host: 'github.com', path: 'ada/rates', branch: 'main' },
      access: 'granted',
      saved: true,
      commit: '0123456789abcdef0123456789abcdef01234567',
    });
    await render({ share }, { place: { org: 'acme', bucket: 'rates' } });
    expect(share).toHaveBeenCalledWith('prices', 'rates');
    expect(readOpenLink(link()!)).toEqual({
      source: {
        kind: 'git',
        repo: { host: 'github.com', path: 'ada/rates' },
        ref: '0123456789abcdef0123456789abcdef01234567',
      },
      dagboard: 'prices',
    });
  });
});

describe('Share, for a dagboard only in the browser', () => {
  it('says so while it checks, then offers to make it shareable', async () => {
    let answer!: (share: DagboardShare) => void;
    const share = vi.fn(
      () => new Promise<DagboardShare>((resolve) => (answer = resolve))
    );
    await render({ share, chooseFolder: vi.fn() });
    expect(byTestId('share-checking')?.textContent).toBe(
      'Checking where prices is kept…'
    );

    await act(async () => answer({ where: 'browser' }));
    await settle();
    expect(share).toHaveBeenCalledWith('prices', undefined);
    expect(text()).toContain(
      'prices is only in this browser. Keep it somewhere shared to get a link.'
    );
    // The ways, as cards, the first chosen, with its button
    expect(
      [...document.querySelectorAll<HTMLElement>('[data-way]')].map(
        (card) => card.dataset.way
      )
    ).toEqual(['folder', 'git']);
    // in a radio group named by its label
    expect(groupName(document.querySelector('[data-way]'))).toBe(
      'Where to keep it'
    );
    expect(button('Keep in a folder')).toBeDefined();
    expect(button('Share via git…')).toBeUndefined();
    expect(link()).toBeUndefined();

    await click(document.querySelector('[data-way="git"]'));
    expect(button('Keep in a folder')).toBeUndefined();
    expect(button('Share via git…')).toBeDefined();
  });

  it('keeps the workspace in a folder, and checks again, which gives the folder its link', async () => {
    const share = answers(
      { where: 'browser' },
      { where: 'folder', folder: 'Team', access: 'granted', saved: true }
    );
    const chooseFolder = vi.fn(async () => ({
      location: 'folder' as const,
      persisted: true,
      folder: {
        name: 'Team',
        access: 'granted' as const,
        conflicts: 0,
        skipped: 0,
      },
    }));
    await render({ share, chooseFolder });

    await click(button('Keep in a folder'));
    expect(chooseFolder).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledTimes(2);
    expect(byTestId('share-folder')).not.toBeNull();
  });

  it("shows what the folder's first sync adds, and checks again once the user continues it", async () => {
    const share = answers(
      { where: 'browser' },
      { where: 'folder', folder: 'Team', access: 'granted', saved: true }
    );
    const folder = {
      name: 'Team',
      access: 'granted' as const,
      conflicts: 0,
      skipped: 0,
    };
    const chooseFolder = vi.fn(async () => ({
      location: 'folder' as const,
      persisted: true,
      folder: {
        ...folder,
        review: {
          deleted: [],
          replaced: [],
          first: {
            toFolder: [{ kind: 'dagboard' as const, name: 'prices' }],
            toBrowser: [],
          },
        },
      },
    }));
    const confirmSync = vi.fn(async () => ({
      location: 'folder' as const,
      persisted: true,
      folder,
    }));
    await render({ share, chooseFolder, confirmSync });

    await click(button('Keep in a folder'));
    expect(share).toHaveBeenCalledTimes(1);
    expect(text()).toContain(
      'The first sync with Team adds these to it from this browser:'
    );
    expect(text()).toContain('1 dagboard: prices');
    expect(button('Keep them')).toBeUndefined();

    await click(button('Continue'));
    expect(confirmSync).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledTimes(2);
    expect(byTestId('share-folder')).not.toBeNull();
  });

  it.each(['Continue', 'Cancel'])(
    "gives the focus to the view that follows the first sync's review, once the user presses %s",
    async (answer) => {
      const share = answers(
        { where: 'browser' },
        { where: 'folder', folder: 'Team', access: 'granted', saved: answer === 'Continue' }
      );
      const folder = {
        name: 'Team',
        access: 'granted' as const,
        conflicts: 0,
        skipped: 0,
      };
      const chooseFolder = vi.fn(async () => ({
        location: 'folder' as const,
        persisted: true,
        folder: {
          ...folder,
          review: {
            deleted: [],
            replaced: [],
            first: {
              toFolder: [{ kind: 'dagboard' as const, name: 'prices' }],
              toBrowser: [],
            },
          },
        },
      }));
      const confirmSync = vi.fn(async () => ({
        location: 'folder' as const,
        persisted: true,
        folder,
      }));
      await render({ share, chooseFolder, confirmSync });
      await click(button('Keep in a folder'));
      expect(document.activeElement).toBe(byTestId('storage-sync-review'));

      // The button pressed goes with the review
      button(answer)!.focus();
      await click(button(answer));
      expect(byTestId('storage-sync-review')).toBeNull();
      expect(document.activeElement).toBe(byTestId('share-folder'));
    }
  );

  it("names both workspaces where the folder keeps another one, and checks again once the user keeps this browser's", async () => {
    const share = answers(
      { where: 'browser' },
      { where: 'folder', folder: 'Team', access: 'granted', saved: true }
    );
    const folder = {
      name: 'Team',
      access: 'granted' as const,
      conflicts: 0,
      skipped: 0,
    };
    const chooseFolder = vi.fn(async () => ({
      location: 'folder' as const,
      persisted: true,
      folder: {
        ...folder,
        review: {
          deleted: [],
          replaced: [],
          first: {
            toFolder: [{ kind: 'dagboard' as const, name: 'prices' }],
            toBrowser: [{ kind: 'dagboard' as const, name: 'rates' }],
            another: true as const,
          },
        },
      },
    }));
    const keepSync = vi.fn(async () => ({
      location: 'folder' as const,
      persisted: true,
      folder,
    }));
    const confirmSync = vi.fn();
    await render({ share, chooseFolder, confirmSync, keepSync });

    await click(button('Keep in a folder'));
    expect(text()).toContain(
      "Team keeps another workspace, with nothing in common with this browser's. Which one do you keep?"
    );
    expect(text()).toContain('1 dagboard: rates');
    expect(button('Keep the one in Team')).not.toBeUndefined();

    await click(button("Keep this browser's"));
    expect(keepSync).toHaveBeenCalledTimes(1);
    expect(confirmSync).not.toHaveBeenCalled();
    expect(share).toHaveBeenCalledTimes(2);
    expect(byTestId('share-folder')).not.toBeNull();
  });

  it("says why the folder couldn't be kept", async () => {
    const chooseFolder = vi.fn(async () => {
      throw errorResponse({
        code: Code.FAILED_PRECONDITION,
        message: 'The folder Team has other files',
        details: [],
      });
    });
    await render({ share: answers({ where: 'browser' }), chooseFolder });
    await click(button('Keep in a folder'));
    expect(text()).toContain('The folder Team has other files');
    expect(alerts()).toContain('The folder Team has other files');
  });

  it('offers only git where the browser keeps no folder, and Share via git opens in its place', async () => {
    await render({ share: answers({ where: 'browser' }) });
    expect(button('Keep in a folder')).toBeUndefined();

    await click(button('Share via git…'));
    expect(onClose).toHaveBeenCalled();
    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'shareRepo',
    });
  });

  it('says what the link leaves out while the dagboard has changes not saved', async () => {
    await render({ share: answers({ where: 'browser' }) }, { unsaved: true });
    expect(byTestId('share-unsaved-changes')?.textContent).toContain(
      'prices has unsaved changes'
    );
  });
});

describe('Share, for a dagboard in a folder', () => {
  const FOLDER: DagboardShare = {
    where: 'folder',
    folder: 'Team',
    access: 'granted',
    saved: true,
  };

  it('gives the link once the sharer says the folder is shared, by the path they give', async () => {
    await render({ share: answers(FOLDER) });
    expect(text()).toContain(
      'TeamIts link opens it for people who have this folder too, shared or synced.'
    );
    expect(link()).toBeUndefined();

    await click(
      document.querySelector('input[type="checkbox"]')!.closest('label') ??
        document.querySelector('input[type="checkbox"]')
    );
    expect(readOpenLink(link()!)).toEqual({
      source: { kind: 'folder', folder: 'Team' },
      dagboard: 'prices',
    });

    const path = [...document.querySelectorAll<HTMLInputElement>('input')].find(
      (input) => input.value === 'Team'
    )!;
    await type(path, 'Dropbox/Team (shared)');
    expect(readOpenLink(link()!)).toEqual({
      source: { kind: 'folder', folder: 'Dropbox/Team (shared)' },
      dagboard: 'prices',
    });
    expect(link()).toMatch(/^https:\/\/dagboard\.ai\/open\?src=folder:/);
  });

  it("asks for access to a folder the app may not read, and checks again once it's given", async () => {
    const share = answers(
      { where: 'folder', folder: 'Team', access: 'prompt' },
      FOLDER
    );
    const allowFolder = vi.fn(async () => ({
      location: 'folder' as const,
      persisted: true,
      folder: {
        name: 'Team',
        access: 'granted' as const,
        conflicts: 0,
        skipped: 0,
      },
    }));
    await render({ share, allowFolder });
    await click(button('Allow access to Team'));
    expect(allowFolder).toHaveBeenCalledTimes(1);
    expect(text()).toContain(
      'TeamIts link opens it for people who have this folder too, shared or synced.'
    );
  });

  it("asks for a folder source's own folder again, not the workspace's, and checks again once it's given", async () => {
    const share = answers(
      { where: 'folder', folder: 'Team', access: 'prompt' },
      FOLDER
    );
    const handle = { kind: 'directory' as const, name: 'Team' };
    const team: Source = {
      namespace: 'team',
      kind: 'folder',
      title: 'Team bricks',
      access: 'read-write',
      library: 'team',
      published: false,
      handle,
      status: { writable: false },
    };
    const workspaceAllow = vi.fn();
    const sourceAllow = vi.fn(async () => true);
    const list = vi.fn(async () => ({ sources: [team], kinds: [] }));
    await render(
      { share, allowFolder: workspaceAllow },
      {
        place: { org: 'local', bucket: 'team' },
        workspaceSources: { list, allowFolder: sourceAllow },
      }
    );
    expect(share).toHaveBeenCalledWith('prices', 'team');
    expect(text()).toContain(
      'The source Team bricks is kept in the folder Team. Allow access again to read it.'
    );
    expect(text()).not.toContain('The workspace is kept');

    await click(button('Allow access to Team'));
    expect(sourceAllow).toHaveBeenCalledWith(team);
    expect(workspaceAllow).not.toHaveBeenCalled();
    expect(list.mock.calls.length).toBeGreaterThan(1);
    expect(text()).toContain(
      'TeamIts link opens it for people who have this folder too, shared or synced.'
    );
  });

  it("says so when the browser doesn't allow a folder source's folder", async () => {
    const team: Source = {
      namespace: 'team',
      kind: 'folder',
      title: 'Team bricks',
      access: 'read-write',
      library: 'team',
      published: false,
      handle: { kind: 'directory', name: 'Team' },
      status: { writable: false },
    };
    await render(
      { share: answers({ where: 'folder', folder: 'Team', access: 'prompt' }) },
      {
        place: { org: 'local', bucket: 'team' },
        workspaceSources: {
          list: async () => ({ sources: [team], kinds: [] }),
          allowFolder: async () => false,
        },
      }
    );
    await click(button('Allow access to Team'));
    expect(text()).toContain("The browser didn't allow access to Team.");
    expect(alerts()).toContain("The browser didn't allow access to Team.");
    expect(text()).toContain('The source Team bricks is kept in the folder Team.');
  });

  it('asks for a sign-in again to the drive of a folder kept there', async () => {
    const share = answers(
      { where: 'folder', folder: 'Team', access: 'prompt' },
      FOLDER
    );
    const folder = {
      name: 'Team',
      drive: { id: 'onedrive' as const, name: 'OneDrive' },
      conflicts: 0,
      skipped: 0,
    };
    const allowFolder = vi.fn(async () => ({
      location: 'folder' as const,
      persisted: true,
      folder: { ...folder, access: 'granted' as const },
    }));
    await render({
      share,
      allowFolder,
      status: async () => ({
        location: 'folder' as const,
        persisted: true,
        folder: { ...folder, access: 'prompt' as const },
      }),
    });
    expect(text()).toContain(
      'The workspace is kept in the folder Team in OneDrive. Sign in to OneDrive in this browser to read it.'
    );

    await click(button('Sign in to OneDrive'));
    expect(allowFolder).toHaveBeenCalledTimes(1);
    expect(text()).toContain(
      'TeamIts link opens it for people who have this folder too, shared or synced.'
    );
  });

  it("asks for a save when the folder doesn't have the dagboard yet", async () => {
    await render({ share: answers({ ...FOLDER, saved: false }) });
    expect(text()).toContain(
      "The folder Team doesn't have prices yet. Save it, then check again."
    );
    expect(link()).toBeUndefined();
  });
});

describe('Share, for a dagboard in a folder in a cloud drive', () => {
  const IN_DRIVE: DagboardShare = {
    where: 'drive',
    drive: 'onedrive',
    id: 'od-1',
    folder: 'Team',
    access: 'granted',
    saved: true,
  };

  it("gives the link at once, by the drive's id for the folder, which opens it for those the folder is shared with there", async () => {
    await render({ share: answers(IN_DRIVE) });
    expect(text()).toContain(
      'Team in OneDriveIts link opens it for people you share the folder with in OneDrive, once they sign in.'
    );
    expect(readOpenLink(link()!)).toEqual({
      source: { kind: 'drive', provider: 'onedrive', item: 'od-1' },
      dagboard: 'prices',
    });
    expect(document.querySelector('input[type="checkbox"]')).toBeNull();
  });

  it("counts Copy as the dagboard shared by its link, for the edition's analytics, naming nothing else", async () => {
    const track = vi.fn();
    await render({ share: answers(IN_DRIVE) }, { slots: { track } });
    expect(track).not.toHaveBeenCalled();
    await click(button('Copy'));
    expect(track).toHaveBeenCalledExactlyOnceWith('Dagboard shared', {
      method: 'link',
    });
  });

  it('names Google Drive by its link id, and asks for the sign-in again before the app may read the folder', async () => {
    const share = answers(
      { ...IN_DRIVE, drive: 'google-drive', id: 'g1', access: 'prompt' },
      { ...IN_DRIVE, drive: 'google-drive', id: 'g1' }
    );
    const folder = {
      name: 'Team',
      drive: { id: 'google-drive' as const, name: 'Google Drive' },
      conflicts: 0,
      skipped: 0,
    };
    const allowFolder = vi.fn(async () => ({
      location: 'folder' as const,
      persisted: true,
      folder: { ...folder, access: 'granted' as const },
    }));
    await render({
      share,
      allowFolder,
      status: async () => ({
        location: 'folder' as const,
        persisted: true,
        folder: { ...folder, access: 'prompt' as const },
      }),
    });
    expect(text()).toContain(
      'The workspace is kept in the folder Team in Google Drive. Sign in to Google Drive in this browser to read it.'
    );
    expect(link()).toBeUndefined();
    await click(button('Sign in to Google Drive'));
    expect(allowFolder).toHaveBeenCalledOnce();
    expect(readOpenLink(link()!)).toEqual({
      source: { kind: 'drive', provider: 'gdrive', item: 'g1' },
      dagboard: 'prices',
    });
  });

  it("asks for a save when the folder doesn't have the dagboard yet", async () => {
    await render({ share: answers({ ...IN_DRIVE, saved: false }) });
    expect(text()).toContain(
      "The folder Team doesn't have prices yet. Save it, then check again."
    );
    expect(link()).toBeUndefined();
  });
});

describe("Share, for a dagboard in a folder in the subscriber's dagboard.ai account", () => {
  it('gives no link, since only the subscriber opens it, and offers Share via git', async () => {
    await render({
      share: answers({
        where: 'drive',
        drive: 'dagboard',
        id: 'item-7',
        folder: 'Team',
        access: 'granted',
        saved: true,
      }),
    });
    expect(byTestId('share-in-account')?.textContent).toBe(
      'Team in your dagboard.ai accountOnly you can open it. To share prices, use Share via git.'
    );
    expect(link()).toBeUndefined();

    await click(button('Share via git'));

    expect(useOverlayStore.getState().activeOverlay).toEqual({
      type: 'shareRepo',
    });
  });
});

describe('Share, for a dagboard in a repo the workspace is kept in', () => {
  const REPO = {
    host: 'github.com' as const,
    path: 'ada/dagboards',
    branch: 'main',
  };
  const KEPT: DagboardShare = {
    where: 'repo',
    repo: REPO,
    access: 'granted',
    saved: true,
    commit: HEAD,
  };

  it('pins the link to the commit the app synced, or names the branch, and says who it opens for', async () => {
    await render({ share: answers(KEPT) });
    expect(text()).toContain(
      'Pinned to commit a1b2c3d, so everyone sees the same version.'
    );
    expect(byTestId('share-repo-readers')?.textContent).toBe(
      'github.com/ada/dagboardsIts link opens it for anyone who can read the repo on GitHub. Only public repos open for now.'
    );
    expect(readOpenLink(link()!)).toEqual({
      source: {
        kind: 'git',
        repo: { host: 'github.com', path: 'ada/dagboards' },
        ref: HEAD,
      },
      dagboard: 'prices',
    });

    await click(document.querySelector('input[role="switch"]'));
    expect(text()).toContain('which changes as it syncs.');
    expect(readOpenLink(link()!)).toMatchObject({
      source: { kind: 'git', ref: 'main' },
    });
  });

  it("asks for a save when the repo doesn't have the dagboard, or has no commit, yet", async () => {
    await render({ share: answers({ ...KEPT, saved: false }) });
    expect(text()).toContain(
      "The repo ada/dagboards doesn't have prices yet. Save it, then check again once it syncs."
    );
    expect(link()).toBeUndefined();

    act(() => root.unmount());
    root = createRoot(container);
    const { commit: _commit, ...uncommitted } = KEPT as Extract<
      DagboardShare,
      { where: 'repo' }
    >;
    await render({ share: answers(uncommitted) });
    expect(text()).toContain('The repo ada/dagboards has no commit yet');
    expect(link()).toBeUndefined();
  });

  it('takes a new token where the app has none for the repo, and checks again', async () => {
    const tokens = new Set<string>();
    const hostTokens = {
      status: vi.fn(async () => ({ set: tokens.size > 0, remember: true })),
      set: vi.fn(async (_host: string, { token }: { token?: string }) => {
        if (token) tokens.add(token);
        return { set: tokens.size > 0, remember: true };
      }),
      clear: vi.fn(async () => undefined),
    };
    const status = vi.fn(async () => ({
      location: 'folder' as const,
      persisted: true,
      folder: {
        name: 'github.com/ada/dagboards',
        repo: REPO,
        access: 'granted' as const,
        conflicts: 0,
        skipped: 0,
      },
    }));
    const share = answers({ ...KEPT, access: 'prompt' }, KEPT);
    await render({ share, status }, { hostTokens });
    expect(text()).toContain(
      'The workspace is kept in the repo ada/dagboards on GitHub. This browser has no GitHub token, or it was refused. Add one to read the repo.'
    );
    expect(link()).toBeUndefined();

    const field = document.querySelector<HTMLInputElement>(
      '[data-testid="host-token"]'
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value'
      )!.set!.call(field, 'new-token');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(button('Use token'));

    expect(hostTokens.set).toHaveBeenCalledWith('github.com', {
      token: 'new-token',
    });
    expect(share).toHaveBeenCalledTimes(2);
    expect(link()).toBeDefined();
  });
});

describe('Share, for a dagboard in a git repo', () => {
  it('pins the link to the commit once it is committed and pushed, or names the branch', async () => {
    await render({ share: answers(PUSHED_AND_CLEAN) });
    expect(text()).toContain(
      'github.com/ada/dagboardsIts link opens it for anyone who can read the repo.'
    );
    expect(text()).toContain(
      'Pinned to commit a1b2c3d, so everyone sees the same version.'
    );
    expect(readOpenLink(link()!)).toEqual({
      source: {
        kind: 'git',
        repo: { host: 'github.com', path: 'ada/dagboards' },
        ref: HEAD,
      },
      dagboard: 'prices',
    });

    await click(document.querySelector('input[role="switch"]'));
    expect(text()).toContain('Always the latest on main');
    expect(readOpenLink(link()!)).toMatchObject({
      source: { kind: 'git', ref: 'main' },
    });
  });

  it('names what is not committed or pushed, with the commands, and checks again', async () => {
    const changed: GitShare = {
      ...PUSHED_AND_CLEAN,
      pushed: PUSHED,
      headPushed: false,
      uncommitted: [
        'dagboards/prices.dgb',
        'workspace/a.py',
        'workspace/b.py',
        'workspace/c.py',
        'workspace/d.py',
        'workspace/e.py',
      ],
    };
    const share = answers(changed, PUSHED_AND_CLEAN);
    await render({ share });

    expect(byTestId('share-not-pushed')?.textContent).toContain(
      "ada/dagboards doesn't have prices as saved yet"
    );
    expect(
      [...byTestId('share-uncommitted')!.querySelectorAll('li')].map(
        (li) => li.textContent
      )
    ).toEqual(changed.uncommitted.slice(0, 5));
    expect(text()).toContain('and 1 more');
    expect(byTestId('share-unpushed')?.textContent).toBe(
      "Commits on main aren't pushed yet."
    );
    expect(byTestId('share-commands')?.textContent).toBe(
      'git add .\ngit commit -m "Update prices"\ngit push'
    );
    expect(link()).toBeUndefined();

    await click(button('Check again'));
    expect(share).toHaveBeenCalledTimes(2);
    expect(readOpenLink(link()!)).toMatchObject({
      source: { kind: 'git', ref: HEAD },
    });
  });

  it('offers the last pushed version, which its link pins, when the remote has the dagboard', async () => {
    await render({
      share: answers({
        ...PUSHED_AND_CLEAN,
        pushed: PUSHED,
        headPushed: false,
      }),
    });
    expect(byTestId('share-uncommitted')).toBeNull();
    expect(byTestId('share-commands')?.textContent).toBe('git push');

    const pushed = [
      ...document.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
    ].find((radio) => radio.value === 'pushed')!;
    // in a radio group named for the choice
    expect(groupName(pushed)).toBe('Version to share');
    await click(pushed);
    expect(text()).toContain('Commit f0e1d2c, without the changes above');
    expect(readOpenLink(link()!)).toMatchObject({
      source: { kind: 'git', ref: PUSHED },
    });
  });

  it("offers no pushed version the remote doesn't have, and the first push sets the upstream", async () => {
    await render({
      share: answers({
        ...PUSHED_AND_CLEAN,
        pushed: undefined,
        upstream: false,
        headPushed: false,
        inPushed: false,
      }),
    });
    expect(document.querySelectorAll('input[type="radio"]')).toHaveLength(1);
    expect(byTestId('share-unpushed')?.textContent).toBe(
      "The branch main isn't pushed yet."
    );
    expect(byTestId('share-commands')?.textContent).toBe(
      'git push -u origin main'
    );
  });

  it('says what a repo with no remote, or one elsewhere, or a detached HEAD, needs', async () => {
    await render({
      share: answers({ ...PUSHED_AND_CLEAN, remote: undefined }),
    });
    expect(text()).toContain(
      'The folder dagboards is a git repo with no remote.'
    );
    expect(button('Share via git…')).toBeDefined();

    act(() => root.unmount());
    root = createRoot(container);
    await render({
      share: answers({
        ...PUSHED_AND_CLEAN,
        remote: 'https://git.example.com/ada/dagboards.git',
      }),
    });
    expect(text()).toContain(
      'The folder dagboards pushes to https://git.example.com/ada/dagboards.git. Links open only repos on GitHub or GitLab.'
    );

    // Never with the token the URL carries
    act(() => root.unmount());
    root = createRoot(container);
    await render({
      share: answers({
        ...PUSHED_AND_CLEAN,
        remote: 'https://ada:secret-token@git.example.com/ada/dagboards.git',
      }),
    });
    expect(text()).toContain(
      'The folder dagboards pushes to https://git.example.com/ada/dagboards.git.'
    );
    expect(text()).not.toContain('secret-token');

    act(() => root.unmount());
    root = createRoot(container);
    await render({
      share: answers({ ...PUSHED_AND_CLEAN, branch: undefined }),
    });
    expect(text()).toContain(
      "The repo in the folder dagboards isn't on a branch."
    );
    expect(link()).toBeUndefined();
  });

  it('pins the link for a remote whose URL carries a token', async () => {
    await render({
      share: answers({
        ...PUSHED_AND_CLEAN,
        remote: 'https://oauth2:secret-token@gitlab.com/team/dagboards.git',
      }),
    });
    expect(readOpenLink(link()!)).toMatchObject({
      source: {
        kind: 'git',
        repo: { host: 'gitlab.com', path: 'team/dagboards' },
        ref: HEAD,
      },
    });
    expect(text()).not.toContain('secret-token');
  });

  it('says why the check failed, and checks again', async () => {
    const share = vi
      .fn()
      .mockRejectedValueOnce(
        errorResponse({
          code: Code.FAILED_PRECONDITION,
          message: "The git repo in the folder dagboards can't be read",
          details: [],
        })
      )
      .mockResolvedValue(PUSHED_AND_CLEAN);
    await render({ share });
    expect(text()).toContain(
      "Couldn't tell where prices is kept: The git repo in the folder dagboards can't be read"
    );
    await click(button('Check again'));
    expect(link()).toBeDefined();
  });
});

describe("the Link tab's busy buttons", () => {
  // As Chrome does to a focused button that turns disabled, which jsdom doesn't: the button
  // blurs, and the focus falls to the page
  const dropFocus = () =>
    act(() => {
      const away = document.body.appendChild(document.createElement('button'));
      away.focus();
      away.remove();
    });

  /** Presses the button with the focus on it, and lets the browser take the focus from it. */
  async function press(label: string) {
    const pressed = button(label)!;
    pressed.focus();
    await act(async () => pressed.click());
    await settle();
    expect(pressed.disabled).toBe(true);
    dropFocus();
    expect(document.activeElement).toBe(document.body);
  }

  const refusal = (message: string) =>
    errorResponse({ code: Code.FAILED_PRECONDITION, message, details: [] });

  it('gives Keep in a folder back the focus once the user cancels the folder picker', async () => {
    let cancel = () => {};
    const chooseFolder = vi.fn(
      () =>
        new Promise<undefined>((resolve) => {
          cancel = () => resolve(undefined);
        })
    );
    await render({ share: answers({ where: 'browser' }), chooseFolder });

    await press('Keep in a folder');
    await act(async () => cancel());
    await settle();
    expect(button('Keep in a folder')!.disabled).toBe(false);
    expect(document.activeElement).toBe(button('Keep in a folder'));
  });

  it('gives Check again back the focus where the check fails again', async () => {
    let fail = () => {};
    const share = vi
      .fn()
      .mockRejectedValueOnce(refusal("The git repo in the folder dagboards can't be read"))
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            fail = () => reject(refusal('The folder dagboards is gone'));
          })
      );
    await render({ share });
    await press('Check again');
    await act(async () => fail());
    await settle();
    expect(text()).toContain('The folder dagboards is gone');
    expect(document.activeElement).toBe(button('Check again'));
  });

  it("gives Allow access back the focus where the browser doesn't allow it", async () => {
    let refuse = () => {};
    const allowFolder = vi.fn(
      () =>
        new Promise<never>((_resolve, reject) => {
          refuse = () => reject(refusal("The browser didn't allow access to Team"));
        })
    );
    // The status the failed request reads again
    const status = vi.fn(async () => ({
      location: 'folder' as const,
      persisted: true,
      folder: { name: 'Team', access: 'prompt' as const, conflicts: 0, skipped: 0 },
    }));
    await render({
      share: answers({ where: 'folder', folder: 'Team', access: 'prompt' }),
      allowFolder,
      status,
    });

    await press('Allow access to Team');
    await act(async () => refuse());
    await settle();
    expect(text()).toContain("The browser didn't allow access to Team");
    expect(document.activeElement).toBe(button('Allow access to Team'));
    expect(alerts()).toContain("The browser didn't allow access to Team");
  });

  it('leaves the focus where the user moved it while Keep in a folder was busy', async () => {
    let cancel = () => {};
    const chooseFolder = vi.fn(
      () =>
        new Promise<undefined>((resolve) => {
          cancel = () => resolve(undefined);
        })
    );
    await render({ share: answers({ where: 'browser' }), chooseFolder });

    await press('Keep in a folder');
    const other = document.querySelector<HTMLElement>('[data-way="git"]')!;
    act(() => other.focus());
    await act(async () => cancel());
    await settle();
    expect(document.activeElement).toBe(other);
  });
});

describe("the focus as the Link tab's view changes", () => {
  const FOLDER: DagboardShare = {
    where: 'folder',
    folder: 'Team',
    access: 'granted',
    saved: true,
  };

  /** Presses the button with the focus on it, as the keyboard does. */
  async function press(label: string) {
    const pressed = button(label)!;
    act(() => pressed.focus());
    await click(pressed);
  }

  it('moves to the link once Allow access gives it, as the button goes', async () => {
    const allowFolder = vi.fn(async () => ({
      location: 'folder' as const,
      persisted: true,
      folder: {
        name: 'Team',
        access: 'granted' as const,
        conflicts: 0,
        skipped: 0,
      },
    }));
    await render({
      share: answers({ where: 'folder', folder: 'Team', access: 'prompt' }, FOLDER),
      allowFolder,
    });

    await press('Allow access to Team');
    expect(button('Allow access to Team')).toBeUndefined();
    expect(document.activeElement).toBe(byTestId('share-folder'));
  });

  it('moves to the link once Check again finds the dagboard saved', async () => {
    await render({ share: answers({ ...FOLDER, saved: false }, FOLDER) });

    await press('Check again');
    expect(button('Check again')).toBeUndefined();
    expect(document.activeElement).toBe(byTestId('share-folder'));
  });

  it('moves to the view once Check again finds the link after a failed check', async () => {
    const share = vi
      .fn()
      .mockRejectedValueOnce(
        errorResponse({
          code: Code.FAILED_PRECONDITION,
          message: 'The folder dagboards is gone',
          details: [],
        })
      )
      .mockResolvedValue({ ...FOLDER, saved: false });
    await render({ share });
    expect(text()).toContain("Couldn't tell where prices is kept");

    await press('Check again');
    expect(text()).toContain("The folder Team doesn't have prices yet.");
    // The view's own Check again is another button, in another place
    expect(document.activeElement).toBe(byTestId('share-folder'));
  });

  it('leaves the focus where the user moved it out of the view', async () => {
    await render({ share: answers({ ...FOLDER, saved: false }, FOLDER) });
    const again = button('Check again')!;
    act(() => again.focus());
    const tab = document.querySelector<HTMLElement>(
      "[data-tour='share-dialog-pdf']"
    )!;
    act(() => tab.focus());
    // The press of a pointer, which doesn't move the focus in jsdom
    await act(async () => again.click());
    await settle();
    expect(document.activeElement).toBe(tab);
  });
});

describe("Share's tabs", () => {
  const tab = (name: 'link' | 'pdf') =>
    document.querySelector<HTMLElement>(`[data-tour='share-dialog-${name}']`);
  const tabs = () =>
    [...document.querySelectorAll('[role="tab"]')].map((t) => t.textContent);
  const selected = (name: 'link' | 'pdf') =>
    tab(name)?.getAttribute('aria-selected') === 'true';
  const pdf = (part?: string) =>
    document.querySelector<HTMLElement>(
      part ? `[data-tour='pdf-dialog-${part}']` : "[data-tour='pdf-dialog']"
    );

  it('has Link, which it opens on, then PDF, and Link checks again each time it shows', async () => {
    const share = answers({ where: 'browser' });
    await render({ share });
    expect(text()).toContain('Share prices');
    expect(tabs()).toEqual(['Link', 'PDF']);
    expect(selected('link')).toBe(true);
    expect(byTestId('share-browser')).not.toBeNull();
    expect(pdf()).toBeNull();

    await click(tab('pdf'));
    expect(selected('pdf')).toBe(true);
    expect(pdf()).not.toBeNull();
    // Orientation names its radio group
    expect(groupName(pdf('orientation'))).toBe('Orientation');
    expect(byTestId('share-browser')).toBeNull();
    expect(share).toHaveBeenCalledTimes(1);

    await click(tab('link'));
    expect(byTestId('share-browser')).not.toBeNull();
    expect(share).toHaveBeenCalledTimes(2);
  });

  it('opens on the tab opened last in the session', async () => {
    const share = answers({ where: 'browser' });
    await render({ share });
    await click(tab('pdf'));
    expect(sessionStorage.getItem(SHARE_TAB_KEY)).toBe('pdf');

    act(() => root.unmount());
    root = createRoot(container);
    await render({ share });
    expect(selected('pdf')).toBe(true);
    expect(pdf()).not.toBeNull();
    // Link isn't checked until it shows
    expect(share).toHaveBeenCalledTimes(1);
  });

  it("has PDF alone, and no Link, where the storage can't say where the dagboard lives", async () => {
    // even when Link was the tab opened last
    sessionStorage.setItem(SHARE_TAB_KEY, 'link');
    await render({});
    expect(text()).toContain('Share prices');
    expect(tabs()).toEqual(['PDF']);
    expect(tab('link')).toBeNull();
    expect(selected('pdf')).toBe(true);
    expect(pdf()).not.toBeNull();
    expect(byTestId('share-checking')).toBeNull();
  });

  it('closes on Save as PDF, and asks for the PDF on the paper and in the orientation picked', async () => {
    await render({});
    // the locale's paper, in landscape at first
    expect((pdf('paper') as HTMLSelectElement).value).toBe('LETTER');
    await click(pdf('orientation')!.querySelector('input[value="Portrait"]'));
    await click(pdf('save'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({
      paper: 'LETTER',
      orientation: 'Portrait',
    });
    expect(onReport).not.toHaveBeenCalled();
  });

  it("counts Save as PDF as the dagboard shared, for the edition's analytics, and the other buttons not", async () => {
    const track = vi.fn();
    await render({}, { slots: { track } });
    await click(pdf('report'));
    expect(track).not.toHaveBeenCalled();
    await click(pdf('save'));
    expect(track).toHaveBeenCalledExactlyOnceWith('Dagboard shared', {
      method: 'pdf',
    });
  });

  it('closes on Lay out as a report, and asks for the report', async () => {
    await render({ share: answers({ where: 'browser' }) });
    await click(tab('pdf'));
    await click(pdf('report'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onReport).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
    expect(onEditReport).not.toHaveBeenCalled();
  });

  it("closes on Edit report layout, and asks for the report's layout, the one way to it", async () => {
    await render({});
    expect(pdf('edit-report')!.textContent).toBe('Edit report layout');
    await click(pdf('edit-report'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onEditReport).toHaveBeenCalledTimes(1);
    expect(onReport).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('has no Edit report layout where edit mode is off the table, as on a phone', async () => {
    await render({}, { editReport: false });
    expect(pdf('report')).not.toBeNull();
    expect(pdf('edit-report')).toBeNull();
  });

  it('opens on the tab asked for, as the right-click menu opens it on PDF, and keeps the tab opened last', async () => {
    const share = answers({ where: 'browser' });
    await render({ share }, { tab: 'pdf' });
    expect(tabs()).toEqual(['Link', 'PDF']);
    expect(selected('pdf')).toBe(true);
    expect(pdf()).not.toBeNull();
    expect(share).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(SHARE_TAB_KEY)).toBeNull();

    // opened without a tab, it opens on Link, as it did last
    act(() => root.unmount());
    root = createRoot(container);
    await render({ share });
    expect(selected('link')).toBe(true);
  });
});

describe("Share's edition tab, such as studio's People", () => {
  // The edition's tab, which says what it's given
  function Panel({ org, bucket, item }: ShareTarget) {
    return (
      <p data-testid="share-people">
        {item?.kind} {item?.title} in {org}.{bucket}
      </p>
    );
  }
  const slots = { shareTab: { label: 'People', Panel } };
  const place = { org: 'acme', bucket: 'research' };
  const tabs = () =>
    [...document.querySelectorAll('[role="tab"]')].map((t) => t.textContent);
  const selected = () =>
    document.querySelector('[role="tab"][aria-selected="true"]')?.textContent;

  it('comes first, and opens first, with where the dagboard is kept', async () => {
    await render({ share: answers({ where: 'browser' }) }, { slots, place });
    expect(tabs()).toEqual(['People', 'Link', 'PDF']);
    expect(selected()).toBe('People');
    expect(byTestId('share-people')!.textContent).toBe(
      'dagboard prices in acme.research'
    );
  });

  it('keeps the tab opened last, and the tab asked for', async () => {
    sessionStorage.setItem(SHARE_TAB_KEY, 'pdf');
    await render({}, { slots, place });
    expect(tabs()).toEqual(['People', 'PDF']);
    expect(selected()).toBe('PDF');

    act(() => root.unmount());
    root = createRoot(container);
    await render({}, { slots, place, tab: 'edition' });
    expect(selected()).toBe('People');
  });

  it('is left out without the edition’s tab, or without where the dagboard is kept', async () => {
    sessionStorage.setItem(SHARE_TAB_KEY, 'edition');
    await render({}, { place });
    expect(tabs()).toEqual(['PDF']);
    expect(selected()).toBe('PDF');

    act(() => root.unmount());
    root = createRoot(container);
    await render({}, { slots });
    expect(tabs()).toEqual(['PDF']);
  });
});

describe('a dagboard as a file', () => {
  it("isn't shared: Share has no export of it", async () => {
    await render({ share: answers({ where: 'browser' }) });
    expect(byTestId('share-export')).toBeNull();
    expect(button('Export this dagboard')).toBeUndefined();
    expect(document.body.textContent).not.toContain('.zip');
  });
});

describe('the commands that commit and push', () => {
  it('commit only what has changes, and quote the message for a shell', () => {
    expect(pushCommands(PUSHED_AND_CLEAN, 'prices')).toBe('git push');
    expect(
      pushCommands(
        { ...PUSHED_AND_CLEAN, uncommitted: ['x'] },
        'Ada\'s "$best" `one`'
      )
    ).toBe(
      'git add .\ngit commit -m "Update Ada\'s \\"\\$best\\" \\`one\\`"\ngit push'
    );
    expect(
      pushCommands(
        {
          ...PUSHED_AND_CLEAN,
          head: undefined,
          pushed: undefined,
          upstream: false,
          branch: 'trunk',
        },
        'prices'
      )
    ).toBe(
      'git add .\ngit commit -m "Update prices"\ngit push -u origin trunk'
    );
  });

  it("quote a name's ! apart, which bash and zsh expand inside double quotes, and a branch a shell would split", () => {
    expect(
      pushCommands(
        {
          ...PUSHED_AND_CLEAN,
          uncommitted: ['x'],
          upstream: false,
          branch: 'q1&q2',
        },
        'Q1!Sales!!'
      )
    ).toBe(
      `git add .\ngit commit -m "Update Q1"'!'"Sales"'!'""'!'""\ngit push -u origin "q1&q2"`
    );
    expect(
      pushCommands(
        { ...PUSHED_AND_CLEAN, upstream: false, branch: 'feature/v1.2_x-y' },
        'prices'
      )
    ).toBe('git push -u origin feature/v1.2_x-y');
  });

  it('set the upstream where the branch has none, though the remote has it, as after a push without -u', () => {
    expect(
      pushCommands(
        { ...PUSHED_AND_CLEAN, upstream: false, uncommitted: ['x'] },
        'Doubling'
      )
    ).toBe(
      'git add .\ngit commit -m "Update Doubling"\ngit push -u origin main'
    );
  });
});
