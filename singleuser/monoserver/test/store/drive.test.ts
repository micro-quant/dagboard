// The cloud drives, each over its fake (drive-fakes.ts): each drive's API, the app's
// folder, listings over pages, writes small and large, overwrites, folders and the bin, and the
// failures that stop a sync or skip a file; Google Drive's `drive.file`, its own documents, its
// 403s, its names that repeat and its names with a slash; Dropbox's names beyond ASCII; and a
// drive's folder under the folder's driver, with one listing per folder and no file read when
// nothing changed, the token it waits for, a token the drive refuses, and a drive that can't be
// reached. The folder's sync runs its own tests over each drive (folder.test.ts).

import { Code, RpcError } from '@microquant/contracts/rpc';
import { DRIVE_PROVIDERS, type DriveProvider } from '@microquant/contracts/storage';
import { beforeEach, describe, expect, it } from 'vitest';
import { APP_FOLDER, DriveError, Drives, driveFolder, type DriveApi } from '../../src/store/drive/index.ts';
import { DAGBOARD, dagboardUsing, searchMetadata, type Workspace } from '../bundles/fixtures.ts';
import { FakeDrive } from './drive-fakes.ts';
import { Clock } from './folder-fakes.ts';
import { device, tab } from './folder-fixtures.ts';

let clock: Clock;
beforeEach(() => {
  clock = new Clock();
});

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array) => new TextDecoder().decode(data);

async function rejection(promise: Promise<unknown>): Promise<RpcError> {
  const err = await promise.then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(RpcError);
  return err as RpcError;
}

const save = (ws: Workspace, id: string, tabName: string) =>
  ws.store.save({ type: DAGBOARD, id, object: { ...dagboardUsing(), tabs: [{ name: tabName }] }, searchMetadata: searchMetadata(id) });

describe.each(DRIVE_PROVIDERS)("%s's API", (provider: DriveProvider) => {
  let drive: FakeDrive;
  let drives: Drives;
  let api: DriveApi;
  beforeEach(() => {
    drive = new FakeDrive(provider, { clock: clock.ms, pageLimit: 2 });
    drives = drive.drives();
    api = drives.api(provider);
  });

  it("finds the app's folder, which Google Drive's API makes the first time only", async () => {
    const first = await api.appFolder();
    expect(first).toMatchObject({ name: APP_FOLDER, kind: 'folder' });
    expect((await api.appFolder()).id).toBe(first.id);
  });

  it('writes files, lists them over pages, reads them, writes over them and moves them to the bin', async () => {
    const folder = await api.makeFolder(await api.appFolder(), 'work');
    const one = await api.write(folder, 'a.txt', bytes('one'));
    expect(one).toMatchObject({ name: 'a.txt', kind: 'file', size: 3, modified: clock.ms(), readable: true });
    await api.write(folder, 'b.txt', bytes('two'));
    await api.write(folder, 'c.txt', bytes('three'));
    expect((await api.children(folder)).map(({ name }) => name).sort()).toEqual(['a.txt', 'b.txt', 'c.txt']);
    expect(text(await api.read(one))).toBe('one');

    clock.tick();
    const again = await api.write(folder, 'a.txt', bytes('uno!'), one);
    expect(again).toMatchObject({ id: one.id, size: 4, modified: clock.ms() });
    expect(text(await api.read(again))).toBe('uno!');

    await api.remove(again);
    expect((await rejection(api.item(again.id))).code).toBe(Code.NOT_FOUND);
    expect((await api.children(folder)).map(({ name }) => name).sort()).toEqual(['b.txt', 'c.txt']);
  });

  it('keeps every byte of a file, and a name beyond ASCII', async () => {
    const folder = await api.makeFolder(await api.appFolder(), 'work');
    const every = Uint8Array.from({ length: 256 }, (_, n) => n);
    const file = await api.write(folder, 'ｚ é.bin', every);
    expect(file).toMatchObject({ name: 'ｚ é.bin', size: 256 });
    expect([...(await api.read(file))]).toEqual([...every]);
  });

  it('answers a folder made twice with the one there, but in Google Drive, where names repeat', async () => {
    const root = await api.appFolder();
    const made = await api.makeFolder(root, 'work');
    const again = await api.makeFolder(root, provider === 'google-drive' ? 'other' : 'WORK');
    expect(again.id === made.id).toBe(provider !== 'google-drive');
  });

  it('writes a large file as the drive takes it: a resumable upload, pieces of an upload session, or one request', async () => {
    const folder = await api.appFolder();
    const large = new Uint8Array(11 * 1024 * 1024).map((_, i) => i % 251);
    drive.requests.length = 0;

    const written = await api.write(folder, 'large.bin', large);

    expect(written.size).toBe(large.length);
    const writes = drive.requests.filter((request) => !request.startsWith('GET'));
    expect(writes.length).toBe(provider === 'dropbox' ? 1 : provider === 'onedrive' ? 3 : 2);
    expect(Buffer.compare(await api.read(written), large)).toBe(0);
  });

  it('asks to sign in again once the drive refuses the token, and holds no token after', async () => {
    const folder = await api.appFolder();
    drive.token = 'token-2';

    const err = await rejection(api.children(folder));

    expect(err).toBeInstanceOf(DriveError);
    expect(err.code).toBe(Code.UNAUTHENTICATED);
    expect(drives.signedIn(provider)).toBe(false);
    const asked = drive.requests.length;
    expect((await rejection(api.children(folder))).code).toBe(Code.UNAUTHENTICATED);
    expect(drive.requests.length).toBe(asked);
    drives.setToken(provider, 'token-2');
    await expect(api.children(folder)).resolves.toEqual([]);
  });

  it("stops at a drive that's busy, takes no more requests for now, or can't be reached", async () => {
    const folder = await api.appFolder();
    drive.fail = () => new Response('busy', { status: 503 });
    const busy = await rejection(api.children(folder));
    expect([busy instanceof DriveError, busy.code]).toEqual([true, Code.UNAVAILABLE]);

    drive.fail = () => new Response('{}', { status: 429, headers: { 'Retry-After': '30' } });
    const limited = await rejection(api.children(folder));
    expect([limited instanceof DriveError, limited.code]).toEqual([true, Code.RESOURCE_EXHAUSTED]);
    expect(limited.message).toContain('It takes more in 30 seconds.');

    const offline = new Drives({ fetch: () => Promise.reject(new TypeError('Failed to fetch')) });
    offline.setToken(provider, 'token-1');
    const unreachable = await rejection(offline.api(provider).children(folder));
    expect([unreachable instanceof DriveError, unreachable.code, unreachable.message]).toEqual([
      true, Code.UNAVAILABLE, `The app couldn't reach ${{ 'google-drive': 'Google Drive', onedrive: 'OneDrive', dropbox: 'Dropbox' }[provider]}: Failed to fetch`,
    ]);
  });
});

describe('Google Drive', () => {
  let drive: FakeDrive;
  let api: DriveApi;
  beforeEach(() => {
    drive = new FakeDrive('google-drive', { clock: clock.ms });
    api = drive.drives().api('google-drive');
  });

  it('sees only the items the app made, or that the user opened with it, as drive.file allows', async () => {
    const root = await api.appFolder();
    const theirs = drive.add({ name: 'theirs.csv', kind: 'file', parent: root.id, bytes: bytes('x') }, true);
    expect(await api.children(root)).toEqual([]);
    expect((await rejection(api.item(theirs.id))).code).toBe(Code.NOT_FOUND);

    drive.open(theirs.id);

    expect((await api.children(root)).map(({ name }) => name)).toEqual(['theirs.csv']);
  });

  it("can't read Google's own documents, which it lists", async () => {
    const root = await api.appFolder();
    drive.add({ name: 'Notes', kind: 'file', parent: root.id, native: 'application/vnd.google-apps.document' });
    const [doc] = await api.children(root);
    expect(doc).toMatchObject({ name: 'Notes', readable: false, size: 0 });
    expect((await rejection(api.read(doc))).code).toBe(Code.FAILED_PRECONDITION);
    // And says so where the API refuses one
    expect((await rejection(api.read({ ...doc, readable: true }))).code).toBe(Code.FAILED_PRECONDITION);
  });

  it("reads its rate limits and a full drive from Google's 403s, which stop a sync", async () => {
    const root = await api.appFolder();
    for (const [reason, code] of [['userRateLimitExceeded', Code.RESOURCE_EXHAUSTED], ['storageQuotaExceeded', Code.RESOURCE_EXHAUSTED]] as const) {
      drive.fail = () => new Response(JSON.stringify({ error: { code: 403, message: reason, errors: [{ reason }] } }), { status: 403 });
      const err = await rejection(api.write(root, 'a.txt', bytes('a')));
      expect([err instanceof DriveError, err.code]).toEqual([true, code]);
    }
    drive.fail = () => new Response(JSON.stringify({ error: { code: 403, message: 'no', errors: [{ reason: 'insufficientFilePermissions' }] } }), { status: 403 });
    const refused = await rejection(api.write(root, 'a.txt', bytes('a')));
    expect([refused instanceof DriveError, refused.code]).toEqual([false, Code.PERMISSION_DENIED]);
  });

  it('takes the item changed last of two of the same name in a folder', async () => {
    const root = await api.appFolder();
    const work = drive.add({ name: 'work', kind: 'folder', parent: root.id });
    drive.add({ name: 'a.txt', kind: 'file', parent: work.id, bytes: bytes('older') });
    clock.tick();
    drive.add({ name: 'a.txt', kind: 'file', parent: work.id, bytes: bytes('newer') });
    const folder = driveFolder(api, { token: () => 'token-1', refused: () => {} }, work.id, 'work');

    const file = await (await folder.getFileHandle('a.txt')).getFile();

    expect(text(new Uint8Array(await file.arrayBuffer()))).toBe('newer');
  });
});

describe('Dropbox', () => {
  it('writes and reads names beyond ASCII, which its header escapes', async () => {
    const drive = new FakeDrive('dropbox', { clock: clock.ms });
    const api = drive.drives().api('dropbox');
    const root = await api.appFolder();
    const folder = await api.makeFolder(root, 'ｚ folder');

    const file = await api.write(folder, '\u{1F600} face.dgb', bytes('{}'));

    expect(file.path).toBe('/ｚ folder/\u{1F600} face.dgb');
    expect(text(await api.read(file))).toBe('{}');
  });
});

describe.each(['google-drive', 'dropbox'] as const)('a folder shared with the user to view only in %s', (provider) => {
  it("is read-only, with what it holds, and the drive refuses the app's writes there", async () => {
    const drive = new FakeDrive(provider, { clock: clock.ms });
    const shared = drive.shared('ada', { viewOnly: true });
    shared.put('a.txt', 'one');
    drive.pick(shared.id);
    const api = drive.drives().api(provider);

    const folder = await api.item(shared.id);
    expect(folder).toMatchObject({ name: 'ada', kind: 'folder', readOnly: true });
    const [file] = await api.children(folder);
    expect(file).toMatchObject({ name: 'a.txt', readOnly: true });
    expect((await rejection(api.write(folder, 'b.txt', bytes('two')))).code).toBe(Code.PERMISSION_DENIED);
    expect((await rejection(api.write(folder, 'a.txt', bytes('two'), file))).code).toBe(Code.PERMISSION_DENIED);
    expect((await rejection(api.remove(file))).code).toBe(Code.PERMISSION_DENIED);
    expect(text(await api.read(file))).toBe('one');
    expect(await api.item((await api.appFolder()).id)).not.toHaveProperty('readOnly');
  });

  it("says that a shared folder, and what it holds, may be someone else's, and that the user's own aren't", async () => {
    const drive = new FakeDrive(provider, { clock: clock.ms });
    const shared = drive.shared('ada');
    shared.put('a.txt', 'one');
    drive.pick(shared.id);
    const own = drive.folder('mine');
    const api = drive.drives().api(provider);

    const folder = await api.item(shared.id);
    expect(folder).toMatchObject({ name: 'ada', shared: true });
    expect(folder).not.toHaveProperty('readOnly');
    expect(await api.children(folder)).toEqual([expect.objectContaining({ name: 'a.txt', shared: true })]);
    expect(await api.item(own.id)).not.toHaveProperty('shared');
    expect(await api.item((await api.appFolder()).id)).not.toHaveProperty('shared');
  });
});

describe.each(DRIVE_PROVIDERS)("a folder in %s, under the folder's driver", (provider: DriveProvider) => {
  let drive: FakeDrive;
  beforeEach(() => {
    drive = new FakeDrive(provider, { clock: clock.ms });
  });

  it('lists each folder once a sync, and, when nothing changed, writes nothing and reads only the three files it compares by content', async () => {
    const a = tab(device(), clock, { drives: drive.drives() });
    await save(a, 'D1', 'one');
    await a.store.write({ data: [{ path: 'prices.csv', bytes: bytes('close\n1\n') }] });
    const folder = drive.folder();
    await a.useDrive(folder.ref);
    expect(folder.paths()).toContain('dagboards/D1.dgb');
    drive.requests.length = 0;
    clock.tick();

    expect(await a.driver.sync()).toMatchObject({ written: [], removed: [], imported: [], deleted: [] });

    const listings = drive.requests.filter((request) => /children|list_folder|files\?/.test(request));
    expect(listings.length).toBe(new Set(listings).size);
    // pyproject.toml, the lock and .gitignore
    expect(drive.requests.filter((request) => /alt=media|GET .*\/content|download/.test(request))).toHaveLength(3);
    expect(drive.requests.filter((request) => /upload|PATCH|PUT|DELETE|create_folder|delete_v2/.test(request))).toEqual([]);
  });

  it('gets no git history, which drive sync clients would corrupt', async () => {
    const a = tab(device(), clock, { drives: drive.drives() });
    await save(a, 'D1', 'one');
    const folder = drive.folder();
    await a.useDrive(folder.ref);
    await save(a, 'D1', 'two');
    clock.tick();
    await a.driver.sync();
    expect(folder.paths()).toContain('dagboards/D1.dgb');
    expect(folder.paths().filter((path) => path.startsWith('.git/'))).toEqual([]);
    expect(await a.driver.status()).not.toHaveProperty('history');
  });

  it('waits for a token: says so, refuses to start without one, and syncs as soon as the window gives one', async () => {
    const drives = new Drives({ fetch: drive.fetch });
    const a = tab(device(), clock, { drives });
    await save(a, 'D1', 'one');
    const folder = drive.folder();

    expect((await rejection(a.useDrive(folder.ref))).code).toBe(Code.PERMISSION_DENIED);
    expect(await a.driver.status()).toEqual({ location: 'browser' });
    drives.setToken(provider, 'token-1');
    await a.useDrive(folder.ref);
    drives.setToken(provider, undefined);
    await save(a, 'D1', 'two');
    clock.tick();
    expect(await a.driver.sync()).toBeUndefined();
    expect(await a.driver.status()).toMatchObject({ location: 'folder', folder: 'workspace', drive: provider, access: 'prompt' });

    drives.setToken(provider, 'token-1');
    a.timers.advance(0);
    await a.settled();

    expect((folder.json('dagboards/D1.dgb') as { dagboard: { tabs: { name: string }[] } }).dagboard.tabs[0].name).toBe('two');
    expect(await a.driver.status()).toMatchObject({ access: 'granted', lastSync: clock.now().toISOString() });
  });

  it('stops a sync once the drive refuses the token, asks to sign in again, and catches up with the next', async () => {
    const drives = drive.drives();
    const a = tab(device(), clock, { drives });
    await save(a, 'D1', 'one');
    const folder = drive.folder();
    await a.useDrive(folder.ref);
    await save(a, 'D1', 'two');
    drive.token = 'token-2';
    clock.tick();

    const err = await rejection(a.driver.sync());

    expect([err.code, err.message]).toEqual([Code.UNAUTHENTICATED, expect.stringMatching(/^Sign in to .* again to sync$/)]);
    expect(await a.driver.status()).toMatchObject({ access: 'prompt', skipped: 0 });
    drives.setToken(provider, 'token-2');
    expect(await a.driver.sync()).toMatchObject({ written: ['dagboards/D1.dgb'], skipped: [] });
  });

  it("stops a sync while the drive can't be reached, skipping nothing, and the next one finishes it", async () => {
    const a = tab(device(), clock, { drives: drive.drives() });
    await save(a, 'D1', 'one');
    const folder = drive.folder();
    await a.useDrive(folder.ref);
    await save(a, 'D1', 'two');
    await save(a, 'D2', 'new');
    let writes = 0;
    drive.fail = (request) => (request.method !== 'GET' && ++writes === 2 ? new Response('down', { status: 502 }) : undefined);
    clock.tick();

    expect((await rejection(a.driver.sync())).code).toBe(Code.UNAVAILABLE);

    drive.fail = undefined;
    clock.tick();
    expect(await a.driver.sync()).toMatchObject({ skipped: [] });
    expect(folder.paths()).toEqual(expect.arrayContaining(['dagboards/D1.dgb', 'dagboards/D2.dgb']));
    expect(await a.driver.sync()).toMatchObject({ written: [], imported: [] });
  });

  it("can't keep the workspace in a drive without the drives", async () => {
    const a = tab(device(), clock, { drives: undefined });
    expect((await rejection(a.useDrive(drive.folder().ref))).code).toBe(Code.FAILED_PRECONDITION);
  });
});

describe("names with a slash or a backslash in a folder in Google Drive, under the folder's driver", () => {
  it('are left alone: never imported, written beside, or a reason to refuse an export', async () => {
    const drive = new FakeDrive('google-drive', { clock: clock.ms });
    const a = tab(device(), clock, { drives: drive.drives() });
    await save(a, 'D1', 'one');
    await a.store.write({ data: [{ path: 'prices.csv', bytes: bytes('close\n1\n') }] });
    const folder = drive.folder();
    await a.useDrive(folder.ref);
    const data = drive.child(folder.ref.id, 'data')!;
    // Google Drive takes `/` and `\` in a name, which the folder's handles give as they are
    drive.add({ name: 'sales 2024/25.csv', kind: 'file', parent: data.id, bytes: bytes('theirs\n') });
    drive.add({ name: 'a\\b.csv', kind: 'file', parent: data.id, bytes: bytes('theirs\n') });
    clock.tick();

    expect(await a.driver.sync()).toMatchObject({ imported: [], removed: [], skipped: [] });
    expect([await a.store.dataFile('sales 2024/25.csv'), await a.store.dataFile('a\\b.csv')]).toEqual([undefined, undefined]);
    await expect(a.bundles.export()).resolves.toBeInstanceOf(Uint8Array);

    // A data file of the app's at the path the name reads as is its own, in a folder of its own
    await a.store.write({ data: [{ path: 'sales 2024/25.csv', bytes: bytes('mine\n') }] });
    clock.tick();
    await a.driver.sync();
    clock.tick();
    expect(await a.driver.sync()).toMatchObject({ written: [], imported: [] });
    expect(text((await a.store.dataFile('sales 2024/25.csv'))!)).toBe('mine\n');
    expect(drive.children(data.id).map(({ name, kind }) => `${kind} ${name}`).sort()).toEqual(['file a\\b.csv', 'file prices.csv', 'file sales 2024/25.csv', 'folder sales 2024']);
  });
});
