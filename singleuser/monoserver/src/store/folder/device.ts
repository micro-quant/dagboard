// What a folder's driver keeps on the device beside the workspace: the folder the user
// chose, with its handle, or the drive's folder, by its id, or a repo's branch, and
// each file's state as of the last sync, in the origin's `microquant-device` database. The
// workspace's own database keeps its schema, so release.json and the Service Worker's schema check
// don't change.

import { RpcError } from '@microquant/contracts/rpc';
import type { DriveFolderRef, StorageDrive, StorageRepo, SyncChange, SyncReview } from '@microquant/contracts/storage';
import { committed, openDatabase, settle, storageFailure, type Migration } from '../database.ts';
import type { ObjectKey } from '../driver.ts';
import type { FolderHandle } from './handles.ts';

/** The device's database. */
export const DEVICE_DATABASE = 'microquant-device';

/** The folder the workspace is kept in, and how its last sync went. */
export interface FolderChoice {
  /** A folder on the device, as the window's picker gave it. */
  handle?: FolderHandle;
  /** Or a folder in a cloud drive, which the driver opens for each sync. */
  drive?: DriveFolderRef<StorageDrive>;
  /** Or a branch of a repo on a git host, which the driver opens for each sync and commits to. */
  repo?: StorageRepo;
  /**
   * For a folder in the subscriber's account: the account it's in, by its user id, as the token the
   * window gave says. Two accounts give a folder of the same name the same id, so the id alone can't
   * tell one account's folder from another's.
   */
  account?: string;
  /** When it was chosen, in RFC 3339, which tells one choice from the next. */
  chosen: string;
  /** When it last synced, in RFC 3339. */
  lastSync?: string;
  /** The conflict copies in its `conflicts/`, at the last sync. */
  conflicts: number;
  /** The files the last sync left alone. */
  skipped: number;
  /** Whether the last sync found the folder gone, moved or deleted. */
  missing?: boolean;
  /**
   * Whether the folder keeps the workspace in format 1's layout, which a sync upgrades to the repo
   * layout once the user agrees: `ask` until then, and `agreed` until it's done.
   */
  upgrade?: 'ask' | 'agreed';
  /** Whether the folder on the device is a git repo too, whose history the app keeps, a commit per sync that changes it (history.ts). */
  history?: boolean;
  /**
   * The name the workspace's library takes where neither the user's settings nor the folder name
   * one, as the user chose it, or from the folder's name for a new workspace.
   */
  library?: string;
  /** What the last sync would have deleted or replaced in the working copy, where it stopped to wait for the user's word. */
  review?: SyncReview;
  /** What the last sync the user confirmed deleted or replaced in the working copy, which its undo brings back. */
  undo?: KeptSync;
}

/**
 * A sync the user confirmed, which kept a copy of each file it deleted or replaced in the working
 * copy, in the folder's `conflicts/<stamp>/`, so its undo can bring them back.
 */
export interface KeptSync {
  /** The name of its folder in `conflicts/`: the sync's time, with no colons. */
  stamp: string;
  /** When it ran, in RFC 3339. */
  at: string;
  /** The workspace's library then, which the copies of the dagboards name its bricks by. */
  library: string;
  /** What it deleted and replaced, as its review named them. */
  deleted: SyncChange[];
  replaced: SyncChange[];
  /** Each path the undo brings back, a dagboard's snapshot too, with what the sync left there. */
  paths: KeptPath[];
}

/** A path a confirmed sync deleted or replaced in the working copy, and kept a copy of. */
export interface KeptPath {
  path: string;
  /**
   * What the sync left at the path in the working copy: the object it brought in, by its key and
   * hash, or a data file's SHA-256, in base64. None where it deleted the path.
   */
  left?: { key?: ObjectKey; hash: string };
  /** A widget's reference to its package on npm, which the copy of its files doesn't carry. */
  ref?: string;
}

/** The fields of a folder's choice that its syncs, and the user's switch for its history, change. */
type FolderUpdate = Partial<Pick<FolderChoice, 'account' | 'lastSync' | 'conflicts' | 'skipped' | 'missing' | 'upgrade' | 'history' | 'review' | 'undo'>>;

/** A file as the last sync left it, the same in the folder and in the working copy. */
export interface SyncedFile {
  /** Its path in the folder, such as `dagboards/Prices.dgb`, and a snapshot's in `.dagboard/snapshots/`, wherever it's kept. */
  path: string;
  /** The SHA-256 of the file the sync writes for what it holds, in base64. */
  hash: string;
  /** pyproject.toml's: the workspace's library, as both sides named it. */
  meta?: string;
  /** The hash sos gave the working copy's object. */
  object?: string;
  /** The folder's file, as the sync last saw it. */
  lastModified: number;
  size: number;
  /** In a repo's branch: the SHA-1 of the file's git blob, whose time is `lastModified` until the blob changes. */
  blob?: string;
}

/** Where a folder's driver keeps what it knows of the folder. */
export interface DeviceStore {
  /** The folder the workspace is kept in, or undefined when it's in the browser only. */
  folder(): Promise<FolderChoice | undefined>;
  /** Keeps the workspace in `choice`'s folder, or in the browser only, forgetting the last folder's synced files. */
  choose(choice: FolderChoice | undefined): Promise<void>;
  /** Records how the folder's last sync went. */
  update(fields: FolderUpdate): Promise<void>;
  /** The files as the last syncs left them. */
  files(): Promise<SyncedFile[]>;
  /** Keeps these files' states and forgets those at `forget`, all at once. */
  record(files: SyncedFile[], forget?: string[]): Promise<void>;
  close(): void;
}

const FOLDER = 'folder';
const SYNCED = 'synced';
// The folder's one record, in FOLDER
const CHOICE = 'workspace';

const DEVICE_MIGRATIONS: readonly Migration[] = [
  // 1: the folder, and the synced files
  (db) => {
    db.createObjectStore(FOLDER);
    db.createObjectStore(SYNCED, { keyPath: 'path' });
  },
];

export interface IndexedDBDeviceStoreOptions {
  /** Where the database lives. Default: the global indexedDB. */
  indexedDB?: IDBFactory;
  /** The database's name. Default: microquant-device. */
  name?: string;
}

/** The device's state in IndexedDB, which keeps a folder's handle as the browser lets it. */
export class IndexedDBDeviceStore implements DeviceStore {
  private readonly factory: IDBFactory;
  private readonly name: string;
  private db?: Promise<IDBDatabase>;

  constructor(options: IndexedDBDeviceStoreOptions = {}) {
    this.factory = options.indexedDB ?? globalThis.indexedDB;
    this.name = options.name ?? DEVICE_DATABASE;
  }

  folder(): Promise<FolderChoice | undefined> {
    return this.transaction([FOLDER], 'readonly', (tx) => settle(tx.objectStore(FOLDER).get(CHOICE) as IDBRequest<FolderChoice | undefined>));
  }

  choose(choice: FolderChoice | undefined): Promise<void> {
    return this.transaction([FOLDER, SYNCED], 'readwrite', async (tx) => {
      tx.objectStore(SYNCED).clear();
      if (choice === undefined) {
        tx.objectStore(FOLDER).delete(CHOICE);
      } else {
        tx.objectStore(FOLDER).put(choice, CHOICE);
      }
    });
  }

  update(fields: FolderUpdate): Promise<void> {
    return this.transaction([FOLDER], 'readwrite', async (tx) => {
      const folder = tx.objectStore(FOLDER);
      const choice = await settle(folder.get(CHOICE) as IDBRequest<FolderChoice | undefined>);
      if (choice !== undefined) {
        folder.put({ ...choice, ...fields }, CHOICE);
      }
    });
  }

  files(): Promise<SyncedFile[]> {
    return this.transaction([SYNCED], 'readonly', (tx) => settle(tx.objectStore(SYNCED).getAll() as IDBRequest<SyncedFile[]>));
  }

  record(files: SyncedFile[], forget: string[] = []): Promise<void> {
    return this.transaction([SYNCED], 'readwrite', async (tx) => {
      const synced = tx.objectStore(SYNCED);
      files.forEach((file) => synced.put(file));
      forget.forEach((path) => synced.delete(path));
    });
  }

  close(): void {
    this.db?.then((db) => db.close(), () => {});
    this.db = undefined;
  }

  // Runs `body` in one transaction, as IndexedDB's driver does, with its failures as storageFailure's
  private async transaction<T>(stores: string[], mode: IDBTransactionMode, body: (tx: IDBTransaction) => Promise<T>): Promise<T> {
    try {
      const tx = (await this.connection()).transaction(stores, mode);
      const done = committed(tx);
      let result: T;
      try {
        result = await body(tx);
      } catch (err) {
        done.catch(() => {});
        tx.abort();
        throw err;
      }
      await done;
      return result;
    } catch (err) {
      throw err instanceof RpcError ? err : storageFailure(err);
    }
  }

  private connection(): Promise<IDBDatabase> {
    if (this.db === undefined) {
      const opening = openDatabase(this.factory, this.name, DEVICE_MIGRATIONS).then((db) => {
        db.onversionchange = () => {
          db.close();
          if (this.db === opening) {
            this.db = undefined;
          }
        };
        return db;
      });
      opening.catch(() => {
        if (this.db === opening) {
          this.db = undefined;
        }
      });
      this.db = opening;
    }
    return this.db;
  }
}

/**
 * A device's store whose records and updates wait until `flush`, for a sync whose writes wait too,
 * as a repo's branch's do until its commit: they apply only once the writes are committed,
 * so a sync stopped before then leaves the device as the last commit left it, and the next sync
 * compares both sides with that. Reads see what waits.
 */
export class DeferredDeviceStore implements DeviceStore {
  private readonly device: DeviceStore;
  private readonly files_ = new Map<string, SyncedFile | null>();
  private fields: FolderUpdate = {};

  constructor(device: DeviceStore) {
    this.device = device;
  }

  async folder(): Promise<FolderChoice | undefined> {
    const choice = await this.device.folder();
    return choice && { ...choice, ...this.fields };
  }

  choose(choice: FolderChoice | undefined): Promise<void> {
    return this.device.choose(choice);
  }

  async update(fields: FolderUpdate): Promise<void> {
    this.fields = { ...this.fields, ...fields };
  }

  async files(): Promise<SyncedFile[]> {
    const files = new Map((await this.device.files()).map((file) => [file.path, file]));
    this.files_.forEach((file, path) => (file === null ? files.delete(path) : files.set(path, file)));
    return [...files.values()];
  }

  async record(files: SyncedFile[], forget: string[] = []): Promise<void> {
    files.forEach((file) => this.files_.set(file.path, file));
    forget.forEach((path) => this.files_.set(path, null));
  }

  /** Applies the records and updates that wait, at once. */
  async flush(): Promise<void> {
    const files = [...this.files_.values()].filter((file): file is SyncedFile => file !== null);
    const forget = [...this.files_].filter(([, file]) => file === null).map(([path]) => path);
    if (files.length + forget.length > 0) {
      await this.device.record(files, forget);
    }
    if (Object.keys(this.fields).length > 0) {
      await this.device.update(this.fields);
    }
    this.files_.clear();
    this.fields = {};
  }

  /**
   * Applies the undo that waits, with no review, and the states of the paths it names, which the
   * sync took from the folder as it was, and nothing else: for a confirmed sync that changed the
   * working copy, whose copies are kept already, but whose writes weren't committed. The undo
   * still brings back what it deleted or replaced, and the sync after it writes them to the folder.
   */
  async keepUndo(): Promise<void> {
    const { undo } = this.fields;
    if (undo === undefined) {
      return;
    }
    const paths = new Set(undo.paths.map(({ path }) => path));
    const kept = [...this.files_].filter(([path]) => paths.has(path));
    await this.device.record(
      kept.flatMap(([, file]) => (file === null ? [] : [file])),
      kept.filter(([, file]) => file === null).map(([path]) => path),
    );
    await this.device.update({ undo, review: undefined });
  }

  close(): void {}
}
