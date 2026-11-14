// Fake cloud drives, for tests only: one user's drive in memory, served as Google
// Drive's, Microsoft Graph's or Dropbox's REST API answers, as a fetch, with each API's paths,
// arguments, uploads, paging and errors, as far as the app's drives use them. The drive accepts
// one access token at a time, and answers any other with 401. Google's sees only the items the
// app made, or that the user opened with the app, and what's in a folder the user picked with the
// Picker, as `drive.file` allows (asks whether a picked folder's files are); OneDrive and Dropbox
// compare names ignoring case. Removing an item moves it to the bin, and Dropbox's folders have
// no time. A folder shared with the user to view only refuses the app's writes in it, as Google's
// and Dropbox's do, and each drive says that what a shared folder holds may be someone else's. `fail` answers a request in place of the drive, and `requests` lists
// them all.
//
// A folder in the drive (FakeDriveFolder) has the same methods as a folder in memory
// (memory-folder.ts), so the folder's sync runs its tests against each drive: what a test does
// by hand, as another device or the user would, and the writes and removals the app made in it.

import type { DriveFolderRef, DriveProvider } from '@microquant/contracts/storage';
import { APP_FOLDER, Drives, type Fetch } from '../../src/store/drive/index.ts';

/** Where a fake drive answers: each drive's API, and where Graph's upload sessions are. */
export interface FakeRoots {
  google: { api: string; upload: string };
  graph: string;
  graphUploads: string;
  dropbox: { api: string; content: string };
}

/** Where the fake drives answer by default: the drives' own hosts, as the tests route them. */
export const FAKE_ROOTS: FakeRoots = {
  google: { api: 'https://www.googleapis.com/drive/v3', upload: 'https://www.googleapis.com/upload/drive/v3' },
  graph: 'https://graph.microsoft.com/v1.0/me/drive',
  graphUploads: 'https://upload.fake-graph.example/sessions',
  dropbox: { api: 'https://api.dropboxapi.com/2', content: 'https://content.dropboxapi.com/2' },
};

interface Item {
  id: string;
  name: string;
  /** Its folder's id: none for the drive's root. */
  parent?: string;
  kind: 'file' | 'folder';
  bytes: Uint8Array;
  modified: number;
  created: number;
  trashed: boolean;
  /** Google's own document type, such as a Doc's, which has no bytes to give. */
  native?: string;
  /** Whether it's a folder shared with the user to view only, so the user can't change what it holds. */
  viewOnly?: boolean;
  /** Whether it's a folder someone else shared with the user, so they own what it holds. */
  shared?: boolean;
}

export interface FakeDriveOptions {
  /** The files' times, in ms. Default: the clock's. */
  clock?: () => number;
  /** Whether names compare ignoring case. Default: as the drive compares them. */
  caseless?: boolean;
  /** The most items a page of a listing holds, whatever the request asks. Default: what it asks. */
  pageLimit?: number;
  /** Where it answers. Default: FAKE_ROOTS. */
  roots?: FakeRoots;
}

const GOOGLE_FOLDER = 'application/vnd.google-apps.folder';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

/** One user's drive, with the provider's API. */
export class FakeDrive {
  readonly provider: DriveProvider;
  readonly caseless: boolean;
  clock: () => number;
  /** The token the drive accepts: none once the user signs out, or the token expires. */
  token: string | undefined = 'token-1';
  /** Answers a request in place of the drive, where it gives a Response. */
  fail?: (request: Request) => Response | undefined;
  /** Each request, as `METHOD path?query`, with the API's host left out. */
  readonly requests: string[] = [];
  /** What a test sees of the app's writes and removals, by the item's id: the folders' FakeDriveFolder hooks. */
  readonly folders = new Set<FakeDriveFolder>();
  private readonly items = new Map<string, Item>();
  // The items Google's drive.file lets the app see, and the folders the user picked, which let it see what they hold
  private readonly seen = new Set<string>();
  private readonly picked = new Set<string>();
  // The tabs' drives, which hold its token
  private readonly given = new Set<Drives>();
  private next = 0;
  private readonly sessions = new Map<string, { parent?: string; name?: string; file?: string; size: number; chunks: Uint8Array[] }>();
  readonly root: string;
  /** Where it answers. */
  readonly roots: FakeRoots;

  private readonly pageLimit: number;

  constructor(provider: DriveProvider, { clock = () => Date.now(), caseless, pageLimit = Infinity, roots = FAKE_ROOTS }: FakeDriveOptions = {}) {
    this.provider = provider;
    this.roots = roots;
    this.clock = clock;
    this.pageLimit = pageLimit;
    this.caseless = caseless ?? provider !== 'google-drive';
    this.root = this.add({ name: provider === 'dropbox' ? APP_FOLDER : 'root', kind: 'folder' }).id;
  }

  /** The drive's API, as a fetch. */
  readonly fetch: Fetch = (url, init) => this.handle(new Request(url, init));

  /** The monoserver's drives over this one, holding its token, as a tab's window gives it. */
  drives(): Drives {
    const drives = new Drives({ fetch: this.fetch, google: this.roots.google, graph: this.roots.graph, dropbox: this.roots.dropbox });
    if (this.token !== undefined) {
      drives.setToken(this.provider, this.token);
    }
    this.given.add(drives);
    return drives;
  }

  /** Lets the app use the drive, or not, as the user signs in or out: the drive's token, and the one each tab holds. */
  allow(allowed: boolean): void {
    this.token = allowed ? 'token-1' : undefined;
    this.given.forEach((drives) => drives.setToken(this.provider, this.token));
  }

  /** Makes a folder in the app's folder by hand, as the user or another device would, and answers with it: `workspace`, or `workspace 2` beside it, and so on. */
  folder(name = 'workspace'): FakeDriveFolder {
    const parent = this.appFolder().id;
    let free = name;
    for (let n = 2; this.child(parent, free) !== undefined; n++) {
      free = `${name} ${n}`;
    }
    return new FakeDriveFolder(this, this.add({ name: free, kind: 'folder', parent }).id);
  }

  /** The app's folder: Google's "dagboard.ai" in My Drive, made as the app makes it, or the app folder. */
  appFolder(): Item {
    if (this.provider === 'dropbox') {
      return this.items.get(this.root)!;
    }
    const parent = this.provider === 'onedrive' ? (this.child(this.root, 'Apps') ?? this.add({ name: 'Apps', kind: 'folder', parent: this.root })) : this.items.get(this.root)!;
    return this.child(parent.id, APP_FOLDER) ?? this.add({ name: APP_FOLDER, kind: 'folder', parent: parent.id });
  }

  /** Lets the app see an item, as Google's Picker does once the user opens it with the app. */
  open(id: string): void {
    this.seen.add(id);
  }

  /** Lets the app see a folder and all it holds, now and later, as Google's Picker does once the user picks the folder with the app. */
  pick(id: string): void {
    this.seen.add(id);
    this.picked.add(id);
  }

  /**
   * Makes a folder that someone shared with the user, in the drive's root, outside the app's folder,
   * and answers with it: Google's drive.file hides it, and what's put in it, until the user picks it
   * (pick). With `viewOnly`, the user may only view it, so the drive refuses the app's writes in it.
   */
  shared(name = 'shared', { viewOnly = false }: { viewOnly?: boolean } = {}): FakeDriveFolder {
    const hidden = this.provider === 'google-drive';
    return new FakeDriveFolder(this, this.add({ name, kind: 'folder', parent: this.root, shared: true, ...(viewOnly && { viewOnly }) }, hidden).id, hidden);
  }

  /** Whether the user may only view the item: it's in a folder shared with them to view only, or is one. */
  locked(item: Item): boolean {
    for (let at: Item | undefined = item; at !== undefined; at = at.parent === undefined ? undefined : this.items.get(at.parent)) {
      if (at.viewOnly === true) {
        return true;
      }
    }
    return false;
  }

  /** Whether someone else owns the item: it's in a folder shared with the user, or is one. */
  foreign(item: Item): boolean {
    for (let at: Item | undefined = item; at !== undefined; at = at.parent === undefined ? undefined : this.items.get(at.parent)) {
      if (at.shared === true) {
        return true;
      }
    }
    return false;
  }

  /** Whether Google's drive.file lets the app see the item: one it made or the user opened, or one in a folder the user picked. */
  sees(item: Item): boolean {
    const parent = (of: Item) => (of.parent === undefined ? undefined : this.items.get(of.parent));
    for (let at = parent(item); at !== undefined; at = parent(at)) {
      if (this.picked.has(at.id)) {
        return true;
      }
    }
    return this.seen.has(item.id);
  }

  /** Makes an item by hand: one the app can see, unless `hidden`. */
  add(fields: Partial<Item> & Pick<Item, 'name' | 'kind'>, hidden = false): Item {
    const now = this.clock();
    const item: Item = { id: this.id(), bytes: new Uint8Array(), modified: now, created: now, trashed: false, ...fields };
    this.items.set(item.id, item);
    if (!hidden) {
      this.seen.add(item.id);
    }
    return item;
  }

  /** An item by id, in the bin or not. */
  item(id: string): Item | undefined {
    return this.items.get(id);
  }

  /** The items in a folder, but those in the bin. */
  children(id: string): Item[] {
    return [...this.items.values()].filter((item) => item.parent === id && !item.trashed);
  }

  /** The item named `name` in a folder, as the drive compares names. */
  child(id: string, name: string): Item | undefined {
    return this.children(id).filter((item) => this.same(item.name, name)).sort((a, b) => b.modified - a.modified)[0];
  }

  /** Whether an item, or a folder it's in, is in the bin. */
  binned(item: Item): boolean {
    for (let at: Item | undefined = item; at !== undefined; at = at.parent === undefined ? undefined : this.items.get(at.parent)) {
      if (at.trashed) {
        return true;
      }
    }
    return false;
  }

  /** Writes a file by hand, or as the API does. */
  write(parent: string, name: string, bytes: Uint8Array, at = this.clock()): Item {
    const there = this.child(parent, name);
    if (there?.kind === 'file' && this.provider !== 'google-drive') {
      there.bytes = bytes;
      there.modified = at;
      return there;
    }
    return this.add({ name, kind: 'file', parent, bytes, modified: at });
  }

  same(a: string, b: string): boolean {
    return this.caseless ? a.toLowerCase() === b.toLowerCase() : a === b;
  }

  private id(): string {
    this.next++;
    switch (this.provider) {
      case 'google-drive':
        return `g${this.next.toString(36).padStart(8, '0')}`;
      case 'onedrive':
        return `01ABCDEF${this.next.toString(16).padStart(8, '0').toUpperCase()}`;
      case 'dropbox':
        return this.next === 1 ? '' : `id:dbx${this.next}`;
    }
  }

  // Each FakeDriveFolder sees the app's writes and removals under it, and can fail them
  private touch(change: 'write' | 'remove', parent: string, name: string): void {
    this.folders.forEach((folder) => folder.touched(change, parent, name));
  }

  private async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    // Dropbox's calls name their item in their body, or in a header
    const args = this.provider === 'dropbox' ? ` ${request.headers.get('Dropbox-API-Arg') ?? (request.headers.get('Content-Type') === 'application/json' ? await request.clone().text() : '')}` : '';
    this.requests.push(`${request.method} ${url.pathname}${url.search}${args.trimEnd()}`);
    const failed = this.fail?.(request);
    if (failed !== undefined) {
      return failed;
    }
    const uploading = url.href.startsWith(this.roots.graphUploads);
    const auth = request.headers.get('Authorization');
    if (uploading ? auth !== null : this.token === undefined || auth !== `Bearer ${this.token}`) {
      return this.refused();
    }
    try {
      switch (this.provider) {
        case 'google-drive':
          return await this.google(request, url);
        case 'onedrive':
          return uploading ? await this.graphUpload(request, url) : await this.graph(request, url);
        case 'dropbox':
          return await this.dropbox(request, url);
      }
    } catch (err) {
      if (err instanceof Response) {
        return err;
      }
      throw err;
    }
  }

  private refused(): Response {
    switch (this.provider) {
      case 'google-drive':
        return json({ error: { code: 401, message: 'Request had invalid authentication credentials.', errors: [{ reason: 'authError' }] } }, 401);
      case 'onedrive':
        return json({ error: { code: 'InvalidAuthenticationToken', message: 'Access token has expired or is not yet valid.' } }, 401);
      case 'dropbox':
        return json({ error_summary: 'expired_access_token/', error: { '.tag': 'expired_access_token' } }, 401);
    }
  }

  // Google Drive's v3

  private async google(request: Request, url: URL): Promise<Response> {
    const { api, upload } = this.roots.google;
    const path = url.href.split('?')[0];
    const notFound = () => json({ error: { code: 404, message: 'File not found.', errors: [{ reason: 'notFound' }] } }, 404);
    const viewOnly = () => json({ error: { code: 403, message: 'The user does not have sufficient permissions for this file.', errors: [{ reason: 'insufficientFilePermissions' }] } }, 403);
    const visible = (id: string | undefined) => {
      const item = id === undefined ? undefined : this.items.get(id === 'root' ? this.root : id);
      return item !== undefined && (this.sees(item) || item.id === this.root) ? item : undefined;
    };
    if (path === `${api}/files` && request.method === 'GET') {
      return this.googleList(url);
    }
    if (path === `${api}/files` && request.method === 'POST') {
      const metadata = (await request.json()) as { name: string; mimeType?: string; parents?: string[] };
      const parent = visible(metadata.parents?.[0] ?? 'root');
      if (parent === undefined) {
        return notFound();
      }
      if (this.locked(parent)) {
        return viewOnly();
      }
      const item = this.add({ name: metadata.name, kind: metadata.mimeType === GOOGLE_FOLDER ? 'folder' : 'file', parent: parent.id });
      return json(this.googleFile(item));
    }
    const fileId = /\/files\/([^/]+)$/.exec(url.pathname)?.[1];
    if (path.startsWith(`${api}/files/`) && fileId !== undefined) {
      const item = visible(decodeURIComponent(fileId));
      if (item === undefined) {
        return notFound();
      }
      if (request.method === 'GET' && url.searchParams.get('alt') === 'media') {
        if (item.kind === 'folder' || item.native !== undefined) {
          return json({ error: { code: 403, message: 'Only files with binary content can be downloaded.', errors: [{ reason: 'fileNotDownloadable' }] } }, 403);
        }
        return new Response(item.bytes.slice(), { headers: { 'Content-Type': 'application/octet-stream' } });
      }
      if (request.method === 'GET') {
        return json(this.googleFile(item));
      }
      if (request.method === 'PATCH') {
        if (this.locked(item)) {
          return viewOnly();
        }
        const { trashed } = (await request.json()) as { trashed?: boolean };
        if (trashed === true) {
          this.touch('remove', item.parent!, item.name);
          item.trashed = true;
        }
        return json({ id: item.id });
      }
    }
    if (path === `${upload}/files` || path.startsWith(`${upload}/files/`)) {
      const existing = fileId === undefined ? undefined : visible(decodeURIComponent(fileId));
      if (fileId !== undefined && existing === undefined) {
        return notFound();
      }
      const type = url.searchParams.get('uploadType');
      if (type !== 'resumable' || !url.searchParams.has('upload_id')) {
        const into = existing ?? this.items.get((await request.clone().text().then(parentOf, () => undefined)) ?? '');
        if (into !== undefined && this.locked(into)) {
          return viewOnly();
        }
      }
      if (type === 'multipart') {
        const { metadata, media } = await multipart(request);
        return json(this.googleFile(this.googleUpload(existing, metadata as { name?: string; parents?: string[] }, media)));
      }
      if (type === 'resumable' && url.searchParams.has('upload_id')) {
        const session = this.sessions.get(url.searchParams.get('upload_id')!)!;
        const media = new Uint8Array(await request.arrayBuffer());
        return json(this.googleFile(this.googleUpload(session.file === undefined ? undefined : this.items.get(session.file), { name: session.name, parents: [session.parent!] }, media)));
      }
      if (type === 'resumable') {
        const metadata = (await request.json()) as { name?: string; parents?: string[] };
        const id = String(this.sessions.size + 1);
        this.sessions.set(id, { parent: metadata.parents?.[0], name: metadata.name, file: existing?.id, size: Number(request.headers.get('X-Upload-Content-Length')), chunks: [] });
        return new Response(null, { status: 200, headers: { Location: `${upload}/files?uploadType=resumable&upload_id=${id}` } });
      }
    }
    return json({ error: { code: 400, message: `The fake has no ${request.method} ${url.pathname}` } }, 400);
  }

  private googleUpload(existing: Item | undefined, metadata: { name?: string; parents?: string[] }, media: Uint8Array): Item {
    if (existing !== undefined) {
      this.touch('write', existing.parent!, existing.name);
      existing.bytes = media;
      existing.modified = this.clock();
      return existing;
    }
    const parent = this.items.get(metadata.parents![0])!;
    this.touch('write', parent.id, metadata.name!);
    return this.add({ name: metadata.name!, kind: 'file', parent: parent.id, bytes: media });
  }

  private googleList(url: URL): Response {
    const q = url.searchParams.get('q') ?? '';
    const unquote = (value: string) => value.replace(/\\(.)/g, '$1');
    const inParent = /'((?:[^'\\]|\\.)*)' in parents/.exec(q)?.[1];
    const named = /name = '((?:[^'\\]|\\.)*)'/.exec(q)?.[1];
    const typed = /mimeType = '([^']*)'/.exec(q)?.[1];
    if (inParent === undefined || !q.includes('trashed = false')) {
      return json({ error: { code: 400, message: `The fake can't answer q=${q}`, errors: [{ reason: 'invalid' }] } }, 400);
    }
    const parentId = unquote(inParent) === 'root' ? this.root : unquote(inParent);
    let found = this.children(parentId).filter((item) => this.sees(item));
    if (named !== undefined) {
      found = found.filter((item) => item.name === unquote(named));
    }
    if (typed !== undefined) {
      found = found.filter((item) => (item.kind === 'folder' ? GOOGLE_FOLDER : item.native ?? 'application/octet-stream') === typed);
    }
    if (url.searchParams.get('orderBy') === 'createdTime') {
      found.sort((a, b) => a.created - b.created);
    }
    const size = Math.min(Number(url.searchParams.get('pageSize') ?? 100), this.pageLimit);
    const start = Number(url.searchParams.get('pageToken') ?? 0);
    const page = found.slice(start, start + size);
    return json({ files: page.map((item) => this.googleFile(item)), ...(start + size < found.length && { nextPageToken: String(start + size) }) });
  }

  private googleFile(item: Item): object {
    return {
      id: item.id, name: item.name, mimeType: item.kind === 'folder' ? GOOGLE_FOLDER : item.native ?? 'application/octet-stream',
      modifiedTime: new Date(item.modified).toISOString(), trashed: item.trashed, ownedByMe: !this.foreign(item),
      ...(item.kind === 'file' && item.native === undefined && { size: String(item.bytes.length) }),
      capabilities: { canAddChildren: item.kind === 'folder' && !this.locked(item), canEdit: !this.locked(item) },
    };
  }

  // Microsoft Graph's v1.0, for the user's drive

  private async graph(request: Request, url: URL): Promise<Response> {
    const base = new URL(this.roots.graph).pathname;
    const path = decodeURIComponent(url.pathname.slice(base.length));
    const notFound = () => json({ error: { code: 'itemNotFound', message: 'The resource could not be found.' } }, 404);
    const live = (id: string) => {
      const item = this.items.get(id);
      return item !== undefined && !this.binned(item) ? item : undefined;
    };
    if (path === '/special/approot' && request.method === 'GET') {
      return json(this.graphItem(this.appFolder()));
    }
    // items/{id}, items/{id}/children, items/{id}/content, items/{id}/createUploadSession, or the same after items/{parent}:/{name}:
    const match = /^\/items\/([^/:]+)(?::\/([^:]+):?)?(\/children|\/content|\/createUploadSession)?$/.exec(path);
    if (match === null) {
      return json({ error: { code: 'invalidRequest', message: `The fake has no ${request.method} ${path}` } }, 400);
    }
    const [, id, name, action] = match;
    const parent = live(id);
    if (parent === undefined) {
      return notFound();
    }
    const item = name === undefined ? parent : this.child(parent.id, name);
    if (action === '/children' && request.method === 'GET') {
      if (item === undefined || item.kind !== 'folder') {
        return notFound();
      }
      const all = this.children(item.id);
      const size = Math.min(Number(url.searchParams.get('$top') ?? 200), this.pageLimit);
      const start = Number(url.searchParams.get('$skiptoken') ?? 0);
      const next = new URL(url);
      next.searchParams.set('$skiptoken', String(start + size));
      return json({ value: all.slice(start, start + size).map((child) => this.graphItem(child)), ...(start + size < all.length && { '@odata.nextLink': next.href }) });
    }
    if (action === '/children' && request.method === 'POST') {
      const body = (await request.json()) as { name: string; folder?: object; '@microsoft.graph.conflictBehavior'?: string };
      if (this.child(parent.id, body.name) !== undefined) {
        return json({ error: { code: 'nameAlreadyExists', message: 'An item with the same name already exists under the parent' } }, 409);
      }
      return json(this.graphItem(this.add({ name: body.name, kind: 'folder', parent: parent.id })), 201);
    }
    if (action === '/content' && request.method === 'GET') {
      return item?.kind === 'file' ? new Response(item.bytes.slice()) : notFound();
    }
    if (action === '/content' && request.method === 'PUT') {
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (item?.kind === 'folder') {
        return name === undefined ? notFound() : json({ error: { code: 'nameAlreadyExists', message: 'A folder has that name' } }, 409);
      }
      // By id, the file itself, or by name in the folder
      const folder = name === undefined ? item!.parent! : parent.id;
      this.touch('write', folder, item?.name ?? name!);
      return json(this.graphItem(this.write(folder, item?.name ?? name!, bytes)), item === undefined ? 201 : 200);
    }
    if (action === '/createUploadSession' && request.method === 'POST') {
      const session = String(this.sessions.size + 1);
      this.sessions.set(session, { parent: name === undefined ? item!.parent : parent.id, name: item?.name ?? name, size: 0, chunks: [] });
      return json({ uploadUrl: `${this.roots.graphUploads}/${session}`, expirationDateTime: new Date(this.clock() + 3_600_000).toISOString() });
    }
    if (action === undefined && request.method === 'GET') {
      return item === undefined ? notFound() : json(this.graphItem(item));
    }
    if (action === undefined && request.method === 'DELETE' && name === undefined) {
      this.touch('remove', parent.parent!, parent.name);
      parent.trashed = true;
      return new Response(null, { status: 204 });
    }
    return json({ error: { code: 'invalidRequest', message: `The fake has no ${request.method} ${path}` } }, 400);
  }

  // A piece of an upload session, which carries its own authorization
  private async graphUpload(request: Request, url: URL): Promise<Response> {
    const session = this.sessions.get(url.pathname.split('/').pop()!);
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(request.headers.get('Content-Range') ?? '');
    if (session === undefined || range === null || request.method !== 'PUT') {
      return json({ error: { code: 'invalidRequest', message: 'No such upload, or no Content-Range' } }, 400);
    }
    const [, start, end, total] = range.map(Number);
    const received = session.chunks.reduce((n, chunk) => n + chunk.length, 0);
    const chunk = new Uint8Array(await request.arrayBuffer());
    if (start !== received || end - start + 1 !== chunk.length || ((end + 1) % (320 * 1024) !== 0 && end + 1 !== total)) {
      return json({ error: { code: 'invalidRange', message: `Expected the bytes from ${received}, in multiples of 320 KiB` } }, 416);
    }
    session.chunks.push(chunk);
    if (end + 1 < total) {
      return json({ nextExpectedRanges: [`${end + 1}-`] }, 202);
    }
    const bytes = new Uint8Array(total);
    session.chunks.reduce((at, piece) => (bytes.set(piece, at), at + piece.length), 0);
    this.touch('write', session.parent!, session.name!);
    const there = this.child(session.parent!, session.name!);
    return json(this.graphItem(this.write(session.parent!, session.name!, bytes)), there === undefined ? 201 : 200);
  }

  private graphItem(item: Item): object {
    return {
      id: item.id, name: item.name, lastModifiedDateTime: new Date(item.modified).toISOString(),
      ...(item.kind === 'folder' ? { size: 0, folder: { childCount: this.children(item.id).length } } : { size: item.bytes.length, file: { mimeType: 'application/octet-stream' } }),
    };
  }

  // Dropbox's v2, in the app's folder

  private async dropbox(request: Request, url: URL): Promise<Response> {
    const endpoint = url.href.startsWith(this.roots.dropbox.content) ? url.href.slice(this.roots.dropbox.content.length) : url.href.slice(this.roots.dropbox.api.length);
    const conflict = (summary: string) => json({ error_summary: `${summary}/..`, error: { '.tag': summary.split('/')[0] } }, 409);
    const header = request.headers.get('Dropbox-API-Arg');
    if (header !== null && !/^[\x20-\x7e]*$/.test(header)) {
      return new Response('Error in call to API function: Dropbox-API-Arg must be ASCII', { status: 400 });
    }
    const args = (header !== null ? JSON.parse(header) : request.method === 'POST' && endpoint !== '/files/upload' ? await request.json() : {}) as Record<string, unknown>;
    const lookup = (path: string) => this.dropboxLookup(path);
    switch (endpoint) {
      case '/files/get_metadata': {
        const item = lookup(args.path as string);
        return item === undefined || item.id === this.root ? conflict('path/not_found') : json(this.dropboxEntry(item));
      }
      case '/files/list_folder': {
        const item = lookup(args.path as string);
        if (item === undefined || item.kind !== 'folder') {
          return conflict('path/not_found');
        }
        return this.dropboxPage(item.id, 0, Math.min(Number(args.limit ?? 2000), this.pageLimit));
      }
      case '/files/list_folder/continue': {
        const [id, start, limit] = JSON.parse(args.cursor as string) as [string, number, number];
        return this.dropboxPage(id, start, limit);
      }
      case '/files/download': {
        const item = lookup(args.path as string);
        if (item === undefined || item.kind !== 'file') {
          return conflict('path/not_found');
        }
        return new Response(item.bytes.slice(), { headers: { 'Dropbox-API-Result': JSON.stringify(this.dropboxEntry(item)).replace(/[\u007f-￿]/g, '?') } });
      }
      case '/files/upload': {
        const path = args.path as string;
        const slash = path.lastIndexOf('/');
        const parent = slash === 0 ? this.items.get(this.root) : lookup(path.slice(0, slash));
        const name = path.slice(slash + 1);
        if (parent === undefined) {
          return conflict('path/not_found');
        }
        if (this.locked(parent)) {
          return conflict('path/no_write_permission');
        }
        if (this.child(parent.id, name)?.kind === 'folder') {
          return conflict('path/conflict/folder');
        }
        this.touch('write', parent.id, name);
        return json(this.dropboxEntry(this.write(parent.id, name, new Uint8Array(await request.arrayBuffer()))));
      }
      case '/files/create_folder_v2': {
        const path = args.path as string;
        const slash = path.lastIndexOf('/');
        const parent = slash === 0 ? this.items.get(this.root) : lookup(path.slice(0, slash));
        const name = path.slice(slash + 1);
        if (parent === undefined) {
          return conflict('path/not_found');
        }
        if (this.locked(parent)) {
          return conflict('path/no_write_permission');
        }
        if (this.child(parent.id, name) !== undefined) {
          return conflict('path/conflict/folder');
        }
        return json({ metadata: this.dropboxEntry(this.add({ name, kind: 'folder', parent: parent.id })) });
      }
      case '/files/delete_v2': {
        const item = lookup(args.path as string);
        if (item === undefined || item.id === this.root) {
          return conflict('path_lookup/not_found');
        }
        if (this.locked(item)) {
          return conflict('path_write/no_write_permission');
        }
        this.touch('remove', item.parent!, item.name);
        item.trashed = true;
        return json({ metadata: this.dropboxEntry(item) });
      }
    }
    return new Response(`Unknown API function: ${endpoint}`, { status: 400 });
  }

  // An item by Dropbox's path, '' for the app's folder, or by its id
  private dropboxLookup(path: string): Item | undefined {
    if (path.startsWith('id:')) {
      const item = this.items.get(path);
      return item !== undefined && !this.binned(item) ? item : undefined;
    }
    let at: Item | undefined = this.items.get(this.root);
    for (const part of path.split('/').slice(1)) {
      at = at && this.child(at.id, part);
    }
    return at;
  }

  private dropboxPage(id: string, start: number, limit: number): Response {
    const all = this.children(id);
    const has_more = start + limit < all.length;
    return json({ entries: all.slice(start, start + limit).map((item) => this.dropboxEntry(item)), cursor: JSON.stringify([id, start + limit, limit]), has_more });
  }

  private dropboxPath(item: Item): string {
    const parts: string[] = [];
    for (let at: Item | undefined = item; at !== undefined && at.id !== this.root; at = at.parent === undefined ? undefined : this.items.get(at.parent)) {
      parts.unshift(at.name);
    }
    return `/${parts.join('/')}`;
  }

  private dropboxEntry(item: Item): object {
    const path = this.dropboxPath(item);
    // Dropbox's times are to the second
    const time = new Date(item.modified).toISOString().replace(/\.\d{3}Z$/, 'Z');
    return {
      '.tag': item.kind, name: item.name, id: item.id, path_lower: path.toLowerCase(), path_display: path,
      ...(item.kind === 'file' && { client_modified: time, server_modified: time, size: item.bytes.length, rev: `0${item.modified.toString(16)}` }),
      ...(this.foreign(item) && { sharing_info: { read_only: this.locked(item), parent_shared_folder_id: '1' } }),
    };
  }
}

/** A folder in a fake drive, with the methods of a folder in memory, and the folder's reference the app keeps. */
export class FakeDriveFolder {
  readonly drive: FakeDrive;
  readonly id: string;
  private readonly log: string[] = [];
  /** Sees each of the app's writes and removals in the folder before it happens, and fails it, as the drive failing, by throwing. */
  before?: (change: 'write' | 'remove', path: string) => void;
  /** Whether what's put in it by hand is hidden from Google's drive.file, as in a folder shared with the user. */
  readonly hidden: boolean;
  private bin?: boolean;

  constructor(drive: FakeDrive, id: string, hidden = false) {
    this.drive = drive;
    this.id = id;
    this.hidden = hidden;
    drive.folders.add(this);
  }

  /** What the app keeps of the folder. */
  get ref(): DriveFolderRef {
    return { drive: this.drive.provider, id: this.id, name: this.name };
  }

  get name(): string {
    return this.drive.item(this.id)!.name;
  }

  /** The app's writes and removals, as `write <path>` and `remove <path>`, which `take` empties. */
  take(): string[] {
    return this.log.splice(0);
  }

  /** Moves the folder to the drive's bin, so the app can't find it. */
  detach(): void {
    this.bin = this.drive.item(this.id)!.trashed;
    this.drive.item(this.id)!.trashed = true;
  }

  /** Restores it from the bin. */
  attach(): void {
    this.drive.item(this.id)!.trashed = this.bin ?? false;
  }

  /** What the app may do: `granted` while the user is signed in to the drive, and `prompt` once they aren't. */
  set permission(permission: PermissionState) {
    this.drive.allow(permission === 'granted');
  }

  /** Every file, by path, in path order. */
  files(): Map<string, Uint8Array> {
    const files = new Map<string, Uint8Array>();
    const walk = (id: string, prefix: string) => {
      for (const item of this.drive.children(id)) {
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
      for (const item of this.drive.children(id).filter(({ kind }) => kind === 'folder')) {
        folders.push(`${prefix}${item.name}`);
        walk(item.id, `${prefix}${item.name}/`);
      }
    };
    walk(this.id, '');
    return folders.sort();
  }

  text(path: string): string | undefined {
    const bytes = this.files().get(path);
    return bytes && new TextDecoder().decode(bytes);
  }

  json(path: string): unknown {
    const text = this.text(path);
    return text === undefined ? undefined : JSON.parse(text);
  }

  time(path: string): number | undefined {
    const item = this.find(path);
    return item?.kind === 'file' ? item.modified : undefined;
  }

  /** Writes a file by hand, making its folders, as another device would. */
  put(path: string, contents: string | Uint8Array, lastModified = this.drive.clock()): void {
    const parts = path.split('/');
    const name = parts.pop()!;
    let parent = this.id;
    for (const part of parts) {
      parent = (this.drive.child(parent, part) ?? this.drive.add({ name: part, kind: 'folder', parent }, this.hidden)).id;
    }
    const there = this.drive.child(parent, name);
    const bytes = typeof contents === 'string' ? new TextEncoder().encode(contents) : contents;
    if (there?.kind === 'file') {
      there.bytes = bytes;
      there.modified = lastModified;
    } else {
      this.drive.add({ name, kind: 'file', parent, bytes, modified: lastModified }, this.hidden);
    }
  }

  edit(path: string, change: (json: Record<string, unknown>) => void): void {
    const json = this.json(path) as Record<string, unknown>;
    change(json);
    this.put(path, `${JSON.stringify(json, null, 2)}\n`);
  }

  /** Removes a file or folder by hand, to the bin. */
  remove(path: string): void {
    const item = this.find(path);
    if (item !== undefined) {
      item.trashed = true;
    }
  }

  /** The app wrote or removed `name` in the folder `parent`: logged, when it's in this folder. */
  touched(change: 'write' | 'remove', parent: string, name: string): void {
    const prefix = this.pathOf(parent);
    if (prefix === undefined) {
      return;
    }
    const path = `${prefix}${name}`;
    if (this.before !== undefined) {
      try {
        this.before(change, path);
      } catch (err) {
        throw json({ error: { code: 503, message: err instanceof Error ? err.message : String(err) } }, 503);
      }
    }
    this.log.push(`${change} ${path}`);
  }

  // A folder's path from this one, ending in a slash, or undefined when it's elsewhere
  private pathOf(id: string): string | undefined {
    const parts: string[] = [];
    for (let at = this.drive.item(id); at !== undefined; at = at.parent === undefined ? undefined : this.drive.item(at.parent)) {
      if (at.id === this.id) {
        return parts.map((part) => `${part}/`).join('');
      }
      parts.unshift(at.name);
    }
    return undefined;
  }

  private find(path: string) {
    let at = this.drive.item(this.id);
    for (const part of path.split('/')) {
      at = at && this.drive.child(at.id, part);
    }
    return at;
  }
}

// A multipart/related upload's two parts: its metadata, as JSON, and its media
async function multipart(request: Request): Promise<{ metadata: unknown; media: Uint8Array }> {
  const boundary = /boundary=([^;]+)/.exec(request.headers.get('Content-Type') ?? '')?.[1];
  if (boundary === undefined) {
    throw json({ error: { code: 400, message: 'No boundary' } }, 400);
  }
  const body = new Uint8Array(await request.arrayBuffer());
  // One character a byte: TextDecoder's latin1 is windows-1252, which changes bytes 0x80 to 0x9f
  const text = Array.from(body, (byte) => String.fromCharCode(byte)).join('');
  const parts = text.split(`--${boundary}`).slice(1, -1);
  const [meta, media] = parts.map((part) => {
    const start = part.indexOf('\r\n\r\n') + 4;
    return part.slice(start, part.length - 2);
  });
  return { metadata: JSON.parse(new TextDecoder().decode(latin1(meta))), media: latin1(media) };
}

const latin1 = (text: string): Uint8Array => Uint8Array.from(text, (char) => char.charCodeAt(0));

// The folder a new file's upload names in its metadata, a multipart upload's first part, or a resumable one's body
function parentOf(body: string): string | undefined {
  const metadata = /\{.*?\}/s.exec(body)?.[0];
  try {
    return metadata === undefined ? undefined : (JSON.parse(metadata) as { parents?: string[] }).parents?.[0];
  } catch {
    return undefined;
  }
}
