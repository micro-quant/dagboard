// What a folder's driver uses of the File System Access API, which TypeScript's
// worker types lack in part: the folder the user chose, its files, and the permission to write
// them. Only Chromium on desktop has it. A worker can use a handle the window gives it and query
// its permission, but only a window can show the folder picker or ask for permission again. A
// folder in a cloud drive has the same handles, over the drive's API (drive/folder.ts).

import { Code, RpcError } from '@microquant/contracts/rpc';
import type { FolderAccess } from '../driver.ts';

/** A folder: what the sync uses of a FileSystemDirectoryHandle. */
export interface FolderHandle {
  readonly kind: 'directory';
  readonly name: string;
  values(): AsyncIterable<FolderHandle | FileHandle>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FolderHandle>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandle>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  /** Whether the app may read it, or read and write it. A browser without it has no permission to ask for. */
  queryPermission?(descriptor: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
}

/** A file: what the sync uses of a FileSystemFileHandle. */
export interface FileHandle {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<FileState>;
  createWritable(): Promise<{ write(data: Uint8Array): Promise<void>; close(): Promise<void>; abort(): Promise<void> }>;
}

/** A file as it is: what the sync reads of a File, which a drive's file gives before reading its bytes. */
export interface FileState {
  readonly lastModified: number;
  readonly size: number;
  /** The SHA-1 of the file's git blob, in a repo's branch, which the sync records with its time. */
  readonly blob?: string;
  /** False for a drive's item that has no bytes to give, such as a Google Sheet or a shortcut, which the drive lists as a file. */
  readonly readable?: false;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** A file's bytes. */
export const bytesOf = async (handle: FileHandle): Promise<Uint8Array> => new Uint8Array(await (await handle.getFile()).arrayBuffer());

/** A file in the folder, by its path from the folder, with the folder it's in. */
export interface FolderFile {
  path: string;
  parent: FolderHandle;
  handle: FileHandle;
}

/**
 * Whether the sync leaves a name alone, in the folder and the workspace alike: a hidden file, such
 * as macOS's .DS_Store, an Office lock file, or Windows' Thumbs.db and desktop.ini, and a name
 * that can't be one part of a path, with `/` or `\`, as Google Drive and git allow: the sync would
 * read `sales 2024/25.csv` as a file in a folder `sales 2024`, and write one there beside it,
 * and the workspace's paths refuse a backslash.
 */
export const ignored = (name: string): boolean => name.startsWith('.') || name.startsWith('~$') || /^(thumbs\.db|desktop\.ini)$/i.test(name) || /[/\\]/.test(name);

/** The names in a folder that the sync doesn't leave alone. */
export async function names(folder: FolderHandle): Promise<string[]> {
  const found: string[] = [];
  for await (const { name } of folder.values()) {
    if (!ignored(name)) {
      found.push(name);
    }
  }
  return found;
}

/**
 * The files in the folder at `path` from `folder`, and in its folders too when `recursive`, apart
 * from those it leaves alone: none when it isn't there.
 */
export async function listFiles(folder: FolderHandle, path: string, recursive = false): Promise<FolderFile[]> {
  let dir = folder;
  for (const name of path.split('/')) {
    try {
      dir = await dir.getDirectoryHandle(name);
    } catch (err) {
      if (named(err, 'NotFoundError') || named(err, 'TypeMismatchError')) {
        return [];
      }
      throw err;
    }
  }
  const files: FolderFile[] = [];
  const walk = async (parent: FolderHandle, prefix: string) => {
    for await (const handle of parent.values()) {
      if (ignored(handle.name)) {
        continue;
      }
      if (handle.kind === 'file') {
        files.push({ path: `${prefix}${handle.name}`, parent, handle });
      } else if (recursive) {
        await walk(handle, `${prefix}${handle.name}/`);
      }
    }
  };
  await walk(dir, `${path}/`);
  return files;
}

/** The file at `path` from `folder`, or undefined when it isn't there. */
export async function findFile(folder: FolderHandle, path: string): Promise<FolderFile | undefined> {
  const parts = path.split('/');
  const name = parts.pop()!;
  try {
    let parent = folder;
    for (const part of parts) {
      parent = await parent.getDirectoryHandle(part);
    }
    return { path, parent, handle: await parent.getFileHandle(name) };
  } catch (err) {
    if (named(err, 'NotFoundError') || named(err, 'TypeMismatchError')) {
      return undefined;
    }
    throw err;
  }
}

/** Writes `bytes` at `path`, making the folders on the way, and answers with the file as written. */
export async function writeFile(folder: FolderHandle, path: string, bytes: Uint8Array): Promise<FileState> {
  const parts = path.split('/');
  const name = parts.pop()!;
  let parent = folder;
  for (const part of parts) {
    parent = await parent.getDirectoryHandle(part, { create: true });
  }
  const handle = await parent.getFileHandle(name, { create: true });
  // The browser writes a copy and swaps it in on close, so a write stopped half-way changes nothing
  const writable = await handle.createWritable();
  try {
    await writable.write(bytes);
    await writable.close();
  } catch (err) {
    await writable.abort().catch(() => {});
    throw err;
  }
  return handle.getFile();
}

/**
 * Throws NOT_FOUND when the folder itself isn't there anymore, moved or deleted: its handle then
 * fails every call with NotFoundError, as a folder in it that isn't there does.
 */
export async function present(folder: FolderHandle): Promise<void> {
  try {
    await folder.values()[Symbol.asyncIterator]().next();
  } catch (err) {
    if (named(err, 'NotFoundError')) {
      throw new RpcError(Code.NOT_FOUND, `The folder ${folder.name} isn't there anymore: it was moved or deleted`);
    }
    throw err;
  }
}

/** Whether the app may read and write the folder. */
export async function access(folder: FolderHandle): Promise<FolderAccess> {
  return folder.queryPermission === undefined ? 'granted' : folder.queryPermission({ mode: 'readwrite' });
}

/**
 * `folder` as a read-only source's sync reads it: its writes and removals fail with
 * NoModificationAllowedError, as the browser's handles do in a folder the app may only read, so the
 * sync brings the folder's changes in and skips what it would write. It asks for read access alone.
 */
export function readOnlyFolder(folder: FolderHandle): FolderHandle {
  return new ReadOnlyFolder(folder);
}

class ReadOnlyFolder implements FolderHandle {
  readonly kind = 'directory' as const;
  private readonly folder: FolderHandle;

  constructor(folder: FolderHandle) {
    this.folder = folder;
  }

  get name(): string {
    return this.folder.name;
  }

  async *values(): AsyncIterable<FolderHandle | FileHandle> {
    for await (const handle of this.folder.values()) {
      yield handle.kind === 'file' ? readOnlyFile(handle) : new ReadOnlyFolder(handle);
    }
  }

  async getDirectoryHandle(name: string, { create = false }: { create?: boolean } = {}): Promise<FolderHandle> {
    try {
      return new ReadOnlyFolder(await this.folder.getDirectoryHandle(name));
    } catch (err) {
      throw create && named(err, 'NotFoundError') ? readOnly(name) : err;
    }
  }

  async getFileHandle(name: string, { create = false }: { create?: boolean } = {}): Promise<FileHandle> {
    try {
      return readOnlyFile(await this.folder.getFileHandle(name));
    } catch (err) {
      throw create && named(err, 'NotFoundError') ? readOnly(name) : err;
    }
  }

  async removeEntry(name: string): Promise<void> {
    throw readOnly(name);
  }

  async queryPermission(): Promise<PermissionState> {
    return this.folder.queryPermission === undefined ? 'granted' : this.folder.queryPermission({ mode: 'read' });
  }
}

const readOnlyFile = (file: FileHandle): FileHandle => ({
  kind: 'file',
  name: file.name,
  getFile: () => file.getFile(),
  createWritable: async () => {
    throw readOnly(file.name);
  },
});

const readOnly = (name: string) => new DOMException(`${name} is in a read-only source's folder, which the app doesn't write`, 'NoModificationAllowedError');

/** Whether `err` is a DOMException, or another error, of that name. */
export const named = (err: unknown, name: string): boolean => err instanceof Error && err.name === name;
