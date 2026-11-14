// A fake of a subscriber's storage on the account service, for tests only: one
// subscriber's tree in memory, served as the account service's storage routes answer
// (@microquant/contracts/account-storage), as a fetch, with their refusals over the plan's
// allowance, past its dagboards, past the most items or with a file too large. It accepts one ID
// token at a time, and answers any other with 401. Names compare as they are, and a removal is at
// once. `fail` answers a request in place of the service, and `requests` lists them all. The app's
// browser tests serve it on the release's own origin (e2e/account.ts).

import {
  isWorkspaceDagboard, STORAGE_ERRORS, STORAGE_ROOT, STORAGE_ROUTES, storageNameProblem, type StorageItem, type StorageRefusal, type StorageUsage,
} from '@microquant/contracts/account-storage';
import type { DriveFolderRef, StorageDrive } from '@microquant/contracts/storage';
import { Drives, type Fetch } from '../../src/store/drive/index.ts';

/** Where the fake answers by default: the account service's own origin, as the tests route it. */
export const FAKE_ACCOUNT_SERVICE = 'https://api.dagboard.ai';

interface Item {
  id: string;
  name: string;
  kind: 'file' | 'folder';
  parent: string | null;
  bytes: Uint8Array;
  modified: number;
}

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const refuse = (status: number, error: string, code?: StorageRefusal['code']): Response => json({ error, ...(code !== undefined && { code }) }, status);

/** One subscriber's storage, with the account service's storage routes. */
export class FakeAccountStorage {
  /** The service's origin. */
  readonly service: string;
  clock: () => number;
  /** The ID token the service accepts: none once the subscriber signs out. */
  token: string | undefined = 'id-token-1';
  /** The plan that applies to them. */
  plan = 'free';
  /** What their plan allows, in bytes, or null for no limit. */
  allowedBytes: number | null = null;
  /** The dagboards their plan allows, or null for no limit. */
  maxDagboards: number | null = null;
  maxFileBytes = 25 * 1024 * 1024;
  maxItems = 100_000;
  /** Answers a request in place of the service, where it gives a Response. */
  fail?: (request: Request) => Response | undefined;
  /** Each request, as `METHOD path?query`, with the origin left out. */
  readonly requests: string[] = [];
  /** The service's routes, as a fetch. */
  readonly fetch: Fetch = (url, init) => this.handle(new Request(url, init));
  private readonly items = new Map<string, Item>();
  private next = 1;

  constructor({ service = FAKE_ACCOUNT_SERVICE, clock = Date.now }: { service?: string; clock?: () => number } = {}) {
    this.service = service;
    this.clock = clock;
    this.items.set(STORAGE_ROOT, { id: STORAGE_ROOT, name: '', kind: 'folder', parent: null, bytes: new Uint8Array(), modified: clock() });
  }

  /** The drives, with the account's over this fake, holding the token it accepts. */
  drives(): Drives {
    const drives = new Drives({ fetch: this.fetch, account: this.service });
    drives.setToken('dagboard', this.token);
    return drives;
  }

  /** A new folder in the top folder, as the subscriber's other browser made it. */
  folder(name = 'workspace'): FakeAccountFolder {
    return new FakeAccountFolder(this, this.add({ name, kind: 'folder', parent: STORAGE_ROOT }).id);
  }

  /** What the subscriber keeps, against what the plan allows. */
  usage(): StorageUsage {
    const files = [...this.items.values()].filter((item) => item.kind === 'file');
    return {
      plan: this.plan, usedBytes: files.reduce((sum, item) => sum + item.bytes.length, 0), allowedBytes: this.allowedBytes, items: this.items.size - 1,
      maxItems: this.maxItems, dagboards: files.filter((item) => isWorkspaceDagboard(this.pathOf(item))).length, maxDagboards: this.maxDagboards,
      maxFileBytes: this.maxFileBytes,
    };
  }

  /** The names of an item's folders and its own, from the top folder's. */
  private pathOf(item: Item): string[] {
    const path: string[] = [];
    for (let at: Item | undefined = item; at !== undefined && at.id !== STORAGE_ROOT; at = at.parent === null ? undefined : this.items.get(at.parent)) {
      path.unshift(at.name);
    }
    return path;
  }

  /** The items in a folder, by name. */
  children(id: string): Item[] {
    return [...this.items.values()].filter((item) => item.parent === id).sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  item(id: string): Item | undefined {
    return this.items.get(id);
  }

  /** Answers a request as the service would. */
  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    this.requests.push(`${request.method} ${url.pathname}${url.search}`);
    const failed = this.fail?.(request);
    if (failed !== undefined) {
      return failed;
    }
    const token = /^Bearer (.+)$/.exec(request.headers.get('Authorization') ?? '')?.[1];
    if (token === undefined || token !== this.token) {
      return refuse(401, 'Sign in first: this needs a Firebase ID token');
    }
    const id = url.searchParams.get('id');
    const route = `${request.method} ${url.pathname}`;
    switch (route) {
      case `GET ${STORAGE_ROUTES.usage}`:
        return json(this.usage());
      case `GET ${STORAGE_ROUTES.item}`:
      case `GET ${STORAGE_ROUTES.children}`:
      case `GET ${STORAGE_ROUTES.content}`:
      case `DELETE ${STORAGE_ROUTES.item}`: {
        const item = id === null ? undefined : this.items.get(id);
        if (item === undefined) {
          return refuse(404, "That isn't in your storage");
        }
        if (route === `GET ${STORAGE_ROUTES.item}`) {
          return json(this.answer(item));
        }
        if (route === `GET ${STORAGE_ROUTES.children}`) {
          return item.kind === 'folder' ? json({ items: this.children(item.id).map((child) => this.answer(child)) }) : refuse(400, "That's a file");
        }
        if (route === `GET ${STORAGE_ROUTES.content}`) {
          return item.kind === 'file' ? new Response(item.bytes.slice(), { headers: { 'Content-Type': 'application/octet-stream' } }) : refuse(400, "That's a folder");
        }
        if (item.id === STORAGE_ROOT) {
          return refuse(400, "The top folder can't be removed");
        }
        this.remove(item.id);
        return new Response(null, { status: 204 });
      }
      case `PUT ${STORAGE_ROUTES.content}`:
        return this.write(url, new Uint8Array(await request.arrayBuffer()));
      case `POST ${STORAGE_ROUTES.folder}`: {
        const { folder, name } = (await request.json()) as { folder?: string; name?: string };
        const parent = folder === undefined ? undefined : this.items.get(folder);
        const problem = storageNameProblem(name);
        if (parent?.kind !== 'folder' || problem !== undefined) {
          return refuse(400, problem ?? 'Name a folder there');
        }
        const there = this.children(parent.id).find((child) => child.name === name);
        if (there !== undefined) {
          return there.kind === 'folder' ? json(this.answer(there)) : refuse(409, `There's a file named ${name} there`);
        }
        if (this.items.size - 1 >= this.maxItems) {
          return refuse(507, 'You keep the most files and folders there may be', STORAGE_ERRORS.tooManyItems);
        }
        return json(this.answer(this.add({ name: name!, kind: 'folder', parent: parent.id })));
      }
    }
    return refuse(404, 'Not found');
  }

  /** Adds an item, as the subscriber's other browser would, and touches its folder. */
  add(fields: Pick<Item, 'name' | 'kind' | 'parent'> & { bytes?: Uint8Array }): Item {
    const item: Item = { id: `item-${this.next++}`, bytes: new Uint8Array(), modified: this.clock(), ...fields };
    this.items.set(item.id, item);
    this.touch(item.parent);
    return item;
  }

  private write(url: URL, bytes: Uint8Array): Response {
    const id = url.searchParams.get('id');
    let file = id === null ? undefined : this.items.get(id);
    let parent: Item | undefined;
    let name: string;
    if (id !== null) {
      if (file?.kind !== 'file') {
        return refuse(404, "That isn't in your storage");
      }
      parent = this.items.get(file.parent!);
      name = file.name;
    } else {
      parent = this.items.get(url.searchParams.get('folder') ?? '');
      name = url.searchParams.get('name') ?? '';
      const problem = storageNameProblem(name);
      if (parent?.kind !== 'folder' || problem !== undefined) {
        return refuse(400, problem ?? 'Name a file in a folder');
      }
      file = this.children(parent.id).find((child) => child.name === name);
      if (file?.kind === 'folder') {
        return refuse(409, `There's a folder named ${name} there`);
      }
    }
    if (bytes.length > this.maxFileBytes) {
      return refuse(413, `${name} is larger than the ${this.maxFileBytes} bytes a file may be`, STORAGE_ERRORS.fileTooLarge);
    }
    if (this.allowedBytes === 0) {
      return refuse(403, "Your plan doesn't include storage on dagboard.ai's servers", STORAGE_ERRORS.notIncluded);
    }
    const { usedBytes, items, dagboards } = this.usage();
    const after = usedBytes - (file?.bytes.length ?? 0) + bytes.length;
    if (this.allowedBytes !== null && after > this.allowedBytes && after > usedBytes) {
      return refuse(507, `Your files use ${usedBytes} of the ${this.allowedBytes} bytes your plan allows: delete some to keep more`, STORAGE_ERRORS.quotaExceeded);
    }
    if (file === undefined && items >= this.maxItems) {
      return refuse(507, 'You keep the most files and folders there may be', STORAGE_ERRORS.tooManyItems);
    }
    if (file === undefined && isWorkspaceDagboard([...this.pathOf(parent!), name]) && this.maxDagboards !== null && dagboards >= this.maxDagboards) {
      return refuse(507, `You keep the ${this.maxDagboards} dagboards your plan allows: delete one to keep another`, STORAGE_ERRORS.tooManyDagboards);
    }
    if (file === undefined) {
      file = this.add({ name, kind: 'file', parent: parent!.id, bytes: bytes.slice() });
    } else {
      file.bytes = bytes.slice();
      file.modified = this.clock();
      this.touch(file.parent);
    }
    return json(this.answer(file));
  }

  private remove(id: string): void {
    for (const child of this.children(id)) {
      this.remove(child.id);
    }
    const item = this.items.get(id)!;
    this.items.delete(id);
    this.touch(item.parent);
  }

  private touch(id: string | null): void {
    const folder = id === null ? undefined : this.items.get(id);
    if (folder !== undefined) {
      folder.modified = this.clock();
    }
  }

  private answer(item: Item): StorageItem {
    return {
      id: item.id, name: item.name, kind: item.kind, parent: item.parent, size: item.kind === 'file' ? item.bytes.length : 0,
      modified: new Date(item.modified).toISOString(),
    };
  }
}

/** A folder in the subscriber's storage, as a test reads it. */
export class FakeAccountFolder {
  readonly storage: FakeAccountStorage;
  readonly id: string;

  constructor(storage: FakeAccountStorage, id: string) {
    this.storage = storage;
    this.id = id;
  }

  /** What the app keeps of the folder. */
  get ref(): DriveFolderRef<StorageDrive> {
    return { drive: 'dagboard', id: this.id, name: this.storage.item(this.id)!.name };
  }

  /** Every file, by path, in path order. */
  files(): Map<string, Uint8Array> {
    const files = new Map<string, Uint8Array>();
    const walk = (id: string, prefix: string) => {
      for (const item of this.storage.children(id)) {
        if (item.kind === 'file') {
          files.set(`${prefix}${item.name}`, item.bytes);
        } else {
          walk(item.id, `${prefix}${item.name}/`);
        }
      }
    };
    walk(this.id, '');
    return new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  }

  paths(): string[] {
    return [...this.files().keys()];
  }

  /** Every folder in it, by path, in path order, the empty ones too. */
  folders(): string[] {
    const folders: string[] = [];
    const walk = (id: string, prefix: string) => {
      for (const item of this.storage.children(id).filter(({ kind }) => kind === 'folder')) {
        folders.push(`${prefix}${item.name}`);
        walk(item.id, `${prefix}${item.name}/`);
      }
    };
    walk(this.id, '');
    return folders.sort();
  }

  /** Writes a file by hand, making its folders, as another browser would. */
  put(path: string, contents: string | Uint8Array): void {
    const parts = path.split('/');
    const name = parts.pop()!;
    let parent = this.id;
    for (const part of parts) {
      parent = (this.storage.children(parent).find((item) => item.name === part) ?? this.storage.add({ name: part, kind: 'folder', parent })).id;
    }
    const bytes = typeof contents === 'string' ? new TextEncoder().encode(contents) : contents;
    const there = this.storage.children(parent).find((item) => item.name === name);
    if (there?.kind === 'file') {
      there.bytes = bytes;
      there.modified = this.storage.clock();
    } else {
      this.storage.add({ name, kind: 'file', parent, bytes });
    }
  }

  /** A file's JSON. */
  json(path: string): unknown {
    const bytes = this.files().get(path);
    return bytes === undefined ? undefined : JSON.parse(new TextDecoder().decode(bytes));
  }
}
