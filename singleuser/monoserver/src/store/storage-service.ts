// The single-user edition's Storage methods over the object store, for the port
// router: where its driver keeps the workspace, and, over a folder's driver, the
// methods that choose the folder, go back to the browser alone, sync now and follow the tab's
// visibility, and turn the folder's git history on or off, and where a dagboard lives, for Share. With the cloud drives,
// the window gives it the token it has for a drive, and it lists the folders in the app's own
// folder in the drive and keeps the workspace in one, whose dagboards Share gives a drive's link. A
// subscriber's account is one more drive, whose token is their ID token, and whose
// folders no one else opens. The window gives it the user's token for a git host too, and it keeps
// the workspace in a branch of a repo there, whose dagboards Share gives the repo's link. They're `singleuser.Storage/<Method>`, with
// no gateway method or proto (@microquant/contracts/storage), as Bundles' are. Its Changes stream
// tells the window which bricks and dagboards a sync brought in, or another tab saved, so an open
// brick's page shows what runs, and an open dagboard what's saved. A new workspace's library is
// named from the place it's first kept in, and one whose library still has the default name is
// named by the user before it's kept where others reach it (storage-service/library.ts).
//
// The class keeps the methods over a folder on the device, and the stream, Share, and the methods
// for the cloud drives and the git hosts are in storage-service/.

import { Code, RpcError, type CallContext } from '@microquant/contracts/rpc';
import {
  STORAGE_CHANGES, STORAGE_DRIVE_FOLDERS, STORAGE_DRIVE_TOKEN, STORAGE_FOLDER_HISTORY, STORAGE_REPO_TOKEN, STORAGE_SHARE, STORAGE_STATUS, STORAGE_SYNC,
  STORAGE_USE_BROWSER, STORAGE_USE_DRIVE, STORAGE_USE_FOLDER, STORAGE_USE_REPO, STORAGE_VISIBLE, type DriveFolders, type DriveFoldersRequest,
  type DriveTokenRequest, type FolderHistoryRequest, type RepoTokenRequest, type ShareCheck, type ShareRequest, type StorageChanges,
  type StorageStatus, type SyncFolderRequest, type TabVisibility, type UseDriveRequest, type UseFolderRequest, type UseRepoRequest,
} from '@microquant/contracts/storage';
import type { Drives } from './drive/index.ts';
import type { FolderDriver } from './folder/index.ts';
import type { FolderHandle } from './folder/handles.ts';
import type { ObjectStore } from './object-store.ts';
import type { Repos } from './repo/repos.ts';
import { storageChanges } from './storage-service/changes.ts';
import { holdDriveToken, listDriveFolders, useDriveFolder } from './storage-service/drives.ts';
import { holdRepoToken, useRepoBranch } from './storage-service/repos.ts';
import { libraryState, placeLibrary } from './storage-service/library.ts';
import { shareCheck } from './storage-service/share.ts';
import { sourceThere, type SourceFolders } from './storage-service/source-folders.ts';

export class StorageService {
  private readonly store: ObjectStore;
  private readonly folder?: FolderDriver;
  private readonly drives?: Drives;
  private readonly repos?: Repos;
  private readonly sources?: SourceFolders;
  private readonly appLibraries: () => Iterable<string>;

  /**
   * Over `store`, and `folder`, its driver, when the workspace may be kept in a folder too, in a
   * folder in `drives` and in a repo of `repos`, but in none of `sources`' folders. The
   * workspace's library can't take the name of one of `appLibraries`.
   */
  constructor(
    store: ObjectStore, folder?: FolderDriver, drives?: Drives, repos?: Repos, sources?: SourceFolders, appLibraries: () => Iterable<string> = () => [],
  ) {
    this.store = store;
    this.folder = folder;
    this.drives = folder && drives;
    this.repos = folder && repos;
    this.sources = sources;
    this.appLibraries = appLibraries;
  }

  /** The methods served, each from a request body to its answer. */
  methods(): Record<string, (body: unknown) => Promise<unknown>> {
    return {
      [STORAGE_STATUS]: () => this.status(),
      [STORAGE_USE_FOLDER]: (body) => this.useFolder(body as UseFolderRequest),
      [STORAGE_USE_BROWSER]: () => this.useBrowser(),
      [STORAGE_SYNC]: (body) => this.sync(body as SyncFolderRequest | undefined),
      [STORAGE_FOLDER_HISTORY]: (body) => this.folderHistory(body as FolderHistoryRequest),
      [STORAGE_VISIBLE]: async (body) => {
        this.folder?.visible((body as TabVisibility | undefined)?.shown !== false);
        return {};
      },
      [STORAGE_SHARE]: (body) => this.share(body as ShareRequest),
      [STORAGE_DRIVE_TOKEN]: async (body) => {
        this.driveToken(body as DriveTokenRequest);
        return {};
      },
      [STORAGE_DRIVE_FOLDERS]: (body) => this.driveFolders(body as DriveFoldersRequest),
      [STORAGE_USE_DRIVE]: (body) => this.useDrive(body as UseDriveRequest),
      [STORAGE_REPO_TOKEN]: async (body) => {
        this.repoToken(body as RepoTokenRequest);
        return {};
      },
      [STORAGE_USE_REPO]: (body) => this.useRepo(body as UseRepoRequest),
    };
  }

  /** The streamed methods, each from a request body and its call to its answers. */
  streams(): Record<string, (body: unknown, context: CallContext) => AsyncIterable<unknown>> {
    return { [STORAGE_CHANGES]: (_body, { signal }) => this.changes(signal) };
  }

  /** The workspace's bricks and dagboards that change under the window, until `signal` aborts (storage-service/changes.ts). */
  changes(signal: AbortSignal): AsyncGenerator<StorageChanges> {
    return storageChanges(this.store, this.sources, this.folder, signal);
  }

  /**
   * Where the workspace is kept: the driver's status, which never rejects, with the folder's
   * handle, and whether the workspace's library is still to be named before it's kept where others
   * reach it, where the app can keep it in a repo or a drive.
   */
  async status(): Promise<StorageStatus> {
    const status = await this.store.status();
    const unnamed = (this.repos !== undefined || this.drives !== undefined) && (await this.unnamedLibrary());
    const named = { ...status, ...(unnamed && { unnamedLibrary: true as const }) };
    if (named.location !== 'folder' || this.folder === undefined) {
      return named;
    }
    const handle = await this.folder.chosen().catch(() => undefined);
    return { ...named, ...(handle !== undefined && { handle }) };
  }

  // Whether the workspace's library still has the default name, though the workspace has bricks of
  // its own, which a status that can't read the store says nothing of
  private async unnamedLibrary(): Promise<boolean> {
    return (await libraryState(this.store, this.appLibraries()).catch(() => undefined))?.bricks === true;
  }

  /**
   * Keeps the workspace in the request's folder too, and syncs it at once, as FolderDriver.use
   * does, with its refusals. FAILED_PRECONDITION where the workspace can't be kept in a folder.
   */
  async useFolder(request: UseFolderRequest): Promise<StorageStatus> {
    const folder = this.folderDriver();
    if (!isFolder(request?.folder)) {
      throw new RpcError(Code.INVALID_ARGUMENT, 'UseFolder takes the handle of the folder to keep the workspace in');
    }
    const source = await this.sources?.folder(request.folder);
    if (source !== undefined) {
      throw sourceThere(request.folder.name, source);
    }
    const library = await placeLibrary(this.store, { name: request.folder.name, shared: false }, request.library, this.appLibraries());
    await folder.use(request.folder, { history: request.history !== false, ...(library !== undefined && { library }) });
    return this.status();
  }

  /** Keeps the workspace in the browser only, from now on: the folder keeps its files. */
  async useBrowser(): Promise<StorageStatus> {
    await this.folder?.useBrowser();
    return this.status();
  }

  /**
   * Syncs the folder now, when there's one the app may write, and rejects as the sync fails. With
   * `upgrade`, upgrades a folder in format 1's layout first, as the status asks, with `confirm`,
   * does what the status's review says the sync would delete and replace, with `keep`, writes this
   * browser's versions of those to the folder instead, and with `undo`, brings
   * back what the last sync the user confirmed deleted and replaced, as the status's undo says.
   */
  async sync(request?: SyncFolderRequest): Promise<StorageStatus> {
    await this.folder?.sync({
      upgrade: request?.upgrade === true, confirm: request?.confirm === true, keep: request?.keep === true, undo: request?.undo === true,
    });
    return this.status();
  }

  /**
   * Starts or stops keeping the git history of the folder on the device that the workspace is kept
   * in, as FolderDriver.keepHistory does, with its refusals.
   */
  async folderHistory(request: FolderHistoryRequest): Promise<StorageStatus> {
    const folder = this.folderDriver();
    if (typeof request?.history !== 'boolean') {
      throw new RpcError(Code.INVALID_ARGUMENT, 'FolderHistory takes history, true or false');
    }
    await folder.keepHistory(request.history);
    return this.status();
  }

  /** Where the dagboard lives, for its link (storage-service/share.ts). */
  async share(request: ShareRequest): Promise<ShareCheck> {
    return shareCheck(this.store, this.folder, this.sources, request);
  }

  /** Holds the token the window has for the drive, or forgets the drive's, and a folder in it syncs at once with a new one. */
  driveToken(request: DriveTokenRequest): void {
    holdDriveToken(this.driveList(), request);
  }

  /** The folders in the app's own folder in the drive, by name (storage-service/drives.ts). */
  async driveFolders(request: DriveFoldersRequest): Promise<DriveFolders> {
    return listDriveFolders(this.driveList(), request);
  }

  /**
   * Keeps the workspace in a folder in the drive too, as useFolder does in one on the device: the
   * folder there with the request's id, or a new one in the app's own folder with its name, or the
   * one of that name there already.
   */
  async useDrive(request: UseDriveRequest): Promise<StorageStatus> {
    await useDriveFolder(this.folderDriver(), this.driveList(), this.sources, request, (place) =>
      placeLibrary(this.store, place, request?.library, this.appLibraries()));
    return this.status();
  }

  /**
   * Holds the user's token for the git host, or forgets the host's, and a repo there syncs at once
   * with a new one, or, with a path, a private source's own token (storage-service/repos.ts).
   */
  repoToken(request: RepoTokenRequest): void {
    holdRepoToken(this.repoList(), request);
  }

  /**
   * Keeps the workspace in a branch of a repo on the git host too, as useFolder does in a folder on
   * the device: the request's branch, or the repo's default branch. NOT_FOUND for a repo the token
   * can't see, or a branch that isn't there, and PERMISSION_DENIED for a repo it can't write.
   */
  async useRepo(request: UseRepoRequest): Promise<StorageStatus> {
    await useRepoBranch(this.folderDriver(), this.repoList(), request, (place) =>
      placeLibrary(this.store, place, request?.library, this.appLibraries()));
    return this.status();
  }

  private repoList(): Repos {
    if (this.repos === undefined) {
      throw new RpcError(Code.FAILED_PRECONDITION, "This app can't keep the workspace in a repo");
    }
    return this.repos;
  }

  private driveList(): Drives {
    if (this.drives === undefined) {
      throw new RpcError(Code.FAILED_PRECONDITION, "This app can't keep the workspace in a cloud drive");
    }
    return this.drives;
  }

  private folderDriver(): FolderDriver {
    if (this.folder === undefined) {
      throw new RpcError(Code.FAILED_PRECONDITION, "This browser keeps the workspace in the browser only, and can't keep it in a folder");
    }
    return this.folder;
  }
}

// A folder's handle, as the window's picker gives it, once postMessage has copied it
const isFolder = (value: unknown): value is FolderHandle =>
  typeof value === 'object' && value !== null && (value as { kind?: unknown }).kind === 'directory'
  && typeof (value as { getDirectoryHandle?: unknown }).getDirectoryHandle === 'function';
