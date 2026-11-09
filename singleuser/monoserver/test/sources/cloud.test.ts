// Cloud sources: folders in the fake drives (drive-fakes.ts) added beside the workspace
// through the Sources methods, as backend-worker calls them. An author's workspace, kept in a
// folder in the drive, writes the folder, as the app does. A folder the user may change is added
// read-write and syncs both ways, and one they may only view read-only, which writes nothing there;
// each read finds the access again, as the drive says; another browser of theirs opens the
// same folder from the record once they sign in there; the status says when the sign-in goes; and a removed one takes what the
// browser kept of it, its working copy and device store, and leaves the folder. A folder shared with the user is someone
// else's: it can't be read-write, and says why; it's untrusted, read at the version the user
// reviewed, and a newer one is reviewed file by file before the app reads it.

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { LIST_SOURCES, type DagboardSource } from '@microquant/contracts/bundles';
import { Code, type RpcError } from '@microquant/contracts/rpc';
import {
  NOT_A_WORKSPACE, READ_ONLY_SOURCE, SOURCES_ADD, SOURCES_APPLY_UPDATE, SOURCES_COPY_DAGBOARD, SOURCES_LIST, SOURCES_PREVIEW, SOURCES_REMOVE, SOURCES_REVIEW_UPDATE,
  SOURCES_UPDATE,
  UNTRUSTED_SOURCE, type ListSourcesResponse, type Source, type SourceUpdateReview,
} from '@microquant/contracts/sources';
import { DRIVE_NAMES, STORAGE_SHARE, STORAGE_USE_DRIVE, type DriveProvider } from '@microquant/contracts/storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRouter } from '../../src/router.ts';
import { EDIT_RIGHT_FOR, readRecords, writeRecords } from '../../src/sources/index.ts';
import { Drives } from '../../src/store/drive/index.ts';
import { ObjectStore, SYNC_AFTER_COMMIT, SYNC_EVERY } from '../../src/store/index.ts';
import { DAGBOARD, dagboardUsing, saveSettings, searchMetadata, type Workspace } from '../bundles/fixtures.ts';
import { FakeDrive, type FakeDriveFolder } from '../store/drive-fakes.ts';
import { Clock, ManualTimers } from '../store/folder-fakes.ts';
import { device, tab, type Tab } from '../store/folder-fixtures.ts';

const CONTEXT = { metadata: {}, signal: new AbortController().signal };
const LIBRARY = 'rates';
const LOCK = '.dagboard/lock.json';

let clock: Clock;
const closing: (() => void)[] = [];
beforeEach(() => {
  clock = new Clock();
});
afterEach(() => {
  vi.restoreAllMocks();
  closing.splice(0).forEach((close) => close());
});

const errorOf = (call: Promise<unknown>): Promise<RpcError> =>
  call.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e as RpcError);

const infoOf = (err: RpcError) => (err.details as { reason: string; metadata: Record<string, string> }[])[0];

const save = (ws: Workspace, id: string, tabName: string) =>
  ws.store.save({ type: DAGBOARD, id, object: { ...dagboardUsing(), tabs: [{ name: tabName }] }, searchMetadata: searchMetadata(id) });

/** The author's workspace, kept in `folder` in the drive, with the library `rates` and the dagboard Prices, as the app writes them. */
async function authored(drive: FakeDrive, folder: FakeDriveFolder): Promise<Tab> {
  const author = tab(device(), clock, { drives: drive.drives() });
  closing.push(() => author.store.close());
  await saveSettings(author, { userSettings: { siteAppearance: { styles: { workspaceLibrary: LIBRARY } } } });
  await save(author, 'Prices', 'Main');
  await author.useDrive(folder.ref);
  return author;
}

interface User {
  call(method: string, body?: unknown): Promise<unknown>;
  store: ObjectStore;
  timers: ManualTimers;
  drives: Drives;
  indexedDB: IDBFactory;
}

/** The user's app, in a browser of its own, with the drive's token the window gave, unless `signedIn` is false. */
function user(drive: FakeDrive, { signedIn = true, indexedDB = new IDBFactory() }: { signedIn?: boolean; indexedDB?: IDBFactory } = {}): User {
  const store = new ObjectStore({ indexedDB, persist: async () => true });
  const timers = new ManualTimers();
  const drives = signedIn ? drive.drives() : new Drives({ fetch: drive.fetch, google: drive.roots.google, graph: drive.roots.graph, dropbox: drive.roots.dropbox });
  const router = createRouter({ store, folder: { indexedDB, timers, observe: null, onError: () => {}, drives } });
  closing.push(() => store.close());
  return { call: (method, body = {}) => router.unary(method, body, CONTEXT), store, timers, drives, indexedDB };
}

// The names of the databases the browser keeps, the workspace's and the sources'
const databases = async (u: User) => (await u.indexedDB.databases()).map(({ name }) => name).sort();

const bucket = (name: string) => ({ org: '_root', name, objectType: DAGBOARD });
const add = (u: User, request: object) => u.call(SOURCES_ADD, { kind: 'cloud', ...request }) as Promise<Source>;
const list = async (u: User) => ((await u.call(SOURCES_LIST)) as ListSourcesResponse).sources;
// The names of a dagboard's tabs, in a source
const tabsOf = async (u: User, source: string, id: string) =>
  ((await u.call('mq.object_store.SimpleObjectStore/GetObject', { objectRef: { bucket: bucket(source), ref: { objectId: id } } })) as {
    object: { tabs: { name: string }[] };
  }).object.tabs.map(({ name }) => name);
const put = (u: User, source: string, id: string, tabName: string) =>
  u.call('mq.object_store.SimpleObjectStore/PutObject', { bucket: bucket(source), objectId: id, object: { ...dagboardUsing(), tabs: [{ name: tabName }] } });

describe.each(['google-drive', 'onedrive', 'dropbox'] as DriveProvider[])('a cloud source in %s', (provider) => {
  it("is a folder in the app's folder, added read-write where the user may change it, which syncs both ways", async () => {
    const drive = new FakeDrive(provider, { clock: clock.ms });
    const folder = drive.folder('rates');
    const author = await authored(drive, folder);
    const u = user(drive);

    expect(await add(u, { drive: folder.ref })).toMatchObject({
      namespace: LIBRARY, kind: 'cloud', title: 'rates', access: 'read-write', library: LIBRARY, published: false,
      location: `rates in ${DRIVE_NAMES[provider]}`, status: { writable: true, lastRead: expect.any(String) },
    });
    expect(await tabsOf(u, LIBRARY, 'Prices')).toEqual(['Main']);
    expect(folder.take()).toEqual(expect.arrayContaining(['write dagboards/Prices.dgb']));
    // Share gives its dagboard's link as the drive's folder's, as for the workspace kept there
    expect(await u.call(STORAGE_SHARE, { dagboard: 'Prices', bucket: LIBRARY })).toEqual({
      where: 'drive', drive: provider, id: folder.ref.id, folder: 'rates', access: 'granted', saved: true,
    });
    folder.take();

    // The app's writes reach the folder a second after them
    await put(u, LIBRARY, 'Rates', 'Rates');
    u.timers.advance(SYNC_AFTER_COMMIT);
    await vi.waitFor(() => expect(folder.paths()).toContain('dagboards/Rates.dgb'));
    expect(folder.take()).toContain('write dagboards/Rates.dgb');

    // And the author's come in at the next sync
    clock.tick();
    await save(author, 'Prices', 'Changed');
    await author.driver.sync();
    u.timers.advance(SYNC_EVERY);
    await vi.waitFor(async () => expect(await tabsOf(u, LIBRARY, 'Prices')).toEqual(['Changed']));
  });
});

describe('a cloud source', () => {
  it("added read-only where the user may only view it, brings the changes in and writes nothing there, until the drive lets the user change it", async () => {
    const drive = new FakeDrive('google-drive', { clock: clock.ms });
    const folder = drive.folder('rates');
    const author = await authored(drive, folder);
    folder.take();
    drive.item(folder.id)!.viewOnly = true;
    const u = user(drive);

    expect(await add(u, { drive: folder.ref })).toMatchObject({ access: 'read-only', status: { writable: false } });
    // The owner lets the user change it again, which the app takes the drive's word on only after a while
    drive.item(folder.id)!.viewOnly = false;
    clock.tick();
    await save(author, 'Prices', 'Changed');
    await author.driver.sync();
    folder.take();
    // A read-write source's sync would write the lock again
    folder.remove(LOCK);
    u.timers.advance(SYNC_EVERY);
    await vi.waitFor(async () => expect(await tabsOf(u, LIBRARY, 'Prices')).toEqual(['Changed']));
    await expect(errorOf(put(u, LIBRARY, 'Rates', 'Rates'))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(folder.take()).toEqual([]);
    expect(folder.paths()).not.toContain(LOCK);

    // Read again, it's read-write, kept so, and syncs both ways
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + EDIT_RIGHT_FOR);
    expect((await list(u))[1]).toMatchObject({ access: 'read-write', status: { writable: true } });
    await put(u, LIBRARY, 'Rates', 'Rates');
    expect((await readRecords(u.store))[0]?.access).toBe('read-write');
    u.timers.advance(SYNC_AFTER_COMMIT);
    // The sync writes the dagboard and then the lock, so it's done once both are there
    await vi.waitFor(() => expect(folder.paths()).toEqual(expect.arrayContaining(['dagboards/Rates.dgb', LOCK])));
  });

  it('turns read-write as it is read where the user turned it read-only with the switch of an earlier release', async () => {
    const drive = new FakeDrive('google-drive', { clock: clock.ms });
    const folder = drive.folder('rates');
    await authored(drive, folder);
    const u = user(drive);
    await add(u, { drive: folder.ref });
    expect(await u.call(SOURCES_UPDATE, { namespace: LIBRARY, access: 'read-only' })).toMatchObject({ access: 'read-write', status: { writable: true } });
    await vi.waitFor(async () => expect((await readRecords(u.store))[0]?.access).toBe('read-write'));
  });

  it("refuses a request that names no drive's folder, until the user signs in, and a folder that isn't a workspace's", async () => {
    const drive = new FakeDrive('dropbox', { clock: clock.ms });
    const folder = drive.folder('rates');
    await authored(drive, folder);
    const empty = drive.folder('empty');
    folder.put('notes.txt', 'Not a folder');
    const notes = drive.child(folder.id, 'notes.txt')!;
    const out = user(drive, { signedIn: false });
    const u = user(drive);

    await expect(errorOf(add(u, {}))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(errorOf(add(u, { drive: { drive: 'box', id: folder.id, name: 'rates' } }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(errorOf(add(out, { drive: folder.ref }))).resolves.toMatchObject({ code: Code.UNAUTHENTICATED, message: 'Sign in to Dropbox to add a folder there' });
    await expect(errorOf(add(u, { drive: { ...folder.ref, id: 'id:gone' } }))).resolves.toMatchObject({ code: Code.NOT_FOUND });
    await expect(errorOf(add(u, { drive: { ...folder.ref, id: notes.id } }))).resolves.toMatchObject({
      code: Code.FAILED_PRECONDITION, message: "notes.txt in Dropbox isn't a folder: a source is a folder that holds a workspace as the app writes it",
    });
    await expect(errorOf(add(u, { drive: empty.ref }))).resolves.toMatchObject({
      code: Code.FAILED_PRECONDITION, message: "This folder isn't a dagboard workspace: empty in Dropbox is empty",
      details: [expect.objectContaining({ reason: NOT_A_WORKSPACE, metadata: { source: 'empty in Dropbox' } })],
    });
    // A folder of plain Python code, and a workspace's folder without the pyproject.toml that names its library
    const code = drive.folder('code');
    code.put('pyproject.toml', '[project]\nname = "fx"\n');
    code.put('fx.py', 'def convert(x):\n    return x\n');
    await expect(errorOf(add(u, { drive: code.ref }))).resolves.toMatchObject({
      code: Code.FAILED_PRECONDITION, message: expect.stringMatching(/^This folder isn't a dagboard workspace: code in Dropbox has none of a workspace's files/),
    });
    const unnamed = drive.folder('unnamed');
    unnamed.put('dagboards/FX.dgb', '{"name": "FX", "nodes": {}}\n');
    await expect(errorOf(add(u, { drive: unnamed.ref }))).resolves.toMatchObject({
      code: Code.FAILED_PRECONDITION, message: expect.stringContaining('unnamed in Dropbox has no pyproject.toml'),
    });
    expect(await list(u)).toHaveLength(1);
  });

  it("refuses a folder that's a source already, or the workspace's, which two syncs would write, and keeping the workspace in a source's", async () => {
    const drive = new FakeDrive('dropbox', { clock: clock.ms });
    const folder = drive.folder('rates');
    await authored(drive, folder);
    const kept = drive.folder('kept');
    await authored(drive, kept);
    // The workspace on the folder's driver, which may keep it in a drive's folder
    const indexedDB = new IDBFactory();
    const router = createRouter({ folder: { indexedDB, timers: new ManualTimers(), observe: null, onError: () => {}, drives: drive.drives() } });
    const u = { call: (method: string, body: unknown = {}) => router.unary(method, body, CONTEXT) } as User;
    await add(u, { drive: folder.ref });

    await expect(errorOf(add(u, { drive: folder.ref }))).resolves.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "rates in Dropbox is the source rates already, so it can't be another source too",
    });
    await expect(errorOf(u.call(STORAGE_USE_DRIVE, { drive: 'dropbox', id: folder.id }))).resolves.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "rates is the source rates already, so the workspace can't be kept there too: remove the source first",
    });
    await u.call(STORAGE_USE_DRIVE, { drive: 'dropbox', id: kept.id });
    await expect(errorOf(add(u, { drive: kept.ref }))).resolves.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "The workspace is kept in kept in Dropbox already, so it can't be a source too",
    });
    expect(await list(u)).toHaveLength(2);
  });

  it('opens in another browser of the user, from its record, once they sign in to the drive there', async () => {
    const drive = new FakeDrive('onedrive', { clock: clock.ms });
    const folder = drive.folder('rates');
    await authored(drive, folder);
    const first = user(drive);
    await add(first, { drive: folder.ref });
    // The workspace's own folder brings the records to the other browser
    const other = user(drive, { signedIn: false });
    await writeRecords(other.store, await readRecords(first.store));

    expect((await list(other))[1]).toMatchObject({
      namespace: LIBRARY, kind: 'cloud', status: { writable: false, error: 'Sign in to OneDrive for the app to read rates', signIn: 'onedrive' },
    });
    // As the window's DriveToken gives it
    other.drives.setToken('onedrive', drive.token);
    expect((await list(other))[1].status).toEqual({ writable: true, lastRead: expect.any(String) });
    expect(await tabsOf(other, LIBRARY, 'Prices')).toEqual(['Main']);
  });

  it("says when the user signs out of the drive, and when the drive takes back the right to change the folder", async () => {
    const drive = new FakeDrive('google-drive', { clock: clock.ms });
    const folder = drive.folder('rates');
    await authored(drive, folder);
    const u = user(drive);
    await add(u, { drive: folder.ref });

    drive.allow(false);
    expect((await list(u))[1].status).toEqual({
      writable: false, lastRead: expect.any(String), error: 'Sign in to Google Drive for the app to read rates', signIn: 'google-drive',
    });
    drive.allow(true);
    expect((await list(u))[1].status).toEqual({ writable: true, lastRead: expect.any(String) });

    // The owner shares it with the user to view only: the app takes the drive's word for a while
    drive.item(folder.id)!.viewOnly = true;
    expect((await list(u))[1].status.writable).toBe(true);
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + EDIT_RIGHT_FOR);
    // Read again, it's read-only
    expect((await list(u))[1]).toMatchObject({ access: 'read-only', status: { writable: false, lastRead: expect.any(String) } });
    await expect(errorOf(put(u, LIBRARY, 'Rates', 'Rates'))).resolves.toMatchObject({
      code: Code.FAILED_PRECONDITION, message: 'rates is read-only: save a copy to a source the app may write to',
    });
    // Signed out, the app can't tell, so it stays as it was
    drive.allow(false);
    expect((await list(u))[1]).toMatchObject({ access: 'read-only', status: { writable: false, error: 'Sign in to Google Drive for the app to read rates' } });
  });
  it("takes its working copy and device store with it once removed, and leaves the folder and the workspace's database", async () => {
    const drive = new FakeDrive('dropbox', { clock: clock.ms });
    const folder = drive.folder('rates');
    await authored(drive, folder);
    const u = user(drive);
    await add(u, { drive: folder.ref });
    const { copy } = (await readRecords(u.store))[0]!.details as { copy: string };
    expect(await databases(u)).toEqual(['microquant', `microquant-source-${copy}`, `microquant-source-${copy}-device`]);

    await u.call(SOURCES_REMOVE, { namespace: LIBRARY });

    await vi.waitFor(async () => expect(await databases(u)).toEqual(['microquant']));
    expect(folder.paths()).toContain('dagboards/Prices.dgb');
  });
});

/** A folder someone shared with the user, holding what `own` holds, which the user picked in the drive's picker where it has one. */
function sharedCopy(drive: FakeDrive, own: FakeDriveFolder, options: { viewOnly?: boolean } = {}): FakeDriveFolder {
  const shared = drive.shared('ada', options);
  own.files().forEach((bytes, path) => shared.put(path, bytes));
  drive.pick(shared.id);
  return shared;
}

describe('a cloud source someone else made', () => {
  it.each(['google-drive', 'dropbox'] as DriveProvider[])(
    'in a folder shared with the user to view only in %s, is untrusted and read-only, says why, and writes nothing there',
    async (provider) => {
      const drive = new FakeDrive(provider, { clock: clock.ms });
      const own = drive.folder('rates');
      await authored(drive, own);
      const shared = sharedCopy(drive, own, { viewOnly: true });
      shared.take();
      const u = user(drive);

      const refused = await errorOf(add(u, { drive: shared.ref, access: 'read-write' }));
      expect(refused).toMatchObject({
        code: Code.FAILED_PRECONDITION, message: `You may only view ada in ${DRIVE_NAMES[provider]}, so it can be added read-only only`,
      });
      expect(infoOf(refused)).toMatchObject({ reason: READ_ONLY_SOURCE });
      expect(await add(u, { drive: shared.ref })).toMatchObject({
        namespace: LIBRARY, title: 'ada', access: 'read-only', untrusted: true,
        status: { writable: false, lastRead: expect.any(String), version: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) },
      });
      expect(await tabsOf(u, LIBRARY, 'Prices')).toEqual(['Main']);

      await expect(errorOf(put(u, LIBRARY, 'Rates', 'Rates'))).resolves.toMatchObject({
        code: Code.FAILED_PRECONDITION, message: 'ada is read-only: save a copy to a source the app may write to',
      });
      await expect(errorOf(u.call(SOURCES_UPDATE, { namespace: LIBRARY, access: 'read-write' }))).resolves.toMatchObject({
        code: Code.FAILED_PRECONDITION, message: 'The app may not write to ada, so it stays read-only',
      });
      expect(shared.take().filter((request) => !request.startsWith('read'))).toEqual([]);
    },
  );

  it('that the user may change, is read-only all the same, and reads what changes there only once the user reviewed and applied it', async () => {
    const drive = new FakeDrive('google-drive', { clock: clock.ms });
    const own = drive.folder('rates');
    const author = await authored(drive, own);
    const shared = sharedCopy(drive, own);
    const u = user(drive);

    const refused = await errorOf(add(u, { drive: shared.ref, access: 'read-write' }));
    expect(refused.message).toBe("ada in Google Drive may be someone else's, so the app reads it as you reviewed it, and never writes there, so it can be added read-only only");
    const added = await add(u, { drive: shared.ref });
    expect(added).toMatchObject({ access: 'read-only', untrusted: true, status: { writable: false } });
    const first = added.status.version!;
    expect(await u.call(SOURCES_REVIEW_UPDATE, { namespace: LIBRARY })).toEqual({ namespace: LIBRARY, from: first, to: first, commits: [], files: [], skipped: [] });

    // The owner changes it: the app reads it as the user reviewed it, whatever the time
    clock.tick();
    await save(author, 'Prices', 'Changed');
    await author.driver.sync();
    shared.put('dagboards/Prices.dgb', own.files().get('dagboards/Prices.dgb')!);
    u.timers.advance(SYNC_EVERY);
    expect(await tabsOf(u, LIBRARY, 'Prices')).toEqual(['Main']);

    const review = await u.call(SOURCES_REVIEW_UPDATE, { namespace: LIBRARY }) as SourceUpdateReview;
    expect(review).toMatchObject({ namespace: LIBRARY, from: first, to: expect.not.stringMatching(first), commits: [], skipped: [] });
    expect(review.files).toEqual([{ path: 'dagboards/Prices.dgb', change: 'changed', diff: expect.stringContaining('+'), text: expect.stringContaining('Changed') }]);
    expect(await tabsOf(u, LIBRARY, 'Prices')).toEqual(['Main']);

    await expect(errorOf(u.call(SOURCES_APPLY_UPDATE, { namespace: LIBRARY, version: 'main' }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(await u.call(SOURCES_APPLY_UPDATE, { namespace: LIBRARY, version: review.to })).toMatchObject({ status: { version: review.to } });
    expect(await tabsOf(u, LIBRARY, 'Prices')).toEqual(['Changed']);
    expect(shared.take().filter((request) => !request.startsWith('read'))).toEqual([]);
  });

  it('is refused a copy out of it until the user trusts what it carries, and a dagboard copied records the folder it came from', async () => {
    const drive = new FakeDrive('dropbox', { clock: clock.ms });
    const own = drive.folder('rates');
    await authored(drive, own);
    const shared = sharedCopy(drive, own);
    const u = user(drive);
    await add(u, { drive: shared.ref });

    const copy = { from: LIBRARY, id: 'Prices', to: 'workspace' };
    expect(infoOf(await errorOf(u.call(SOURCES_COPY_DAGBOARD, copy)))).toMatchObject({ reason: UNTRUSTED_SOURCE, metadata: { source: LIBRARY } });
    expect(await u.call(SOURCES_COPY_DAGBOARD, { ...copy, trust: true })).toMatchObject({ id: 'Prices' });
    expect(await tabsOf(u, '_private', 'Prices')).toEqual(['Main']);
    const sources = await u.call(LIST_SOURCES) as DagboardSource[];
    expect(sources).toEqual([expect.objectContaining({ dagboard: 'Prices', origin: { kind: 'drive', drive: 'dropbox', id: shared.id, name: 'ada' } })]);
  });

  it('takes the bundle the browser kept of it with it once removed', async () => {
    const drive = new FakeDrive('google-drive', { clock: clock.ms });
    const own = drive.folder('rates');
    await authored(drive, own);
    const u = user(drive);
    await add(u, { drive: sharedCopy(drive, own).ref });
    expect(await tabsOf(u, LIBRARY, 'Prices')).toEqual(['Main']);
    expect(await databases(u)).toHaveLength(2);

    await u.call(SOURCES_REMOVE, { namespace: LIBRARY });

    await vi.waitFor(async () => expect(await databases(u)).toEqual(['microquant']));
  });

  it('opens in another browser from its record while the folder is as the user reviewed it, and else once they review what it holds now', async () => {
    const drive = new FakeDrive('google-drive', { clock: clock.ms });
    const own = drive.folder('rates');
    const author = await authored(drive, own);
    const shared = sharedCopy(drive, own);
    const first = user(drive);
    await add(first, { drive: shared.ref });

    const second = user(drive);
    await writeRecords(second.store, await readRecords(first.store));
    expect((await list(second))[1]).toMatchObject({ untrusted: true, status: { writable: false, lastRead: expect.any(String) } });
    expect(await tabsOf(second, LIBRARY, 'Prices')).toEqual(['Main']);

    // The folder changes: a third browser has nothing it may read until the user reviews it all
    clock.tick();
    await save(author, 'Prices', 'Changed');
    await author.driver.sync();
    shared.put('dagboards/Prices.dgb', own.files().get('dagboards/Prices.dgb')!);
    const third = user(drive);
    await writeRecords(third.store, await readRecords(first.store));
    expect((await list(third))[1].status).toMatchObject({ writable: false, error: "ada in Google Drive isn't as you reviewed it anymore: check it for updates to read it here" });
    const review = await third.call(SOURCES_REVIEW_UPDATE, { namespace: LIBRARY }) as SourceUpdateReview;
    expect(review.files.map(({ path, change }) => [path, change])).toEqual(expect.arrayContaining([['dagboards/Prices.dgb', 'added'], ['pyproject.toml', 'added']]));
    expect(review.files.every(({ change }) => change === 'added')).toBe(true);
    await third.call(SOURCES_APPLY_UPDATE, { namespace: LIBRARY, version: review.to });
    expect(await tabsOf(third, LIBRARY, 'Prices')).toEqual(['Changed']);

    // The second browser keeps the version it read, and opens it again without the drive
    drive.allow(false);
    const again = user(drive, { indexedDB: second.indexedDB });
    expect((await list(again))[1].status).toMatchObject({ writable: false, lastRead: expect.any(String) });
    expect(await tabsOf(again, LIBRARY, 'Prices')).toEqual(['Main']);
  });

  it("is previewed with what its R library's DESCRIPTION requires beside the app's R, and leaves the DESCRIPTION alone", async () => {
    const drive = new FakeDrive('google-drive', { clock: clock.ms });
    const folder = drive.folder('rates');
    await authored(drive, folder);
    folder.put('r/DESCRIPTION', 'Package: rrates\nVersion: 1.0\nImports: survival, dplyr\n');
    const u = user(drive);
    expect(await u.call(SOURCES_PREVIEW, { kind: 'cloud', drive: folder.ref })).toMatchObject({
      library: LIBRARY, differences: [{ kind: 'not-allowed', runtime: 'r', library: 'rrates', package: 'dplyr' }], blocked: true,
    });
    folder.take();
    expect(await add(u, { drive: folder.ref, acceptDifferences: true })).toMatchObject({ namespace: LIBRARY, access: 'read-write' });
    await put(u, LIBRARY, 'Rates', 'Rates');
    u.timers.advance(SYNC_AFTER_COMMIT);
    await vi.waitFor(() => expect(folder.paths()).toContain('dagboards/Rates.dgb'));
    expect(folder.paths()).toContain('r/DESCRIPTION');
    expect(folder.take().filter((change) => change.includes('r/DESCRIPTION'))).toEqual([]);
  });
});
