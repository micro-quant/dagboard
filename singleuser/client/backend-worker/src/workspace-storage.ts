// Where the workspace is kept: where the monoserver's storage driver keeps it, which
// singleuser.Storage/Status says, and whether the browser keeps the origin's data, which the
// window's StorageManager reports on and asks the browser to do.
//
// The monoserver's worker can't ask, since only a window has StorageManager.persist(), and the
// origin's data is the same whichever side reads it, so persisting calls the monoserver for
// nothing.
//
// Where the window has the File System Access API's folder picker, as Chromium on desktop does,
// the workspace can be kept in a folder on the device too. Only a window can show the picker, or
// ask for access to a folder again, which needs a click: the window does both, and hands the
// folder's handle to the monoserver, which syncs it, and upgrades it first when it keeps the
// workspace in the earlier releases' layout and the user agrees.
//
// The window also tells the monoserver whether the tab is shown, since the syncs follow that, and
// a worker can't see it. Where a dagboard lives, for Share, is the monoserver's to say, in any
// browser.
//
// Where the app offers cloud drives, in any browser, the workspace can be kept in a folder in one
// too: the window keeps the user's sign-in (drive-sign-in.ts), which only a click may open, and
// the monoserver lists the folders in the app's own folder in the drive, makes one and syncs it.
// A folder in a drive whose sign-in expired is allowed again by signing in again.
//
// Where the app offers accounts, the subscriber's dagboard.ai account is one more such place,
// after the drives, whose sign-in is the account's (account-drive.ts).
//
// In any browser, the workspace can be kept in a branch of a repo on GitHub too, with the user's
// own token for the host, which the window keeps (host-tokens.ts) and hands the monoserver as it
// changes. So can a repo on a git server the user names by its URL, with the server's own token,
// or none.
//
// A repo whose token the host refused is allowed again with a new token. Share names such a repo
// as a folder, by its URL, since no link opens a dagboard from one.
//
// Settings' Sync now syncs whichever of them keeps the workspace at once, in any browser.
//
// A sync that would delete or replace the user's work in the browser stops for their word, which
// the status's review asks for, as the first sync with a target just chosen does, with what it
// adds to each side. confirmSync gives it, or keepSync keeps the browser's versions instead, which
// it writes back to the target. Until the next one confirmed, undoSync takes it back.
//
// The monoserver's Changes stream tells the window which bricks a sync brought in, or another tab
// saved, so the pages read them again, and when the status changed, as a sync stopped to ask.

import type {
  DagboardShare, GitHost, WorkspaceDriveFolder, WorkspaceFolder, WorkspaceStorage, WorkspaceStorageStatus, WorkspaceSyncChange, WorkspaceSyncReview,
} from '@microquant/api-core';
import {
  ACCOUNT_DRIVE, DRIVE_NAMES, isGitServer, STORAGE_CHANGES, STORAGE_DRIVE_FOLDERS, STORAGE_FOLDER_HISTORY, STORAGE_SHARE, STORAGE_STATUS, STORAGE_SYNC, STORAGE_USE_BROWSER,
  STORAGE_USE_DRIVE, STORAGE_USE_FOLDER, STORAGE_USE_REPO, STORAGE_VISIBLE, type DriveFolders, type DriveFoldersRequest, type FolderHistoryRequest,
  type FolderStorageStatus, type ShareCheck, type StorageChanges, type StorageChangesRequest, type StorageDrive, type ShareRequest, type StorageStatus, type StorageStatusRequest,
  type SyncChange, type SyncFolderRequest, type SyncReview, type TabVisibility, type UseBrowserRequest, type UseDriveRequest, type UseFolderRequest, type UseRepoRequest,
} from '@microquant/contracts/storage';
import type { WindowAccountDrive } from './account-drive.ts';
import type { WindowDriveSignIn } from './drive-sign-in.ts';
import type { Gateway } from './gateway.ts';

/** The parts of a StorageManager the port uses. A worker's has no `persist`. */
export interface StorageManagerLike {
  persisted(): Promise<boolean>;
  persist?(): Promise<boolean>;
  estimate(): Promise<StorageEstimate>;
}

/** A folder the picker gave: a FileSystemDirectoryHandle, with the permission request TypeScript's DOM types lack. */
export interface PickedFolder {
  readonly kind: 'directory';
  readonly name: string;
  requestPermission?(descriptor: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
}

/** The window's folder picker, showDirectoryPicker: for the workspace's folder, to read and write, or for a source's, to read. */
export type FolderPicker = (options: { id: string; mode: 'read' | 'readwrite' }) => Promise<PickedFolder>;

/** What the port reads of the page's visibility: the window's document. */
export interface PageVisibility {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

/** The git hosts the workspace can be kept in a repo on. */
export const REPO_HOSTS: readonly GitHost[] = ['github.com', 'gitlab.com'];

// The picker remembers the last folder chosen under this id
const PICKER_ID = 'microquant-workspace';

/** The window's showDirectoryPicker, where it has one: Chromium on desktop. */
export function windowPicker(): FolderPicker | null {
  const show = (globalThis as { showDirectoryPicker?: FolderPicker }).showDirectoryPicker;
  return typeof show === 'function' ? (options) => show.call(globalThis, options) : null;
}

/**
 * The workspace's storage: its location from the monoserver, at each call, and the rest as
 * `storage()` reports it, looked up at each call, the window's `navigator.storage` by default.
 * Where there's none, as in an insecure context, or a method fails, the workspace isn't
 * persisted, and its sizes aren't known. A failed call to the monoserver fails `status()`. With
 * `picker`, it can keep the workspace in a folder too, with `drives`, in a folder in a cloud drive,
 * and with `account`, in a folder in the subscriber's account.
 */
export function windowStorage(
  gateway: Gateway, storage: () => StorageManagerLike | null | undefined = () => globalThis.navigator?.storage,
  picker: FolderPicker | null = null, drives?: WindowDriveSignIn, account?: WindowAccountDrive,
): WorkspaceStorage {
  const persisted = async (manager: StorageManagerLike | null | undefined) => (await manager?.persisted().catch(() => false)) ?? false;
  // The chosen folder's handle, or its drive, from the last status, so that a click asks for access straight away
  let chosen: PickedFolder | undefined;
  let chosenDrive: StorageDrive | undefined;
  // The drives and the account, by their ids, after the drives
  const offered: StorageDrive[] = [...(drives?.drives ?? [])];
  if (account !== undefined) {
    offered.push(ACCOUNT_DRIVE);
  }
  // The drive's sign-in, or the account's
  const signIn = (drive: StorageDrive): Promise<boolean> => {
    if (drive === ACCOUNT_DRIVE) {
      return account!.signIn();
    }
    return drives!.signIn(drive);
  };
  // Waits for the account's token, which the window gets once the account is used
  const using = async (drive: StorageDrive) => {
    if (drive === ACCOUNT_DRIVE) {
      await account?.use();
    }
  };

  // The monoserver's answer, and the browser's side, as the port's status
  const withBrowser = async (answering: Promise<StorageStatus>): Promise<WorkspaceStorageStatus> => {
    const manager = storage();
    const [answer, isPersisted, estimate] = await Promise.all([
      answering, persisted(manager), manager?.estimate().catch(() => undefined),
    ]);
    chosen = answer.location === 'folder' ? (answer.handle as PickedFolder | undefined) : undefined;
    chosenDrive = answer.location === 'folder' ? answer.drive : undefined;
    if (chosenDrive === ACCOUNT_DRIVE) {
      void account?.use();
    }
    return portStatus(answer, isPersisted, estimate);
  };
  // Once the window has the account's token, where the workspace is kept there, for a while at most
  const status = async () => {
    await account?.whenReady();
    return withBrowser(gateway.call<StorageStatus>(STORAGE_STATUS, {} satisfies StorageStatusRequest));
  };
  // A sync of whichever keeps the workspace, with the request's word
  const sync = (request: SyncFolderRequest = {}) => withBrowser(gateway.call<StorageStatus>(STORAGE_SYNC, request));

  return {
    status,
    persist: async () => {
      const manager = storage();
      if (manager?.persist === undefined) {
        return false;
      }
      return (await persisted(manager)) || manager.persist().catch(() => false);
    },
    share: async (dagboard, bucket): Promise<DagboardShare> => {
      const check = await gateway.call<ShareCheck>(STORAGE_SHARE, { dagboard, ...(bucket !== undefined && { bucket }) } satisfies ShareRequest);
      if (check.where !== 'repo') {
        return check;
      }
      const { host, path, branch } = check.repo;
      return !isGitServer(host)
        ? { ...check, repo: { host, path, branch } }
        : { where: 'folder', folder: `${host}/${path}`, access: check.access, ...(check.saved !== undefined && { saved: check.saved }) };
    },
    repoHosts: REPO_HOSTS,
    gitServers: true,
    useRepo: ({ host, path, branch, library }) => withBrowser(gateway.call<StorageStatus>(STORAGE_USE_REPO, {
      host, path, ...(branch !== undefined && { branch }), ...(library !== undefined && { library }),
    } satisfies UseRepoRequest)),
    // A repo goes back to the browser alone as a folder does
    useBrowser: () => withBrowser(gateway.call<StorageStatus>(STORAGE_USE_BROWSER, {} satisfies UseBrowserRequest)),
    ...(picker !== null && {
      chooseFolder: async ({ history }: { history?: boolean } = {}) => {
        let folder: PickedFolder;
        try {
          folder = await picker({ id: PICKER_ID, mode: 'readwrite' });
        } catch (err) {
          // The user closed the picker
          if (err instanceof Error && err.name === 'AbortError') {
            return undefined;
          }
          throw err;
        }
        return withBrowser(gateway.call<StorageStatus>(STORAGE_USE_FOLDER, { folder, ...(history !== undefined && { history }) } satisfies UseFolderRequest));
      },
      // The folder's git history, from the next sync
      folderHistory: (history) => withBrowser(gateway.call<StorageStatus>(STORAGE_FOLDER_HISTORY, { history } satisfies FolderHistoryRequest)),
    }),
    ...((picker !== null || offered.length > 0) && {
      allowFolder: async () => {
        // Asked while the click's activation lasts, with the handle or the drive the last status gave
        if (chosen === undefined && chosenDrive === undefined) {
          await status();
        }
        if (chosenDrive !== undefined && offered.includes(chosenDrive)) {
          return (await signIn(chosenDrive)) ? sync() : status();
        }
        if (chosen?.requestPermission === undefined || (await chosen.requestPermission({ mode: 'readwrite' })) !== 'granted') {
          return status();
        }
        return sync();
      },
      // A folder in the earlier releases' layout, which the monoserver upgrades before it syncs it
      upgradeFolder: () => sync({ upgrade: true }),
    }),
    // A repo syncs as a folder does, in any browser
    sync: () => sync(),
    // What the status's review says the sync would delete and replace, which the user agreed to
    confirmSync: () => sync({ confirm: true }),
    // This browser's versions of what the status's review names, which the user chose to keep
    keepSync: () => sync({ keep: true }),
    // The last sync the user confirmed, taken back
    undoSync: () => sync({ undo: true }),
    onChange: (changed) => {
      const listening = new AbortController();
      void (async () => {
        try {
          const changes = gateway.stream<StorageChanges>(STORAGE_CHANGES, {} satisfies StorageChangesRequest, { signal: listening.signal });
          for await (const { bricks, dagboards = [], listening: all, sources, widgets, status: moved } of changes) {
            changed({
              bricks, dagboards, ...(all && { all: true }), ...(sources && { sources: true }), ...(widgets && { widgets: true }), ...(moved && { status: true }),
            });
          }
        } catch (err) {
          if (!listening.signal.aborted) {
            console.error("The app stopped hearing the workspace's changes", err);
          }
        }
      })();
      return () => listening.abort();
    },
    ...(offered.length > 0 && {
      drives: offered.map((id) => ({ id, name: DRIVE_NAMES[id] })),
      driveSignedIn: (drive) => (drive === ACCOUNT_DRIVE ? account?.signedIn() : drives?.signedIn(drive)) ?? false,
      signInDrive: signIn,
      driveFolders: async (drive): Promise<WorkspaceDriveFolder[]> => {
        await using(drive);
        const { folders } = await gateway.call<DriveFolders>(STORAGE_DRIVE_FOLDERS, { drive } satisfies DriveFoldersRequest);
        return folders.map(({ id, name }) => ({ id, name }));
      },
      useDriveFolder: async (drive, folder, { library } = {}) => {
        await using(drive);
        return withBrowser(gateway.call<StorageStatus>(STORAGE_USE_DRIVE, { drive, ...folder, ...(library !== undefined && { library }) } satisfies UseDriveRequest));
      },
      signOutDrive: async (drive) => {
        await (drive === ACCOUNT_DRIVE ? account?.signOut() : drives?.signOut(drive));
        return status();
      },
    }),
  };
}

/**
 * The port's status: the monoserver's answer, with the folder's as `folderOf` gives it, and the
 * browser's side, whether it keeps the origin's data and the sizes it reports.
 */
function portStatus(answer: StorageStatus, persisted: boolean, estimate: StorageEstimate | undefined): WorkspaceStorageStatus {
  return {
    location: answer.location,
    ...(answer.location === 'folder' && { folder: folderOf(answer) }),
    persisted,
    ...(answer.unnamedLibrary && { unnamedLibrary: true }),
    ...(estimate?.usage !== undefined && { usage: estimate.usage }),
    ...(estimate?.quota !== undefined && { quota: estimate.quota }),
  };
}

/** The folder as the port says it: its drive with the drive's name, its changes without their paths, and without its handle. */
function folderOf(answer: FolderStorageStatus): WorkspaceFolder {
  return {
    name: answer.folder,
    ...(answer.drive !== undefined && { drive: { id: answer.drive, name: DRIVE_NAMES[answer.drive] } }),
    ...(answer.repo !== undefined && { repo: answer.repo }),
    access: answer.access,
    ...(answer.lastSync !== undefined && { lastSync: answer.lastSync }),
    conflicts: answer.conflicts,
    skipped: answer.skipped,
    ...(answer.missing && { missing: true }),
    ...(answer.upgrade && { upgrade: true }),
    ...(answer.review !== undefined && { review: reviewOf(answer.review) }),
    ...(answer.undo !== undefined && { undo: { at: answer.undo.at, deleted: changesOf(answer.undo.deleted), replaced: changesOf(answer.undo.replaced) } }),
    ...(answer.history && { history: true }),
    ...(answer.ownGit && { ownGit: true }),
  };
}

/** What a sync that stopped would delete, replace, or add to each side on a first sync. */
function reviewOf({ deleted, replaced, first }: SyncReview): WorkspaceSyncReview {
  return {
    deleted: changesOf(deleted),
    replaced: changesOf(replaced),
    ...(first !== undefined && {
      first: { toFolder: changesOf(first.toFolder), toBrowser: changesOf(first.toBrowser), ...(first.another && { another: true as const }) },
    }),
  };
}

/** Each change by its kind and name, without its path in the folder. */
function changesOf(changes: SyncChange[]): WorkspaceSyncChange[] {
  return changes.map(({ kind, name }) => ({ kind, name }));
}

/** How long the tab, shown again, waits for the sign-ins due to be renewed before it tells the monoserver, in ms. */
export const WAKE_WAIT_MS = 5_000;
/** How often the window looks at the clock for sign-ins due to be renewed, in ms. */
export const WAKE_CHECK_MS = 60_000;

/** What followVisibility uses of the window's timers. */
export interface WakeTimers {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
  setInterval(run: () => void, ms: number): unknown;
  clearInterval(timer: unknown): void;
}

const windowTimers: WakeTimers = {
  setTimeout: (run, ms) => globalThis.setTimeout(run, ms),
  clearTimeout: (timer) => globalThis.clearTimeout(timer as number),
  setInterval: (run, ms) => globalThis.setInterval(run, ms),
  clearInterval: (timer) => globalThis.clearInterval(timer as number),
};

/**
 * Tells the monoserver whether the tab is shown, now and as it changes, so its folder syncs when
 * the tab is shown again and stops its periodic syncs while it's hidden. Returns the stop.
 *
 * `wake` renews the sign-ins whose renewal is due by the clock. A browser's timers don't count the
 * time the computer sleeps, so after a sleep a renewal's timer fires late, while the token it renews
 * has expired by the clock, and the monoserver's first sync would have the drive refuse it, and ask
 * the user to sign in again. So a tab shown again renews them first, waiting WAKE_WAIT_MS at most
 * where the network isn't back, and the window looks at the clock every WAKE_CHECK_MS too, for a
 * computer that slept while the tab stayed shown.
 */
export function followVisibility(
  gateway: Gateway, page: PageVisibility | null | undefined, wake: () => Promise<unknown> = async () => {}, timers: WakeTimers = windowTimers,
): () => void {
  if (!page) {
    return () => {};
  }
  // The changes, told in turn, so that a hidden tab's word never overtakes a shown one's waiting for the renewals
  let telling = Promise.resolve();
  const renewed = () => {
    let timer: unknown;
    const waited = new Promise<void>((done) => {
      timer = timers.setTimeout(done, WAKE_WAIT_MS);
    });
    return Promise.race([wake().catch(() => {}), waited]).finally(() => timers.clearTimeout(timer));
  };
  const tell = () => {
    const shown = page.visibilityState === 'visible';
    telling = telling.then(async () => {
      if (shown) {
        await renewed();
      }
      gateway.call(STORAGE_VISIBLE, { shown } satisfies TabVisibility).catch(() => {});
    });
  };
  tell();
  page.addEventListener('visibilitychange', tell);
  const check = timers.setInterval(() => void wake().catch(() => {}), WAKE_CHECK_MS);
  return () => {
    page.removeEventListener('visibilitychange', tell);
    timers.clearInterval(check);
  };
}
