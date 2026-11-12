// Folder sources: a folder on the device, or one the device mounts from a network, that
// keeps a dagboard workspace in the repo layout (workspace-files.ts). The app syncs it
// both ways with a working copy of its own, as it syncs the folder the workspace is kept in,
// through synced.ts, and only reads it when the source is read-only. The app may write there only
// while the browser lets it, which the window's picker asks for: after a reload, the browser asks
// again, so the source reads as not writable, with its handle, until the window asks with it.
//
// A folder that's a local git clone has its branch and the files its HEAD's commit doesn't hold as
// the folder has them in its status, read from `.git` (store/folder/git.ts), as Share reads them:
// the user commits with their own git, and the app never writes `.git`. The files compared are
// the source's own: its library's package, its dagboards, its data files and its pyproject.toml,
// or in workspace format 4, its settings.json, pyenv.json and renv.json. A folder in format 4 is
// added read-only, since the app reads the format and doesn't write it yet.

import type { JsonObject } from '@bufbuild/protobuf';
import { Code, RpcError } from '@microquant/contracts/rpc';
import type { AddSourceRequest } from '@microquant/contracts/sources';
import { isLibraryName, MARKER_FILES, readPyproject } from '../bundles/repo.ts';
import type { FolderChoice } from '../store/folder/device.ts';
import { pythonFolderOf } from '../store/folder/format.ts';
import { isBlob, openRepo, type GitRepo } from '../store/folder/git.ts';
import { access, bytesOf, findFile, ignored, listFiles, names, present, type FileHandle, type FolderHandle } from '../store/folder/handles.ts';
import { checkFormat } from '../store/folder/sync.ts';
import type { ObjectStore } from '../store/object-store.ts';
import { declaredFields, declarationsOf } from './declarations.ts';
import { readRecords } from './records.ts';
import { lockedEnvironment, notAWorkspace, readWorkspaceFolder } from './workspace-files.ts';
import type { ConnectionStatus, LocatedSource, SourceConnection, SourceDriver, SourceRecord } from './driver.ts';

/** What the folder driver asks of synced.ts, with the options a synced source opens with. */
export interface SyncedFolders {
  /** Keeps the folder for a new source, in a device store of its own, and answers the record's details that name it. */
  keep(handle: FolderHandle): Promise<JsonObject>;
  /** Opens a source over its own working copy, which syncs with its folder. */
  open(record: SourceRecord): Promise<SourceConnection>;
  /** The folder the source's device store keeps, or undefined when this browser keeps none. */
  choice(record: SourceRecord): Promise<FolderChoice | undefined>;
  /** Deletes a removed source's working copy and device store. Default: keeps them. */
  forget?(record: SourceRecord): Promise<void>;
}

export interface FolderSourcesOptions {
  synced: SyncedFolders;
  /** The names of the app's libraries, which a new folder's library can't take. */
  libraries: () => string[];
  /** The folder the workspace is kept in too, if any, which can't be a source as well, since two syncs would write it. */
  workspaceFolder?: () => Promise<FolderHandle | undefined>;
}

/** Format 1's manifest, in a folder an earlier release kept the workspace in. */
const MANIFEST = 'manifest.json';
/** A new folder's library when nothing of its name can name one. */
const DEFAULT_LIBRARY = 'bricks';
/** The source's own files, apart from its library's package, which the clone's status compares with HEAD's. */
const OWN_FOLDERS = ['dagboards', 'data'];

/** The `folder` kind's driver. */
export function folderSources(options: FolderSourcesOptions): SourceDriver {
  return new FolderSources(options);
}

class FolderSources implements SourceDriver {
  readonly kind = 'folder';
  private readonly synced: SyncedFolders;
  private readonly libraries: () => string[];
  private readonly workspaceFolder: () => Promise<FolderHandle | undefined>;

  constructor({ synced, libraries, workspaceFolder = async () => undefined }: FolderSourcesOptions) {
    this.synced = synced;
    this.libraries = libraries;
    this.workspaceFolder = workspaceFolder;
  }

  async locate(request: AddSourceRequest, workspace?: ObjectStore, { dryRun = false }: { dryRun?: boolean } = {}): Promise<LocatedSource> {
    const folder = request.folder as FolderHandle | undefined;
    if (folder?.kind !== 'directory') {
      throw new RpcError(Code.INVALID_ARGUMENT, 'A folder source needs the folder the user chose');
    }
    await present(folder);
    if (await sameFolder(folder, await this.workspaceFolder())) {
      throw new RpcError(Code.INVALID_ARGUMENT, `The workspace is kept in ${folder.name} already, so it can't be a source too`);
    }
    // Two sources of one folder would each sync it, with working copies of their own
    const other = workspace === undefined ? undefined : await folderSourceOf(folder, await readRecords(workspace), (record) => this.synced.choice(record));
    if (other !== undefined) {
      throw new RpcError(Code.INVALID_ARGUMENT, `${folder.name} is the source ${other.title} already, so it can't be another source too`);
    }
    await checkFormat(folder);
    const found = await names(folder);
    if (found.includes(MANIFEST)) {
      throw new RpcError(
        Code.INVALID_ARGUMENT,
        `${folder.name} keeps a workspace in an earlier release's layout: keep the workspace in it from Settings' Your data, which upgrades it, to add it`,
      );
    }
    // A source is a workspace already: an empty folder may keep the workspace, from Settings' Storage, but isn't a source
    const read = await readWorkspaceFolder(folder);
    if (!read.workspace) {
      throw notAWorkspace('folder', folder.name, { empty: read.empty });
    }
    const pyproject = read.layout?.library ?? (read.pyproject === undefined ? undefined : readPyproject(read.pyproject));
    const library = pyproject?.name ?? this.newLibrary(folder.name);
    const writable = (await access(folder)) === 'granted';
    // checkFormat refused a newer lock
    const locked = lockedEnvironment(read.lock);
    return {
      ...(read.layout !== undefined && { format: read.layout.format }), library, packages: pyproject?.packages ?? [],
      ...declaredFields(declarationsOf(read), pyproject?.requiresEnvironment),
      ...(locked !== undefined && { locked }), ...(read.rLibraries.length > 0 && { rLibraries: read.rLibraries }), title: folder.name, location: folder.name, writable,
      ...(!dryRun && { details: await this.synced.keep(folder) }),
    };
  }

  async forget(record: SourceRecord): Promise<void> {
    await this.synced.forget?.(record);
  }

  async open(record: SourceRecord): Promise<SourceConnection> {
    const connection = await this.synced.open(record);
    // The clone's uncommitted files, as of the last sync and commit read
    let clone: { key: string; uncommitted: string[] } | undefined;
    return {
      store: connection.store,
      status: async () => {
        const status = await connection.status();
        const folder = (await this.synced.choice(record).catch(() => undefined))?.handle;
        if (folder === undefined) {
          return status;
        }
        const read: ConnectionStatus = { ...status, handle: folder };
        try {
          const repo = await openRepo(folder);
          if (repo === undefined) {
            return read;
          }
          const { branch, head } = await repo.state();
          const key = `${status.lastRead ?? ''} ${head ?? ''}`;
          if (clone?.key !== key) {
            clone = { key, uncommitted: await uncommitted(folder, head === undefined ? undefined : { repo, head }, record.library) };
          }
          return { ...read, ...(branch !== undefined && { branch }), uncommitted: clone.uncommitted };
        } catch {
          // A clone git can't be read is a folder still
          return read;
        }
      },
      ...(connection.share !== undefined && { share: connection.share }),
      close: () => connection.close(),
    };
  }

  // A library's name for a workspace's folder without a pyproject.toml, from the folder's name
  private newLibrary(name: string): string {
    const library = name.normalize('NFKD').replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();
    const named = /^[0-9]/.test(library) ? `_${library}` : library;
    return named !== '' && isLibraryName(named, this.libraries()) ? named : DEFAULT_LIBRARY;
  }
}

/**
 * The folder source of `records` whose folder in this browser is `folder`, where the browser can
 * tell, or undefined for none: a folder that two syncs would write.
 */
export async function folderSourceOf(
  folder: FolderHandle, records: readonly SourceRecord[], choice: (record: SourceRecord) => Promise<FolderChoice | undefined>,
): Promise<SourceRecord | undefined> {
  for (const record of records) {
    if (record.kind === 'folder' && (await sameFolder(folder, (await choice(record).catch(() => undefined))?.handle))) {
      return record;
    }
  }
  return undefined;
}

// Whether two handles are the same folder, where the browser can tell
async function sameFolder(folder: FolderHandle, other: FolderHandle | undefined): Promise<boolean> {
  const same = (folder as { isSameEntry?: (other: FolderHandle) => Promise<boolean> }).isSameEntry;
  return other !== undefined && same !== undefined && (await same.call(folder, other).catch(() => false));
}

/**
 * The source's files that HEAD's commit doesn't hold as the folder has them, or that it holds and
 * the folder doesn't, by path, sorted: all of them before the first commit.
 */
async function uncommitted(folder: FolderHandle, head: { repo: GitRepo; head: string } | undefined, library: string): Promise<string[]> {
  const files = new Map<string, FileHandle>();
  const blobs = new Map<string, string>();
  for (const path of [await pythonFolderOf(folder, library), ...OWN_FOLDERS]) {
    for (const file of await listFiles(folder, path, true)) {
      if (!file.path.split('/').some(left)) {
        files.set(file.path, file.handle);
      }
    }
    for (const [file, id] of (await head?.repo.filesAt(head.head, path)) ?? []) {
      if (!file.split('/').some(left)) {
        blobs.set(file, id);
      }
    }
  }
  for (const marker of MARKER_FILES) {
    const file = await findFile(folder, marker);
    if (file !== undefined) {
      files.set(marker, file.handle);
    }
    const blob = await head?.repo.blobAt(head.head, marker);
    if (blob !== undefined) {
      blobs.set(marker, blob);
    }
  }
  const changed: string[] = [];
  for (const [path, handle] of files) {
    const id = blobs.get(path);
    if (id === undefined || !(await isBlob(await bytesOf(handle), id))) {
      changed.push(path);
    }
  }
  changed.push(...[...blobs.keys()].filter((path) => !files.has(path)));
  return changed.sort();
}

// What the clone's status leaves alone, as the sync and Share do, and Python's cache
const left = (name: string): boolean => ignored(name) || name === '__pycache__';

