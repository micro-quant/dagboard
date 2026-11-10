// A drive's folder as the folder's sync uses one: the File System Access API's
// handles (folder/handles.ts) over a drive's API (api.ts), so a folder in a cloud drive syncs as
// a folder on the device does, in the same layout, with the working copy in the browser.
//
// A folder opened for a sync lists each of its folders once, as the sync first needs it, and
// keeps the listing in step with what the sync writes, so each file read, written or removed
// takes one request. A file's time and size come with the listing, and its bytes only once the
// sync reads them, so a sync that finds nothing changed reads no file. The folder itself is looked
// up first, so one in the drive's bin, out of the app's reach or deleted, fails every call with
// NotFoundError, as a folder moved or deleted on the device does. A missing item fails with
// NotFoundError, and one of the other kind with TypeMismatchError, as the browser's handles do.
//
// Names compare as the drive compares them: ignoring case in OneDrive and Dropbox, and as they are
// in Google Drive, where of two items of one name the one changed last is the folder's. The app may
// write the folder while the window has given the monoserver a token for the drive, and is asked
// to sign in again once the drive refuses it.

import { Code, RpcError } from '@microquant/contracts/rpc';
import type { StorageDrive } from '@microquant/contracts/storage';
import type { FileHandle, FileState, FolderHandle } from '../folder/handles.ts';
import type { DriveApi, DriveItem, DriveSession } from './api.ts';

/** The drives that compare names ignoring case: not the subscriber's account, which compares them as they are. */
export const CASELESS: Readonly<Record<StorageDrive, boolean>> = { 'google-drive': false, onedrive: true, dropbox: true, dagboard: false };

/** The folder with `id` in the drive, as a folder's handle that lists what it holds afresh, named `name` until the drive says. */
export function driveFolder(api: DriveApi, session: DriveSession, id: string, name: string): FolderHandle {
  return new DriveFolder(new Listing(api, session, { id, name, kind: 'folder', modified: 0, size: 0, readable: true }));
}

// What a folder's handles share: the drive, the folder itself, once looked up, and each folder's
// items, once listed, by name as the drive compares them
class Listing {
  readonly api: DriveApi;
  readonly session: DriveSession;
  root: DriveItem;
  private found?: Promise<void>;
  private readonly lists = new Map<string, Promise<Map<string, DriveItem>>>();

  constructor(api: DriveApi, session: DriveSession, root: DriveItem) {
    this.api = api;
    this.session = session;
    this.root = root;
  }

  key(name: string): string {
    return CASELESS[this.api.provider] ? name.toLowerCase() : name;
  }

  // The folder itself, looked up once, and again after a failure
  ready(): Promise<void> {
    this.found ??= this.api.item(this.root.id).then((item) => {
      if (item.kind !== 'folder') {
        throw new RpcError(Code.NOT_FOUND, `${this.root.name} isn't a folder`);
      }
      this.root = item;
    }).catch((err: unknown) => {
      this.found = undefined;
      throw err instanceof RpcError && err.code === Code.NOT_FOUND ? notFound(err.message) : err;
    });
    return this.found;
  }

  async items(folder: DriveItem): Promise<Map<string, DriveItem>> {
    await this.ready();
    let listed = this.lists.get(folder.id);
    if (listed === undefined) {
      listed = this.api.children(folder).then((items) => {
        const byName = new Map<string, DriveItem>();
        for (const item of items) {
          const other = byName.get(this.key(item.name));
          if (other === undefined || item.modified > other.modified) {
            byName.set(this.key(item.name), item);
          }
        }
        return byName;
      });
      listed.catch(() => this.lists.delete(folder.id));
      this.lists.set(folder.id, listed);
    }
    return listed;
  }

  async put(folder: DriveItem, item: DriveItem): Promise<void> {
    (await this.items(folder)).set(this.key(item.name), item);
  }

  async drop(folder: DriveItem, name: string): Promise<void> {
    (await this.items(folder)).delete(this.key(name));
  }
}

class DriveFolder implements FolderHandle {
  readonly kind = 'directory' as const;
  private readonly listing: Listing;
  // The folder, or none for the folder opened, which the listing looks up
  private readonly item?: DriveItem;

  constructor(listing: Listing, item?: DriveItem) {
    this.listing = listing;
    this.item = item;
  }

  get name(): string {
    return this.folder().name;
  }

  async *values(): AsyncIterable<FolderHandle | FileHandle> {
    for (const item of [...(await this.listing.items(this.folder())).values()]) {
      yield item.kind === 'folder' ? new DriveFolder(this.listing, item) : new DriveFile(this.listing, this.folder(), item.name);
    }
  }

  async getDirectoryHandle(name: string, { create = false }: { create?: boolean } = {}): Promise<FolderHandle> {
    checkName(name);
    const found = (await this.listing.items(this.folder())).get(this.listing.key(name));
    if (found?.kind === 'file') {
      throw new DOMException(`${name} is a file`, 'TypeMismatchError');
    }
    if (found !== undefined) {
      return new DriveFolder(this.listing, found);
    }
    if (!create) {
      throw notFound(`${name} isn't there`);
    }
    const made = await this.listing.api.makeFolder(this.folder(), name);
    await this.listing.put(this.folder(), made);
    return new DriveFolder(this.listing, made);
  }

  async getFileHandle(name: string, { create = false }: { create?: boolean } = {}): Promise<FileHandle> {
    checkName(name);
    const found = (await this.listing.items(this.folder())).get(this.listing.key(name));
    if (found?.kind === 'folder') {
      throw new DOMException(`${name} is a folder`, 'TypeMismatchError');
    }
    if (found === undefined && !create) {
      throw notFound(`${name} isn't there`);
    }
    // A new file is made as it's first written
    return new DriveFile(this.listing, this.folder(), found?.name ?? name);
  }

  async removeEntry(name: string, { recursive = false }: { recursive?: boolean } = {}): Promise<void> {
    const found = (await this.listing.items(this.folder())).get(this.listing.key(name));
    if (found === undefined) {
      throw notFound(`${name} isn't there`);
    }
    if (found.kind === 'folder' && !recursive && (await this.listing.items(found)).size > 0) {
      throw new DOMException(`${name} isn't empty`, 'InvalidModificationError');
    }
    await this.listing.api.remove(found);
    await this.listing.drop(this.folder(), found.name);
  }

  async queryPermission(): Promise<PermissionState> {
    return this.listing.session.token() === undefined ? 'prompt' : 'granted';
  }

  private folder(): DriveItem {
    return this.item ?? this.listing.root;
  }
}

class DriveFile implements FileHandle {
  readonly kind = 'file' as const;
  readonly name: string;
  private readonly listing: Listing;
  private readonly parent: DriveItem;

  constructor(listing: Listing, parent: DriveItem, name: string) {
    this.listing = listing;
    this.parent = parent;
    this.name = name;
  }

  async getFile(): Promise<FileState> {
    const item = (await this.listing.items(this.parent)).get(this.listing.key(this.name));
    if (item?.kind !== 'file') {
      throw notFound(`${this.name} isn't there`);
    }
    const { api } = this.listing;
    return {
      lastModified: item.modified,
      size: item.size,
      ...(!item.readable && { readable: false as const }),
      arrayBuffer: async () => {
        const bytes = await api.read(item);
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      },
    };
  }

  // The file goes up as the writable closes, as the browser swaps a written copy in
  async createWritable() {
    const chunks: Uint8Array[] = [];
    return {
      write: async (data: Uint8Array) => {
        chunks.push(data.slice());
      },
      close: async () => {
        const bytes = new Uint8Array(chunks.reduce((n, chunk) => n + chunk.length, 0));
        chunks.reduce((at, chunk) => (bytes.set(chunk, at), at + chunk.length), 0);
        const there = (await this.listing.items(this.parent)).get(this.listing.key(this.name));
        const written = await this.listing.api.write(this.parent, there?.name ?? this.name, bytes, there?.kind === 'file' ? there : undefined);
        await this.listing.put(this.parent, written);
      },
      abort: async () => {},
    };
  }
}

const notFound = (message: string) => new DOMException(message, 'NotFoundError');

// The names the browser's handles refuse
function checkName(name: string): void {
  if (name === '' || name === '.' || name === '..' || /[/\\]/.test(name)) {
    throw new TypeError(`Name is not allowed: ${JSON.stringify(name)}`);
  }
}
