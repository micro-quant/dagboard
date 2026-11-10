// A subscriber's account as a drive, over the fake of the account service's storage
// (account-fakes.ts): its API, with the top folder as the app's folder, names as they are, the
// plan's refusals of a write with the service's message, which skip the file, and a token it
// refuses or a service out of reach, which stop a sync; the account only where the build offers
// accounts; and a folder there under the folder's driver, which a second browser syncs back, and
// which another account signed in on the same browser syncs as a first sync.

import { STORAGE_ROOT } from '@microquant/contracts/account-storage';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { beforeEach, describe, expect, it } from 'vitest';
import { accountOfToken } from '../../src/store/drive/account.ts';
import { DriveError, Drives, type DriveApi } from '../../src/store/drive/index.ts';
import { DAGBOARD, dagboardUsing, searchMetadata, type Workspace } from '../bundles/fixtures.ts';
import { FakeAccountStorage } from './account-fakes.ts';
import { Clock } from './folder-fakes.ts';
import { device, tab } from './folder-fixtures.ts';

let clock: Clock;
let storage: FakeAccountStorage;
let drives: Drives;
let api: DriveApi;
beforeEach(() => {
  clock = new Clock();
  storage = new FakeAccountStorage({ clock: clock.ms });
  drives = storage.drives();
  api = drives.api('dagboard');
});

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array) => new TextDecoder().decode(data);

async function rejection(promise: Promise<unknown>): Promise<RpcError> {
  const err = await promise.then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(RpcError);
  return err as RpcError;
}

// A Firebase ID token's shape, for the subscriber `sub`: only its claims are read
const idToken = (sub: string, issued = 1) =>
  ['e30', btoa(JSON.stringify({ sub, iat: issued })).replaceAll('=', ''), 'signature'].join('.');

const save = (ws: Workspace, id: string, tabName: string) =>
  ws.store.save({ type: DAGBOARD, id, object: { ...dagboardUsing(), tabs: [{ name: tabName }] }, searchMetadata: searchMetadata(id) });

describe("the account's API", () => {
  it('has the top folder as the app\'s folder, and writes, lists, reads, writes over and removes files and folders', async () => {
    const root = await api.appFolder();
    expect(root).toMatchObject({ id: STORAGE_ROOT, kind: 'folder' });
    const folder = await api.makeFolder(root, 'work');
    expect((await api.makeFolder(root, 'work')).id).toBe(folder.id);
    // Names compare as they are
    expect((await api.makeFolder(root, 'WORK')).id).not.toBe(folder.id);

    const one = await api.write(folder, 'a.dgb', bytes('one'));
    expect(one).toMatchObject({ name: 'a.dgb', kind: 'file', size: 3, modified: clock.ms(), readable: true });
    clock.tick();
    const over = await api.write(folder, 'a.dgb', bytes('three'), one);
    expect([over.id, over.size, over.modified]).toEqual([one.id, 5, clock.ms()]);
    expect(text(await api.read(over))).toBe('three');
    expect((await api.children(folder)).map(({ name }) => name)).toEqual(['a.dgb']);
    expect(await api.item(folder.id)).toMatchObject({ name: 'work', modified: clock.ms() });

    await api.remove(folder);
    expect((await rejection(api.item(folder.id))).code).toBe(Code.NOT_FOUND);
    expect((await api.children(root)).map(({ name }) => name)).toEqual(['WORK']);
    expect(storage.requests).toContain(`DELETE /v1/storage/item?id=${folder.id}`);
  });

  it("refuses a write over the plan's allowance, past its dagboards, with no storage or of a file too large with the service's message, which skips the file", async () => {
    const work = await api.makeFolder(await api.appFolder(), 'work');
    const folder = await api.makeFolder(work, 'dagboards');
    await api.write(folder, 'a.dgb', bytes('12345'));
    storage.allowedBytes = 8;
    storage.maxDagboards = 1;

    const over = await rejection(api.write(folder, 'b.csv', bytes('12345')));
    expect([over instanceof DriveError, over.code, over.message]).toEqual([false, Code.RESOURCE_EXHAUSTED, 'Your files use 5 of the 8 bytes your plan allows: delete some to keep more']);
    const dagboards = await rejection(api.write(folder, 'b.dgb', bytes('1')));
    expect([dagboards instanceof DriveError, dagboards.code, dagboards.message]).toEqual([false, Code.RESOURCE_EXHAUSTED, 'You keep the 1 dagboards your plan allows: delete one to keep another']);
    storage.maxFileBytes = 2;
    const large = await rejection(api.write(folder, 'c.csv', bytes('123')));
    expect([large instanceof DriveError, large.code]).toEqual([false, Code.FAILED_PRECONDITION]);
    storage.allowedBytes = 0;
    const none = await rejection(api.write(folder, 'd.csv', bytes('1')));
    expect([none instanceof DriveError, none.code, none.message]).toEqual([false, Code.RESOURCE_EXHAUSTED, "Your plan doesn't include storage on dagboard.ai's servers"]);

    // Reads still work
    expect((await api.children(folder)).map(({ name }) => name)).toEqual(['a.dgb']);
  });

  it('asks to sign in to the account again once the service refuses the token, and holds no token after', async () => {
    const root = await api.appFolder();
    storage.token = 'id-token-2';

    const err = await rejection(api.children(root));

    expect([err instanceof DriveError, err.code, err.message]).toEqual([true, Code.UNAUTHENTICATED, 'Sign in to your dagboard.ai account again to sync']);
    expect(drives.signedIn('dagboard')).toBe(false);
    drives.setToken('dagboard', 'id-token-2');
    await expect(api.children(root)).resolves.toEqual([]);
  });

  it("stops at a service that's down or out of reach, its messages starting as sentences do", async () => {
    const root = await api.appFolder();
    storage.fail = () => new Response('down', { status: 502, statusText: 'Bad Gateway' });
    const down = await rejection(api.children(root));
    expect([down instanceof DriveError, down.code, down.message]).toEqual([true, Code.UNAVAILABLE, 'Your dagboard.ai account answered 502 Bad Gateway for the folder ""']);

    const offline = new Drives({ fetch: () => Promise.reject(new TypeError('Failed to fetch')), account: storage.service });
    offline.setToken('dagboard', 'id-token-1');
    const unreachable = await rejection(offline.api('dagboard').children(root));
    expect([unreachable instanceof DriveError, unreachable.message]).toEqual([true, "The app couldn't reach your dagboard.ai account: Failed to fetch"]);
  });

  it('is there only where the build offers accounts', () => {
    const none = new Drives({ fetch: storage.fetch });
    expect([none.has('dagboard'), none.has('onedrive')]).toEqual([false, true]);
    expect(() => none.api('dagboard')).toThrow("This app can't keep the workspace in your dagboard.ai account");
    expect(none.open({ drive: 'dagboard', id: 'x', name: 'x' })).toBeUndefined();
  });
});

describe("a folder in the account, under the folder's driver", () => {
  it('keeps the workspace there, and a second browser brings it in', async () => {
    const a = tab(device(), clock, { drives });
    await save(a, 'D1', 'one');
    const folder = storage.folder('Team');
    await a.useDrive(folder.ref);
    expect(folder.paths()).toEqual(expect.arrayContaining(['dagboards/D1.dgb', 'pyproject.toml']));
    expect(await a.driver.status()).toMatchObject({ location: 'folder', folder: 'Team', drive: 'dagboard', access: 'granted' });

    const b = tab(device(), clock, { drives: storage.drives() });
    await b.useDrive(folder.ref);
    expect((await b.store.list(DAGBOARD)).map(({ id }) => id)).toEqual(['D1']);
  });

  it("skips a file the plan refuses, finishing the sync, and brings in what the other browser wrote", async () => {
    const a = tab(device(), clock, { drives });
    await save(a, 'D1', 'one');
    const folder = storage.folder();
    await a.useDrive(folder.ref);
    const b = tab(device(), clock, { drives: storage.drives() });
    await b.useDrive(folder.ref);
    storage.maxDagboards = 1;
    await save(a, 'D2', 'two');
    await save(b, 'D1', 'changed');
    clock.tick();
    expect(await b.driver.sync()).toMatchObject({ written: ['dagboards/D1.dgb'] });
    clock.tick();

    const report = await a.driver.sync();

    expect(report).toMatchObject({ skipped: ['dagboards/D2.dgb'], imported: expect.arrayContaining(['dagboards/D1.dgb']) });
    expect(await a.driver.status()).toMatchObject({ skipped: 1, lastSync: clock.now().toISOString() });
    expect(folder.paths()).not.toContain('dagboards/D2.dgb');
  });

  it("resolves a conflict on a dagboard at the plan's most dagboards, since its loser's copy isn't one of them", async () => {
    const a = tab(device(), clock, { drives });
    await save(a, 'D1', 'one');
    const folder = storage.folder();
    await a.useDrive(folder.ref);
    const b = tab(device(), clock, { drives: storage.drives() });
    await b.useDrive(folder.ref);
    storage.maxDagboards = 1;
    await save(a, 'D1', 'from a');
    clock.tick();
    await save(b, 'D1', 'from b');
    clock.tick();
    expect(await b.driver.sync()).toMatchObject({ written: ['dagboards/D1.dgb'] });
    clock.tick();

    const report = await a.driver.sync();

    expect(report).toMatchObject({ skipped: [], conflicts: [expect.stringMatching(/^conflicts\/.+\/dagboards\/D1\.dgb$/)] });
    expect(folder.paths()).toContain(report!.conflicts[0]);
    expect(storage.usage()).toMatchObject({ dagboards: 1, maxDagboards: 1 });
    expect(await a.driver.status()).toMatchObject({ skipped: 0 });
    expect(await a.driver.sync()).toMatchObject({ skipped: [], conflicts: [] });
  });
});

describe('another account signed in on the same browser', () => {
  // The service names a folder by its parent and name, so a folder of the same name has the same id
  // in both accounts: each fake numbers its items alike
  let alice: FakeAccountStorage;
  let bob: FakeAccountStorage;
  let current: FakeAccountStorage;
  let shared: Drives;
  const signIn = (who: FakeAccountStorage, token: string) => {
    who.token = token;
    current = who;
    shared.setToken('dagboard', token);
  };
  beforeEach(() => {
    alice = new FakeAccountStorage({ clock: clock.ms });
    bob = new FakeAccountStorage({ clock: clock.ms });
    shared = new Drives({ fetch: (url, init) => current.fetch(url, init), account: alice.service });
    signIn(alice, idToken('alice'));
  });

  it("reads the subscriber of an ID token, and none of a token that isn't a JWT", () => {
    expect(accountOfToken(idToken('alice'))).toBe('alice');
    expect(accountOfToken('id-token-1')).toBeUndefined();
    expect(accountOfToken('a.b.c')).toBeUndefined();
  });

  it("syncs its folder of the same name as a first sync, which writes nothing before the user's word", async () => {
    bob.token = idToken('bob');
    const bobs = tab(device(), clock, { drives: bob.drives() });
    await save(bobs, 'B1', 'bob');
    const bobFolder = bob.folder('workspace');
    await bobs.useDrive(bobFolder.ref);
    const a = tab(device(), clock, { drives: shared });
    await save(a, 'A1', 'alice');
    const aliceFolder = alice.folder('workspace');
    expect(aliceFolder.ref).toEqual(bobFolder.ref);
    await a.useDrive(aliceFolder.ref);
    clock.tick();
    await save(a, 'A2', 'alice again');
    clock.tick();

    signIn(bob, idToken('bob'));
    const report = await a.driver.sync();

    expect(report?.review).toMatchObject({ deleted: [], replaced: [], first: { another: true } });
    expect(report).toMatchObject({ written: [], removed: [], imported: [], deleted: [] });
    expect(bobFolder.paths().filter((path) => path.startsWith('dagboards/'))).toEqual(['dagboards/B1.dgb']);
    expect((await a.store.list(DAGBOARD)).map(({ id }) => id).sort()).toEqual(['A1', 'A2']);
    const status = await a.driver.status();
    expect(status).toMatchObject({ location: 'folder', folder: 'workspace', drive: 'dagboard' });
    expect(status).not.toHaveProperty('lastSync');
  });

  it('syncs as before once the same subscriber signs in again, with a new token', async () => {
    const a = tab(device(), clock, { drives: shared });
    await save(a, 'A1', 'alice');
    const folder = alice.folder('workspace');
    await a.useDrive(folder.ref);
    clock.tick();
    await save(a, 'A2', 'alice again');
    clock.tick();

    shared.setToken('dagboard', undefined);
    signIn(alice, idToken('alice', 2));
    const report = await a.driver.sync();

    expect(report).toMatchObject({ written: expect.arrayContaining(['dagboards/A2.dgb']) });
    expect(report?.review).toBeUndefined();
  });
});
