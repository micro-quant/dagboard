// Where the workspace is kept, how its syncs with a folder, a drive or a repo go, and where a
// dagboard lives for Share.

import type { WorkspaceDrive, WorkspaceDriveFolder, WorkspaceDriveId } from './drives.ts';
import type { GitHost, RepoHost } from './git-hosts.ts';

/**
 * Where the workspace is kept: in this browser, on the app's origin, or there and in a folder on
 * the device, or in a cloud drive, that the app syncs with.
 */
export type WorkspaceLocation = 'browser' | 'folder';

/** The folder the workspace is kept in too, and how its syncs go. */
export interface WorkspaceFolder {
  /** The folder's name. Browsers give no path. */
  name: string;
  /** The cloud drive the folder is in, for one that isn't on the device. */
  drive?: WorkspaceDrive;
  /**
   * The repo's branch the workspace is kept in, for one on a git host: then `name` is the
   * repo's `<host>/<path>`, or on a git server by its URL, the repo's URL.
   */
  repo?: WorkspaceRepo;
  /**
   * Whether the app may read and write it. While it's `prompt`, a click can allow it again: for a
   * folder in a drive, by signing in to the drive again, and for a repo, with a new token for its host.
   */
  access: 'granted' | 'prompt' | 'denied';
  /** When it last synced, in RFC 3339. */
  lastSync?: string;
  /** The conflict copies in the folder's `conflicts/`, which keep the side that lost each conflict. */
  conflicts: number;
  /** The files the last sync left alone, since it couldn't read or write them. */
  skipped: number;
  /** Whether the last sync found the folder gone, moved or deleted. */
  missing?: true;
  /**
   * Whether the folder keeps the workspace in the earlier releases' layout, which the app doesn't
   * sync until the user agrees to upgrade it to the workspace's repo layout.
   */
  upgrade?: true;
  /**
   * What the last sync would have deleted or replaced in this browser, or the first sync with a
   * folder just chosen would add to each side, where it stopped before doing any of it: the folder
   * doesn't sync until the user agrees, with confirmSync, or keeps this browser's versions, with
   * keepSync, which a first sync doesn't take, but with a folder that keeps another workspace.
   */
  review?: WorkspaceSyncReview;
  /**
   * What the last sync the user confirmed deleted or replaced in this browser, which undoSync brings
   * back, until the next sync they confirm.
   */
  undo?: WorkspaceSyncUndo;
  /** Whether the folder on the device is a git repo too, whose history the app keeps, a commit per sync that changes it. */
  history?: true;
  /** Whether the folder on the device has a `.git` of the user's own, which the app leaves alone. */
  ownGit?: true;
}

/** What a sync would delete, replace or add: a dagboard, a brick, a widget, a data file or the settings. */
export interface WorkspaceSyncChange {
  kind: 'dagboard' | 'brick' | 'widget' | 'data' | 'settings';
  /** The dagboard's title, the brick's or the widget's name, the data file's path, or the settings file's path. */
  name: string;
}

/**
 * A sync that stopped for the user's word: one that would delete in this browser what the folder
 * no longer has, which the user didn't delete here, or replace many of this browser's files with
 * the folder's versions, or the first sync with a folder just chosen.
 */
export interface WorkspaceSyncReview {
  deleted: WorkspaceSyncChange[];
  replaced: WorkspaceSyncChange[];
  /**
   * Set for the first sync with the folder since it was chosen, which stops to say what it adds to
   * the folder, from this browser, and to this browser, from the folder, even though it deletes
   * nothing: then deleted and replaced are empty.
   */
  first?: WorkspaceSyncFirst;
}

/** What the first sync with a folder just chosen adds to the folder, from this browser, and to this browser, from the folder. */
export interface WorkspaceSyncFirst {
  toFolder: WorkspaceSyncChange[];
  toBrowser: WorkspaceSyncChange[];
  /**
   * Set when the folder keeps another workspace, with nothing in common with this browser's, which
   * the sync doesn't merge: toFolder is then this browser's workspace, which keepSync writes to the
   * folder in place of the folder's, and toBrowser the folder's, which confirmSync brings into this
   * browser in place of this browser's. Each copies what it replaces or removes to the folder's
   * conflicts folder first.
   */
  another?: true;
}

/** A sync the user confirmed, which its undo can take back: what it deleted and replaced in this browser, and when, in RFC 3339. */
export interface WorkspaceSyncUndo extends WorkspaceSyncReview {
  at: string;
}

/** A branch of a repo on a git host, which the workspace is kept in, or on a git server by its URL. */
export interface WorkspaceRepo {
  host: RepoHost;
  /** The repo's path there, `<owner>/<name>`, or on a git server, the path of the repo's URL, such as `ada/dagboards.git`. */
  path: string;
  branch: string;
}

/** Where the workspace is kept, and how safely. */
export interface WorkspaceStorageStatus {
  location: WorkspaceLocation;
  /** With location `folder`. */
  folder?: WorkspaceFolder;
  /** Whether the browser keeps the site's data when storage runs low, rather than evicting it. */
  persisted: boolean;
  /** The bytes the whole site uses, the app's offline files included, where the browser says. */
  usage?: number;
  /** The bytes the site may use, where the browser says. */
  quota?: number;
  /**
   * Whether the workspace's library still has the name nobody chose, `workspace`, though the
   * workspace has bricks of its own: useRepo, and useDriveFolder but for the subscriber's account,
   * take a name for it, since others reach the repo or the drive's folder.
   */
  unnamedLibrary?: boolean;
}

/**
 * Where the workspace is kept: the origin's IndexedDB, whose data the browser may
 * evict when storage runs low, unless it agrees to keep it, and a folder on the device too, where
 * the browser lets a page keep one. Only the single-user edition has it: backend-http
 * has none.
 */
export interface WorkspaceStorage {
  /**
   * The location from the backend, where its storage driver keeps the workspace, at
   * each call, and the rest from the browser. It rejects when the backend's call fails.
   */
  status(): Promise<WorkspaceStorageStatus>;
  /**
   * Asks the browser to keep the site's data when storage runs low, and resolves with whether it
   * does. Some browsers ask the user, and others decide alone, from signals such as the app being
   * installed. It never rejects: where the browser can't be asked, it resolves with false.
   */
  persist(): Promise<boolean>;
  /**
   * Only where the browser lets a page keep files in a folder the user chooses, as Chromium on
   * desktop does. Shows the folder picker, and keeps the workspace in the folder chosen too, from
   * now on: an empty folder gets the workspace, and one that keeps a workspace is merged with it,
   * once upgraded if it keeps it in the earlier releases' layout. With `history`, true by default,
   * the folder is a git repo too, whose history the app keeps, unless it has a `.git` of the
   * user's own. Resolves with the new status, or undefined when the user cancels. Rejects
   * with the backend's Response when it refuses the folder, as one with other files.
   */
  chooseFolder?(options?: { history?: boolean }): Promise<WorkspaceStorageStatus | undefined>;
  /**
   * Starts or stops keeping the git history of the folder on the device that the workspace is kept
   * in, from the next sync. Turning it off leaves the folder's `.git` as it is. Resolves
   * with the new status, and rejects with the backend's Response, as for a folder whose `.git` is
   * the user's own.
   */
  folderHistory?(history: boolean): Promise<WorkspaceStorageStatus>;
  /**
   * With the folder's access at `prompt`, asks the browser to let the app read and write it again,
   * or, for a folder in a cloud drive, opens the drive's sign-in again, which needs a click, and
   * syncs it once it may. Resolves with the new status.
   */
  allowFolder?(): Promise<WorkspaceStorageStatus>;
  /** Keeps the workspace in this browser only, from now on. The folder keeps its files. Resolves with the new status. */
  useBrowser?(): Promise<WorkspaceStorageStatus>;
  /**
   * The cloud drives the workspace can be kept in a folder of, where the app offers any,
   * on any browser, with the five methods after it, and the subscriber's account, where the
   * app offers accounts, whose sign-in is the account's.
   */
  drives?: readonly WorkspaceDrive[];
  /** Whether this browser keeps a sign-in to the drive, which may have expired: without one, a click signs in before the app lists the drive's folders. */
  driveSignedIn?(drive: WorkspaceDriveId): boolean;
  /**
   * Opens the drive's sign-in in a window of its own, which only a click may, and resolves with
   * whether the user signed in: false when they refused or closed it. The browser keeps the
   * sign-in as it keeps the AI key, and the backend only the access token. Rejects with a
   * Response where the browser blocked the window or the drive refused.
   */
  signInDrive?(drive: WorkspaceDriveId): Promise<boolean>;
  /** The folders in the app's own folder in the drive, by name, once the user signed in. Rejects with the backend's Response. */
  driveFolders?(drive: WorkspaceDriveId): Promise<WorkspaceDriveFolder[]>;
  /**
   * Keeps the workspace in a folder in the drive too, from now on, as chooseFolder does in one on
   * the device: a folder in the app's own folder by its id, or a new one there by its name. Resolves
   * with the new status, and rejects with the backend's Response, as for a folder with other files.
   * `library` names the workspace's library where neither its settings nor the folder name one:
   * where the status says `unnamedLibrary`, a drive's folder takes one.
   */
  useDriveFolder?(
    drive: WorkspaceDriveId,
    folder: { id: string } | { name: string },
    options?: { library?: string }
  ): Promise<WorkspaceStorageStatus>;
  /**
   * The git hosts the workspace can be kept in a repo on, in any browser, with the user's
   * own token for the host, which HostTokens keeps.
   */
  repoHosts?: readonly GitHost[];
  /**
   * Whether the workspace can be kept in a repo on a git server the user names by its URL,
   * such as Gitea, Forgejo or `git http-backend`, over git's smart HTTP protocol: at an `https://`
   * URL, or `http://` on this device. useRepo then takes the server's origin as the host, and the
   * path of the repo's URL, with the server's own token, which HostTokens keeps, or none.
   */
  gitServers?: boolean;
  /**
   * Keeps the workspace in a branch of a repo on a git host too, from now on, as chooseFolder does
   * in a folder: the branch named, or the repo's default branch. An empty repo gets the workspace,
   * and one that keeps a workspace opens as it is. Resolves with the new status, and rejects with
   * the backend's Response, as for a repo the token can't see or write, or one with other files.
   * `library` names the workspace's library where neither its settings nor the repo name one: where
   * the status says `unnamedLibrary`, it takes one.
   */
  useRepo?(repo: { host: RepoHost; path: string; branch?: string; library?: string }): Promise<WorkspaceStorageStatus>;
  /** Forgets this browser's sign-in to the drive, in every tab, so a folder there syncs no more until the user signs in again. Resolves with the new status. */
  signOutDrive?(drive: WorkspaceDriveId): Promise<WorkspaceStorageStatus>;
  /**
   * Upgrades a folder in the earlier releases' layout to the workspace's repo layout, after copying
   * its old files to its conflicts folder, and syncs it. Resolves with the new status.
   */
  upgradeFolder?(): Promise<WorkspaceStorageStatus>;
  /**
   * Syncs the folder, the drive's folder or the repo now, when the app may write it, as the
   * periodic syncs do (Sync now). Resolves with the new status, and rejects with the
   * backend's Response as the sync fails.
   */
  sync?(): Promise<WorkspaceStorageStatus>;
  /**
   * Does what the folder's review says the last sync would do, once the user agreed: deletes and
   * replaces those in this browser, after copying each to the folder's conflicts folder, or, for a
   * first sync, adds those to each side, or, where the folder keeps another workspace, brings the
   * folder's into this browser in place of this browser's, which it copies there first. A sync that
   * would now delete, replace or first add more stops again, with the new review. Resolves with the
   * new status.
   */
  confirmSync?(): Promise<WorkspaceStorageStatus>;
  /**
   * Keeps this browser's versions of what the folder's review names, once the user chose to: writes
   * those the last sync would delete back to the folder, and those it would replace over the
   * folder's, after copying the folder's versions to its conflicts folder, so the next sync has
   * nothing to ask. A sync that would now delete or replace more stops again, with the new review.
   * For the first sync with a folder that keeps another workspace, writes this browser's workspace
   * to the folder in place of the folder's. Resolves with the new status, and rejects with the
   * backend's Response for any other first sync's review, which keeps all of this browser's work
   * already.
   */
  keepSync?(): Promise<WorkspaceStorageStatus>;
  /**
   * Undoes the last sync the user confirmed, as the folder's undo says: brings back in this browser
   * what it deleted or replaced, from the copies in the folder's conflicts folder, but what changed
   * here since, and then syncs, which writes them back to the folder. Resolves with the new status,
   * and rejects with the backend's Response where there's nothing of it to bring back.
   */
  undoSync?(): Promise<WorkspaceStorageStatus>;
  /**
   * Where the dagboard lives, for Share's link: in this browser alone, in a folder, or in a
   * folder that's a git repo's working tree, with what git has of it. A folder the app may write
   * syncs first, so the answer sees the dagboard as saved. A dagboard of a source the user added,
   * in its `bucket`, lives where the source is. Rejects with the backend's Response.
   */
  share?(dagboard: string, bucket?: string): Promise<DagboardShare>;
  /**
   * Calls `changed` with the workspace's bricks and dagboards that change under the page: those a sync brings in from the folder, the drive's folder or the repo, and those
   * another tab saves, by their ids. Once the backend listens, it calls it with `all`, since any
   * may have changed before.
   * Returns the stop.
   */
  onChange?(changed: (changes: WorkspaceChanges) => void): () => void;
}

/** What changed under the page, as WorkspaceStorage.onChange tells it. */
export interface WorkspaceChanges {
  /** The bricks that changed, by their ids. */
  bricks: string[];
  /** The dagboards that changed, by their buckets and ids, such as `_private/Prices`. */
  dagboards?: string[];
  /** Anything may have changed, all bricks and dagboards included. */
  all?: boolean;
  /** The sources were added, changed or removed elsewhere, so they, and all the bricks and dagboards they show, may have changed. */
  sources?: boolean;
  /** The widget packages installed, their sources or the publishers allowed changed elsewhere. */
  widgets?: boolean;
  /** The storage's status changed, as when a sync stopped for the user's word, so it's read again. */
  status?: boolean;
}

/**
 * Where a dagboard lives, for Share, as @microquant/contracts/storage's ShareCheck has it,
 * written out, since studio doesn't load that entry:
 * - `browser`: in this browser alone, where no one else can open it;
 * - `folder`: in a folder that isn't a git repo, by its name, or one the app may not read until
 *   the user allows it again, with whether it has the dagboard's `.dgb` while the app may read it;
 * - `drive`: in a folder in a cloud drive, by the drive's id for it, as `folder` is;
 * - `repo`: in a branch of a repo on GitHub or GitLab that the workspace is kept in, with
 *   the branch's commit as the app last synced it, as `folder` is. A repo on a git server by its
 *   URL is a `folder`, named by the repo's URL, since no link opens a dagboard from one;
 * - `git`: in a git repo's working tree, with the branch HEAD names and its commit, the URL of the
 *   remote the branch pushes to and the commit it had of it when git last pushed or fetched,
 *   whether the config names the branch's upstream, so that a bare `git push` pushes it,
 *   whether that commit is HEAD's or after it, and holds the dagboard, and the dagboard's files,
 *   its `.dgb`, its results and its library's, that HEAD's commit doesn't hold as the folder has
 *   them, by their paths in the repo.
 */
export type DagboardShare =
  | { where: 'browser' }
  | { where: 'folder'; folder: string; access: WorkspaceFolder['access']; saved?: boolean }
  | { where: 'drive'; drive: WorkspaceDriveId; id: string; folder: string; access: WorkspaceFolder['access']; saved?: boolean }
  | { where: 'repo'; repo: WorkspaceRepo & { host: GitHost }; access: WorkspaceFolder['access']; saved?: boolean; commit?: string }
  | {
    where: 'git'; folder: string; saved: boolean; branch?: string; head?: string; remote?: string; pushed?: string; upstream: boolean;
    headPushed: boolean; inPushed: boolean; uncommitted: string[];
  };
