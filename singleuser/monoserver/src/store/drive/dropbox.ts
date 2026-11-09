// Dropbox's API, v2, in the app's own folder, Apps/<the app's name>, which an app of
// the "App folder" kind is limited to, and whose paths start at it. Items are read by id, which
// moves with them, and written by path, as Dropbox's uploads take them. A file goes up in one
// request, of up to the 150 MB Dropbox takes at once: a larger one can't be written. Removing an
// item deletes it, which Dropbox keeps for the user to restore. Dropbox compares names ignoring
// case, and its folders have no time.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { APP_FOLDER, DriveClient, DriveError, type DriveApi, type DriveFailure, type DriveItem, type DriveSession, type Fetch } from './api.ts';

/** Where Dropbox's API answers: its RPC endpoints, and those that move files' bytes. */
export interface DropboxRoots {
  api: string;
  content: string;
}

const DROPBOX_ROOTS: DropboxRoots = {
  api: 'https://api.dropboxapi.com/2',
  content: 'https://content.dropboxapi.com/2',
};

/** The largest file Dropbox takes in one upload. */
const UPLOAD_LIMIT = 150 * 1024 * 1024;

// An item as Dropbox answers with it
interface DropboxEntry {
  '.tag': 'file' | 'folder' | 'deleted';
  id: string;
  name: string;
  path_lower?: string;
  server_modified?: string;
  size?: number;
  /** An item's in a shared folder: whether the user may only view it. */
  sharing_info?: { read_only?: boolean };
}

export class Dropbox implements DriveApi {
  readonly provider = 'dropbox' as const;
  private readonly client: DriveClient;
  private readonly roots: DropboxRoots;

  constructor(session: DriveSession, { fetch = (url, init) => globalThis.fetch(url, init), roots = DROPBOX_ROOTS }: { fetch?: Fetch; roots?: DropboxRoots } = {}) {
    this.client = new DriveClient(this.provider, session, fetch, explain, (status, failure, what) => this.classify(status, failure, what));
    this.roots = roots;
  }

  // The app's folder is the root of its paths, which has no metadata of its own
  async appFolder(): Promise<DriveItem> {
    return { id: '', name: APP_FOLDER, kind: 'folder', modified: 0, size: 0, path: '', readable: true };
  }

  async item(id: string): Promise<DriveItem> {
    if (id === '') {
      return this.appFolder();
    }
    return itemOf(await this.rpc<DropboxEntry>('files/get_metadata', { path: id }, 'the item'));
  }

  async children(folder: DriveItem): Promise<DriveItem[]> {
    const what = `the folder ${JSON.stringify(folder.name)}`;
    let page = await this.rpc<{ entries: DropboxEntry[]; cursor: string; has_more: boolean }>('files/list_folder', { path: folder.id, limit: 2000 }, what);
    const entries = [...page.entries];
    while (page.has_more) {
      page = await this.rpc('files/list_folder/continue', { cursor: page.cursor }, what);
      entries.push(...page.entries);
    }
    return entries.filter((entry) => entry['.tag'] !== 'deleted').map(itemOf);
  }

  async read(file: DriveItem): Promise<Uint8Array> {
    const response = await this.client.call(`${this.roots.content}/files/download`, {
      method: 'POST', headers: { 'Dropbox-API-Arg': headerJson({ path: file.id }) },
    }, JSON.stringify(file.name));
    return new Uint8Array(await response.arrayBuffer());
  }

  async write(folder: DriveItem, name: string, bytes: Uint8Array, file?: DriveItem): Promise<DriveItem> {
    const what = JSON.stringify(name);
    if (bytes.length > UPLOAD_LIMIT) {
      throw new RpcError(Code.FAILED_PRECONDITION, `${what} is larger than the 150 MB Dropbox takes at once`);
    }
    const path = file?.path ?? `${pathOf(folder)}/${name}`;
    return itemOf(await this.client.json<DropboxEntry>(`${this.roots.content}/files/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': headerJson({ path, mode: 'overwrite', autorename: false, mute: true }) },
      body: bytes as Uint8Array<ArrayBuffer>,
    }, what));
  }

  async makeFolder(folder: DriveItem, name: string): Promise<DriveItem> {
    const path = `${pathOf(folder)}/${name}`;
    try {
      return itemOf((await this.rpc<{ metadata: DropboxEntry }>('files/create_folder_v2', { path, autorename: false }, `the folder ${JSON.stringify(name)}`)).metadata);
    } catch (err) {
      if (!(err instanceof RpcError && err.code === Code.ALREADY_EXISTS)) {
        throw err;
      }
      const there = await this.item(path);
      if (there.kind !== 'folder') {
        throw err;
      }
      return there;
    }
  }

  async remove(item: DriveItem): Promise<void> {
    await this.rpc('files/delete_v2', { path: item.id }, JSON.stringify(item.name));
  }

  private rpc<T>(endpoint: string, args: object, what: string): Promise<T> {
    return this.client.json<T>(`${this.roots.api}/${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) }, what);
  }

  // Dropbox answers 409 for each endpoint's own errors, which its summary names, such as path/not_found/..
  private classify(status: number, { reason = '' }: DriveFailure, what: string): RpcError | undefined {
    if (status !== 409) {
      return undefined;
    }
    if (/^(path|path_lookup|from_lookup)\/not_found/.test(reason)) {
      return new RpcError(Code.NOT_FOUND, `${what} isn't in ${this.client.name}`);
    }
    if (/^path\/conflict/.test(reason)) {
      return new RpcError(Code.ALREADY_EXISTS, `${this.client.name} has another item where ${what} goes`);
    }
    if (/insufficient_space/.test(reason)) {
      return this.client.full();
    }
    if (/no_write_permission/.test(reason)) {
      return new RpcError(Code.PERMISSION_DENIED, `${this.client.name} doesn't let the app change ${what}, in a folder shared with you to view`);
    }
    if (/too_many_write_operations/.test(reason)) {
      return new DriveError(Code.RESOURCE_EXHAUSTED, `${this.client.name} takes no more writes from the app for now`);
    }
    return new RpcError(Code.FAILED_PRECONDITION, `${this.client.name} refused ${what}: ${reason}`);
  }
}

function itemOf(entry: DropboxEntry): DriveItem {
  const folder = entry['.tag'] === 'folder';
  return {
    id: entry.id, name: entry.name, kind: folder ? 'folder' : 'file', modified: entry.server_modified ? Date.parse(entry.server_modified) : 0,
    size: folder ? 0 : (entry.size ?? 0), path: entry.path_lower ?? '', readable: true,
    ...(entry.sharing_info?.read_only === true && { readOnly: true }),
    ...(entry.sharing_info !== undefined && { shared: true }),
  };
}

// The path a folder's items are written under: its own, or the app folder's root
const pathOf = (folder: DriveItem): string => folder.path ?? '';

// Dropbox's error answer: { error_summary, error } as JSON, or text for a malformed request
function explain(body: unknown): DriveFailure {
  if (typeof body === 'string') {
    return { message: body.slice(0, 200) };
  }
  const summary = (body as { error_summary?: string } | undefined)?.error_summary;
  return { reason: summary, message: summary };
}

/** JSON in an HTTP header, as Dropbox-API-Arg takes it: ASCII, with each other character escaped. */
const headerJson = (value: unknown): string =>
  JSON.stringify(value).replace(/[\u007f-￿]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
