// A folder in a cloud drive as a source of bricks and dagboards (cloud kind): one in
// the app's folder in the drive, or one the user chose with the drive's own picker, read
// with the token the window gave for the drive. It syncs as a folder on the device does (synced.ts),
// both ways for a read-write source, and only into the app for a read-only one. Read-write needs
// the drive to let the user change the folder: Google Drive doesn't for a folder shared with them
// to view or comment on, nor Dropbox for a shared folder they may only view.
//
// A folder the drive says may be someone else's, as one shared with the user, is untrusted:
// the app reads it through the drive's reader (read-source.ts), as a bundle, at the
// version the user reviewed, a digest of that bundle, and never writes there, so it's read-only.
// Its bricks run in runtime hosts of its own. A review reads the folder again and answers
// what it changed, file by file, and the app reads the new version only once the user
// applies it. Each browser keeps the bundle it reads in the source's working copy's database, so
// the source opens without the drive, and one that has none reads the folder, as long as it's
// still what the user reviewed.
//
// The record keeps the folder's id in the drive, so another browser of the user's opens the same
// folder, once they sign in to the drive there:
//
//   {"copy", "drive": {"drive", "id", "name"}}                                     the user's own
//   {"copy", "drive": {"drive", "id", "name"}, "untrusted": true, "version": "sha256:<hex>"}   someone else's

import type { JsonObject } from '@bufbuild/protobuf';
import type { BundleOrigin, SourceRead } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import type { AddSourceRequest } from '@microquant/contracts/sources';
import { DRIVE_NAMES, DRIVE_PROVIDERS, type DriveFolderRef } from '@microquant/contracts/storage';
import { unzip } from '../bundles/files.ts';
import { SourceReader } from '../bundles/read-source.ts';
import { PYPROJECT, readPyproject } from '../bundles/repo.ts';
import type { Drives } from '../store/drive/drives.ts';
import { checkFormat } from '../store/folder/sync.ts';
import { IndexedDBDriver } from '../store/indexeddb.ts';
import type { ObjectStore } from '../store/object-store.ts';
import { appLibraries, changes, KeptReads, openBundle, outOfSync, requiresOf, type BundledSourceOptions } from './bundled.ts';
import type { LocatedSource, SourceConnection, SourceDriver, SourceRecord, SourceReview } from './driver.ts';
import { declaredFields, declarationsOf } from './declarations.ts';
import { readRecords } from './records.ts';
import { lockedEnvironment, notAWorkspace, readWorkspaceFolder } from './workspace-files.ts';
import { forgetSyncedSource, keepSyncedChoice, openSyncedSource, SOURCE_DATABASE, type SyncedSourceOptions } from './synced.ts';

/** How long the app takes the drive's word on whether the user may change a source's folder. */
export const EDIT_RIGHT_FOR = 30_000;

/** The data file of an untrusted source's working copy's database that keeps the bundle the app reads. */
const REVIEWED_BUNDLE = 'reviewed.zip';

/** An untrusted source's version: the SHA-256 of the bundle the user reviewed, in hex. */
const VERSION = /^sha256:[0-9a-f]{64}$/;

export interface CloudSourcesOptions extends SyncedSourceOptions {
  /** The drives, with the tokens the window gave. */
  drives: Drives;
  /** How the folders someone else made open, each with hosts of its own. */
  bundled: BundledSourceOptions;
  /** The clock the drive's word on the edit right is kept by. Default: Date.now. */
  clock?: () => number;
  /** The folder in a drive the workspace is kept in too, if any, which can't be a source as well, since two syncs would write it. Default: none. */
  workspaceDrive?: () => Promise<FolderInDrive | undefined>;
}

/** The driver of cloud sources: folders in the drives the app offers. */
export function cloudSources(options: CloudSourcesOptions): SourceDriver {
  return new CloudSources(options);
}

class CloudSources implements SourceDriver {
  readonly kind = 'cloud' as const;
  private readonly options: SyncedSourceOptions & { drives: Drives };
  private readonly drives: Drives;
  private readonly bundled: BundledSourceOptions;
  private readonly reader: SourceReader;
  private readonly clock: () => number;
  private readonly workspaceDrive: () => Promise<FolderInDrive | undefined>;
  // The drive's last word on each folder, by drive and id
  private readonly rights = new Map<string, { at: number; editable: Promise<boolean> }>();
  // Untrusted sources' reads, by `<copy>@<version>`: an add's, and a review's, which the user may apply
  private readonly reads = new KeptReads();

  constructor({ clock = () => Date.now(), bundled, workspaceDrive = async () => undefined, ...options }: CloudSourcesOptions) {
    this.options = options;
    this.drives = options.drives;
    this.bundled = bundled;
    this.reader = new SourceReader({ drives: options.drives });
    this.clock = clock;
    this.workspaceDrive = workspaceDrive;
    // A new token may come with other rights, as another account's
    this.drives.onChange(() => this.rights.clear());
  }

  /** Whether a source's folder may be someone else's, as its record says. */
  readonly untrusted = (record: SourceRecord): boolean => record.details?.untrusted === true;

  /**
   * The folder in the drive that the request names: INVALID_ARGUMENT for none, UNAUTHENTICATED
   * until the user signs in to the drive, NOT_FOUND for a folder the app can't see, and
   * FAILED_PRECONDITION for an item that isn't a folder, and, with NOT_A_WORKSPACE, a folder that
   * isn't a dagboard workspace, or keeps one without a pyproject.toml, which names the library its
   * bricks are, or format 4's settings.json, which names it there, as well as readPyproject's and
   * checkFormat's refusals. A dry run keeps neither the folder's device store nor what it read of
   * someone else's.
   */
  async locate({ drive: ref }: AddSourceRequest, workspace?: ObjectStore, { dryRun = false }: { dryRun?: boolean } = {}): Promise<LocatedSource> {
    if (ref === undefined || !DRIVE_PROVIDERS.includes(ref.drive) || typeof ref.id !== 'string') {
      throw new RpcError(Code.INVALID_ARGUMENT, 'A cloud source is a folder in a drive: name the drive and the folder');
    }
    const name = DRIVE_NAMES[ref.drive];
    if (!this.drives.signedIn(ref.drive)) {
      throw new RpcError(Code.UNAUTHENTICATED, `Sign in to ${name} to add a folder there`);
    }
    const item = await this.drives.api(ref.drive).item(ref.id);
    if (item.kind !== 'folder') {
      throw new RpcError(Code.FAILED_PRECONDITION, `${item.name} in ${name} isn't a folder: a source is a folder that holds a workspace as the app writes it`);
    }
    const drive: DriveFolderRef = { drive: ref.drive, id: item.id, name: item.name };
    // Two syncs of one folder would each write it, with working copies of their own
    if (sameDriveFolder(drive, await this.workspaceDrive())) {
      throw new RpcError(Code.INVALID_ARGUMENT, `The workspace is kept in ${item.name} in ${name} already, so it can't be a source too`);
    }
    const other = workspace === undefined ? undefined : driveSourceOf(drive, await readRecords(workspace));
    if (other !== undefined) {
      throw new RpcError(Code.INVALID_ARGUMENT, `${item.name} in ${name} is the source ${other.title} already, so it can't be another source too`);
    }
    const folder = this.drives.open(drive);
    const where = `${item.name} in ${name}`;
    const found = await readWorkspaceFolder(folder);
    if (!found.workspace) {
      throw notAWorkspace('folder', where, { empty: found.empty });
    }
    if (found.pyproject === undefined && found.layout === undefined) {
      throw notAWorkspace('folder', where, {
        why: `${where} has no ${PYPROJECT}, which names the library its Logic Bricks are in [tool.bricks], nor a workspace's settings.json, which names it in format 4`,
      });
    }
    const { name: library, packages, requiresEnvironment } = found.layout?.library ?? readPyproject(found.pyproject!);
    await checkFormat(folder);
    const locked = lockedEnvironment(found.lock);
    const located = {
      ...(found.layout !== undefined && { format: found.layout.format }), library, packages, ...declaredFields(declarationsOf(found), requiresEnvironment),
      ...(locked !== undefined && { locked }),
      ...(found.rLibraries.length > 0 && { rLibraries: found.rLibraries }), title: item.name, location: where,
    };
    if (item.shared === true) {
      // Someone else's: read as it is now, which the user reviews as they add it
      const read = await this.reader.read({ kind: 'drive', drive: drive.drive, id: drive.id });
      const copy = crypto.randomUUID();
      const version = await versionOf(read.bundle);
      if (!dryRun) {
        this.reads.keep(`${copy}@${version}`, read);
      }
      return {
        ...located, writable: false,
        readOnly: item.readOnly === true
          ? `You may only view ${item.name} in ${name}`
          : `${item.name} in ${name} may be someone else's, so the app reads it as you reviewed it, and never writes there`,
        details: { copy, drive: { ...drive }, untrusted: true, version },
      };
    }
    this.rights.set(key(drive), { at: this.clock(), editable: Promise.resolve(item.readOnly !== true) });
    return {
      ...located, writable: item.readOnly !== true,
      ...(item.readOnly === true && { readOnly: `You may only view ${item.name} in ${name}` }),
      ...(!dryRun && { details: { ...(await keepSyncedChoice({ drive }, this.options)), drive: { ...drive } } }),
    };
  }

  /**
   * Opens the source's folder in the drive, as synced.ts does, and keeps it again in a browser that
   * has none, from its record. An untrusted one opens at the version the user reviewed.
   */
  open(record: SourceRecord): Promise<SourceConnection> {
    if (this.untrusted(record)) {
      return this.openReviewed(record);
    }
    const drive = refOf(record.details);
    return openSyncedSource(record, { ...this.options, choice: { drive }, writable: () => this.editable(drive) });
  }

  /** The details that open an untrusted source at another version. INVALID_ARGUMENT for one that isn't a digest. Undefined for the user's own folders, which sync. */
  pin(record: SourceRecord, version: string): JsonObject | undefined {
    if (!this.untrusted(record)) {
      return undefined;
    }
    if (!VERSION.test(version)) {
      throw new RpcError(Code.INVALID_ARGUMENT, `${JSON.stringify(version)} isn't a version of ${record.title}, which a review of it answers`);
    }
    return { ...reviewedOf(record), drive: { ...refOf(record.details) }, untrusted: true, version };
  }

  /** Deletes a removed source's working copy and device store, an untrusted one's kept bundle included. */
  forget(record: SourceRecord): Promise<void> {
    return forgetSyncedSource(record, this.options);
  }

  // Opens an untrusted source at its version: the bundle the add or a review read, or the one this
  // browser keeps, or else the folder, if it's still at that version. A browser that has none of
  // it opens it empty, with why, until the user reviews what the folder holds now.
  private async openReviewed(record: SourceRecord): Promise<SourceConnection> {
    const drive = refOf(record.details);
    const { copy, version } = reviewedOf(record);
    const kept = new IndexedDBDriver({ indexedDB: this.options.indexedDB, name: `${SOURCE_DATABASE}-${copy}` });
    let bundle: Uint8Array | undefined;
    try {
      const read = this.reads.take(`${copy}@${version}`);
      if (read !== undefined) {
        bundle = read.bundle;
        await kept.commit({ data: [{ path: REVIEWED_BUNDLE, bytes: bundle }] });
      } else {
        const had = await kept.dataFile(REVIEWED_BUNDLE);
        if (had !== undefined && (await versionOf(had)) === version) {
          bundle = had;
        } else {
          const now = await this.reader.read({ kind: 'drive', drive: drive.drive, id: drive.id });
          const at = await versionOf(now.bundle);
          if (at === version) {
            bundle = now.bundle;
            await kept.commit({ data: [{ path: REVIEWED_BUNDLE, bytes: bundle }] });
          } else {
            this.reads.keep(`${copy}@${at}`, now);
          }
        }
      }
    } finally {
      kept.close();
    }
    const lastRead = new Date(this.clock()).toISOString();
    const { store, hosts, samples, close } = await openBundle(bundle, this.bundled);
    const requires = bundle === undefined ? undefined : requiresOf(unzip(bundle));
    const origin: BundleOrigin = { kind: 'drive', ...drive };
    const error = bundle === undefined
      ? `${drive.name} in ${DRIVE_NAMES[drive.drive]} isn't as you reviewed it anymore: check it for updates to read it here`
      : undefined;
    return {
      store, origin, hosts, samples, ...(requires !== undefined && { requires }),
      status: async () => ({ writable: false, version, ...(bundle !== undefined ? { lastRead } : { error }) }),
      review: () => this.review(copy, drive, version, bundle),
      close,
    };
  }

  // What the folder holds now beside the bundle the app reads, file by file, with the dagboards it'd put out of sync
  private async review(copy: string, drive: DriveFolderRef, from: string, bundle: Uint8Array | undefined): Promise<SourceReview> {
    const read: SourceRead = await this.reader.read({ kind: 'drive', drive: drive.drive, id: drive.id });
    const to = await versionOf(read.bundle);
    if (to === from && bundle !== undefined) {
      return { from, to, commits: [], files: [], skipped: read.skipped };
    }
    this.reads.keep(`${copy}@${to}`, read);
    const [before, after] = [bundle === undefined ? new Map<string, Uint8Array>() : unzip(bundle), unzip(read.bundle)];
    return {
      from, to, commits: [], files: changes(before, after), skipped: read.skipped, outOfSync: await outOfSync(before, after, appLibraries(this.bundled)),
    };
  }

  // Whether the drive lets the user change the folder, as it said in the last EDIT_RIGHT_FOR
  private editable(drive: DriveFolderRef): Promise<boolean> {
    const kept = this.rights.get(key(drive));
    if (kept !== undefined && this.clock() - kept.at < EDIT_RIGHT_FOR) {
      return kept.editable;
    }
    const editable = this.drives.api(drive.drive).item(drive.id).then((item) => item.readOnly !== true);
    this.rights.set(key(drive), { at: this.clock(), editable });
    editable.catch(() => this.rights.delete(key(drive)));
    return editable;
  }
}

const key = ({ drive, id }: DriveFolderRef): string => `${drive}/${id}`;

// A bundle's version: the SHA-256 of its bytes, which the same files always give (files.ts's zip)
async function versionOf(bundle: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bundle as Uint8Array<ArrayBuffer>));
  return `sha256:${[...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

// The drive's folder a cloud source's record keeps
/** The cloud source of `records` whose folder is `drive`'s, or undefined for none: a folder that two syncs would write. */
export function driveSourceOf(drive: FolderInDrive, records: readonly SourceRecord[]): SourceRecord | undefined {
  return records.find((record) => {
    if (record.kind !== 'cloud') {
      return false;
    }
    try {
      return sameDriveFolder(drive, refOf(record.details));
    } catch {
      return false;
    }
  });
}

/** A folder in a drive, the account's included, by the drive and its id there. */
type FolderInDrive = { drive: string; id: string };

// Whether two folders in drives are one
const sameDriveFolder = (a: FolderInDrive, b: FolderInDrive | undefined): boolean =>
  b !== undefined && a.drive === b.drive && a.id === b.id;

function refOf(details: JsonObject | undefined): DriveFolderRef {
  const drive = details?.drive;
  if (
    typeof drive !== 'object' || drive === null || Array.isArray(drive) || !DRIVE_PROVIDERS.includes(drive.drive as DriveFolderRef['drive'])
    || typeof drive.id !== 'string' || typeof drive.name !== 'string'
  ) {
    throw new RpcError(Code.FAILED_PRECONDITION, "This cloud source doesn't say which folder it is: remove it, and add it again");
  }
  return { drive: drive.drive as DriveFolderRef['drive'], id: drive.id, name: drive.name };
}

// An untrusted source's working copy and version, from its record
function reviewedOf(record: SourceRecord): { copy: string; version: string } {
  const { copy, version } = record.details ?? {};
  if (typeof copy !== 'string' || copy === '' || typeof version !== 'string' || !VERSION.test(version)) {
    throw new RpcError(Code.FAILED_PRECONDITION, `The app's record of ${record.title} doesn't say which version you reviewed: remove it, and add it again`);
  }
  return { copy, version };
}
