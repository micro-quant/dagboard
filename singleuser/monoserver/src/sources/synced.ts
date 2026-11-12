// The sources the user adds whose files are in a folder: one on the device, or one in a
// cloud drive (cloud.ts). Each syncs as the workspace's folder does, on a driver of
// its own, with its own working copy, device store and Web Lock, named by a random id that the
// source's record keeps in its details, `copy`, so a rename leaves them as they are. The device
// store keeps the folder chosen, as only it can keep a folder's handle. A read-write source syncs
// both ways, so the app's writes reach the folder at the next sync, a second after them, and the
// folder's changes come in every 30 seconds. A read-only source's sync only brings the folder's
// changes in, and writes nothing there (FolderDriver's readOnly). Its status finds the access the
// folder allows again on each read, which its sync follows from then on, and Sources keeps
// in its record: a folder whose permission lapsed after a reload says nothing of it, so it stays
// read-write, until the window asks for the access again. A folder in workspace format 4 is
// read-only, since the app reads the format and doesn't write it yet.

import { Code, RpcError } from '@microquant/contracts/rpc';
import type { SourceAccess } from '@microquant/contracts/sources';
import { DRIVE_NAMES, type ShareCheck, type StorageDrive } from '@microquant/contracts/storage';
import { dgbPath } from '../bundles/repo.ts';
import { messageOf } from '../errors.ts';
import { keepsFormat4 } from '../store/folder/format.ts';
import { access, findFile, readOnlyFolder, type FolderHandle } from '../store/folder/handles.ts';
import { checkShare } from '../store/folder/share.ts';
import { FolderDriver, IndexedDBDeviceStore, webLock, type DeviceStore, type FolderChoice, type FolderDriverOptions } from '../store/folder/index.ts';
import { IndexedDBDriver } from '../store/indexeddb.ts';
import { ObjectStore } from '../store/object-store.ts';
import type { ConnectionStatus, SourceConnection, SourceRecord } from './driver.ts';

/** What a synced source's databases' names start with: `microquant-source-<copy>` is its working copy, and `…-device` its device store. */
export const SOURCE_DATABASE = 'microquant-source';

/** How a synced source's driver is made: as the workspace's folder's driver, but for its own working copy, device store and lock. */
export interface SyncedSourceOptions extends Omit<FolderDriverOptions, 'workingCopy' | 'device' | 'exclusive' | 'name' | 'migrations' | 'readOnly'> {
  /** The device store of a source's folder, by its database's name. Default: IndexedDB's, in `indexedDB`. */
  devices?: (name: string) => DeviceStore;
}

export interface OpenSyncedSourceOptions extends SyncedSourceOptions {
  /**
   * The folder to keep where this browser's device store has none for the source, as for a drive's
   * folder that another browser added. Default: none, so the source can't be opened here until the
   * user chooses its folder again.
   */
  choice?: Pick<FolderChoice, 'handle' | 'drive'>;
  /** Whether the app may write there now, as well as the folder's access says, such as whether the drive lets the user change the folder. Default: yes. */
  writable?: () => Promise<boolean>;
}

/**
 * Keeps `choice` as a new source's folder, in a device store of its own, and answers with the
 * details its record keeps, which openSyncedSource opens it by: `copy`, the id of its working copy
 * and device store.
 */
export async function keepSyncedChoice(choice: Pick<FolderChoice, 'handle' | 'drive'>, options: SyncedSourceOptions = {}): Promise<{ copy: string }> {
  const { now = () => new Date() } = options;
  const copy = crypto.randomUUID();
  const device = deviceStore(copy, options);
  try {
    await device.choose({ ...choice, chosen: now().toISOString(), conflicts: 0, skipped: 0 });
  } finally {
    device.close();
  }
  return { copy };
}

/** The folder kept for a synced source in this browser, and how its last sync went, or undefined when none is. */
export async function syncedChoice(record: SourceRecord, options: SyncedSourceOptions = {}): Promise<FolderChoice | undefined> {
  const device = deviceStore(copyOf(record), options);
  try {
    return await device.folder();
  } finally {
    device.close();
  }
}

/**
 * Opens a synced source as a workspace's store, on its own folder's driver, and syncs it first
 * when it never synced in this browser. Rejects with FAILED_PRECONDITION when this browser keeps
 * no folder for it and `choice` gives none, and when the app can't read the folder for its first
 * sync, with what the user can do.
 */
export async function openSyncedSource(record: SourceRecord, { choice, writable = async () => true, ...options }: OpenSyncedSourceOptions): Promise<SourceConnection> {
  const copy = copyOf(record);
  const device = deviceStore(copy, options);
  let kept: FolderChoice | undefined;
  try {
    kept = await device.folder();
    if (kept === undefined) {
      if (choice === undefined) {
        throw new RpcError(Code.FAILED_PRECONDITION, `${record.title} has no folder in this browser: choose its folder again`);
      }
      kept = { ...choice, chosen: (options.now ?? (() => new Date()))().toISOString(), conflicts: 0, skipped: 0 };
      await device.choose(kept);
    }
  } catch (err) {
    device.close();
    throw err;
  }
  // The access the folder allows, as the source's record said, and then as its status last found it
  let found = record.access;
  // A scheduled sync's failure, until a sync after it succeeds
  let failed: { at: number; message: string } | undefined;
  const onError = options.onError ?? ((err: unknown) => console.error(`${record.title} didn't sync: ${messageOf(err)}`));
  const driver = new FolderDriver({
    ...options,
    workingCopy: new IndexedDBDriver({ indexedDB: options.indexedDB, name: `${SOURCE_DATABASE}-${copy}` }),
    device,
    exclusive: webLock(`${SOURCE_DATABASE}-${copy}/sync`),
    readOnly: () => found === 'read-only',
    review: false,
    onError: (err) => {
      failed = { at: Date.now(), message: messageOf(err) };
      onError(err);
    },
  });
  if (kept.lastSync === undefined) {
    try {
      if ((await driver.sync()) === undefined) {
        throw await accessRefusal(kept, record.title, found);
      }
    } catch (err) {
      driver.close();
      throw err;
    }
  }
  const folder = kept;
  const store = new ObjectStore({ driver });
  return {
    store,
    status: async (): Promise<ConnectionStatus> => {
      const status = await driver.status();
      if (status.location !== 'folder') {
        return { writable: false, error: `${record.title} has no folder in this browser: choose its folder again` };
      }
      const lastRead = status.lastSync;
      // A read-write folder on the device whose permission lapsed, as after a reload, isn't a
      // problem: it reads from its working copy, and the window asks for the access again
      const lapsed = status.access === 'prompt' && found === 'read-write' && folder.drive === undefined;
      const problem = status.missing
        ? `The folder ${status.folder} isn't there anymore: it was moved or deleted`
        : status.access !== 'granted'
          ? lapsed ? undefined : accessProblem(folder, record.title)
          : failed !== undefined && failed.at > (lastRead === undefined ? 0 : Date.parse(lastRead)) ? failed.message : undefined;
      const access = status.missing ? undefined : await accessOf(folder, options, writable);
      found = access ?? found;
      // A drive's folder the app may not read is one the user signs in to the drive again for
      const signIn = problem !== undefined && !status.missing && status.access !== 'granted' ? folder.drive?.drive : undefined;
      // A folder on the device the browser asks again for, which a click in the window allows, after
      // each reload, for a read-only source as for a read-write one
      const asksAccess = !status.missing && status.access === 'prompt' && folder.drive === undefined;
      return {
        writable: problem === undefined && access === 'read-write',
        ...(access !== undefined && { access }), ...(lastRead !== undefined && { lastRead }), ...(problem !== undefined && { error: problem }),
        ...(signIn !== undefined && { signIn }), ...(asksAccess && { asksAccess: true }),
      };
    },
    // As the workspace's folder answers Share (StorageService.share): read once it syncs, a git
    // clone's commit and remote included, or a drive's folder by its id
    share: async (dagboard): Promise<ShareCheck> => {
      const status = await driver.status();
      if (status.location !== 'folder') {
        throw new RpcError(Code.FAILED_PRECONDITION, `${record.title} has no folder in this browser: choose its folder again`);
      }
      if (folder.drive !== undefined) {
        const saved = status.access === 'granted'
          ? await driver.read(async (read) => (await findFile(read, dgbPath(dagboard))) !== undefined)
          : undefined;
        const access = saved === undefined && status.access === 'granted' ? 'prompt' : status.access;
        return { where: 'drive', drive: folder.drive.drive, id: folder.drive.id, folder: folder.drive.name, access, ...(saved !== undefined && { saved }) };
      }
      const checked = status.access === 'granted' ? await driver.read((read) => checkShare(read, dagboard)) : undefined;
      return checked ?? { where: 'folder', folder: status.folder, access: status.access === 'granted' ? 'prompt' : status.access };
    },
    close: () => store.close(),
  };
}

/**
 * Deletes a removed synced source's working copy and device store, so its files don't stay in the
 * browser. A tab that still has them open closes them as the delete asks, and the delete ends then,
 * which this doesn't wait for. A record that names no working copy has none to delete.
 */
export async function forgetSyncedSource(record: SourceRecord, { indexedDB = globalThis.indexedDB }: SyncedSourceOptions = {}): Promise<void> {
  const copy = record.details?.copy;
  if (indexedDB === undefined || typeof copy !== 'string' || copy === '') {
    return;
  }
  await Promise.all([`${SOURCE_DATABASE}-${copy}`, `${SOURCE_DATABASE}-${copy}-device`].map((name) => deleteDatabase(indexedDB, name)));
}

// Asks for a database's delete, and answers once it's done, failed, or waits on another tab's connection
const deleteDatabase = (indexedDB: IDBFactory, name: string): Promise<void> =>
  new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = request.onerror = request.onblocked = () => resolve();
  });

// The id of a synced source's working copy and device store, from its record
function copyOf(record: SourceRecord): string {
  const copy = record.details?.copy;
  if (typeof copy !== 'string' || copy === '') {
    throw new RpcError(Code.FAILED_PRECONDITION, `${record.title} has no working copy in the app: remove it, and add it again`);
  }
  return copy;
}

const deviceStore = (copy: string, { indexedDB, devices }: SyncedSourceOptions): DeviceStore => {
  const name = `${SOURCE_DATABASE}-${copy}-device`;
  return devices?.(name) ?? new IndexedDBDeviceStore({ indexedDB, name });
};

/**
 * The access the folder allows now, as the browser and the drive say, which a read-only
 * source's driver doesn't ask for: read-write once the app may write the folder itself and
 * `writable` says so too, read-only where the browser denies writing or the drive doesn't let the
 * user change it, or the folder is in workspace format 4, and undefined where neither can tell
 * now, as when the browser asks again after a reload, or the user isn't signed in to the drive.
 */
async function accessOf(
  choice: Pick<FolderChoice, 'handle' | 'drive'>, { drives }: SyncedSourceOptions, writable: () => Promise<boolean>,
): Promise<SourceAccess | undefined> {
  const folder: FolderHandle | undefined = choice.drive !== undefined ? drives?.open(choice.drive) : choice.handle;
  const allowed = folder === undefined ? 'prompt' : await access(folder).catch(() => 'prompt' as const);
  if (allowed !== 'granted') {
    return allowed === 'denied' ? 'read-only' : undefined;
  }
  const may = await writable().catch(() => undefined);
  // Read once the rest would let the app write there, as its own files say nothing else
  if (may === true && (await keepsFormat4(folder!).catch(() => false))) {
    return 'read-only';
  }
  return may === undefined ? undefined : may ? 'read-write' : 'read-only';
}

/**
 * The refusal of a folder on the device that the browser asks again for before the app may read
 * it, which a click in the window allows, with the folder's handle.
 */
export class AccessNeeded extends RpcError {
  readonly handle: FolderHandle;

  constructor(handle: FolderHandle, message: string) {
    super(Code.FAILED_PRECONDITION, message);
    this.handle = handle;
  }
}

/** The refusal of a cloud drive's folder that the app reads only once the user signs in to the drive again, which names the drive. */
export class SignInNeeded extends RpcError {
  readonly drive: StorageDrive;

  constructor(drive: StorageDrive, message: string) {
    super(Code.FAILED_PRECONDITION, message);
    this.drive = drive;
  }
}

// Why the app can't read the folder before the user acts, as a refusal: a folder on the device
// whose access the browser asks for again, for reading alone where the source is read-only, is
// one the window can allow
async function accessRefusal(folder: Pick<FolderChoice, 'handle' | 'drive'>, title: string, found: SourceAccess): Promise<RpcError> {
  const { drive, handle } = folder;
  if (drive !== undefined) {
    return new SignInNeeded(drive.drive, accessProblem(folder, title));
  }
  const asked = handle === undefined ? undefined : await access(found === 'read-only' ? readOnlyFolder(handle) : handle).catch(() => undefined);
  return asked === 'prompt'
    ? new AccessNeeded(handle!, accessProblem(folder, title))
    : new RpcError(Code.FAILED_PRECONDITION, accessProblem(folder, title));
}

// What the user does for the app to read the folder again
const accessProblem = ({ drive, handle }: Pick<FolderChoice, 'handle' | 'drive'>, title: string): string =>
  drive !== undefined
    ? `Sign in to ${DRIVE_NAMES[drive.drive]} for the app to read ${title}`
    : `Allow the app to use the folder ${handle?.name ?? title} again`;
