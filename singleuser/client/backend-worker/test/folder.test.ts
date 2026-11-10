// The workspace's folder from the window's side, with the contracts' fake gateway as
// the monoserver: the picker the storage port shows, the handle it hands to UseFolder, access asked
// for again with the handle the last status gave, then a sync, going back to the browser alone, a
// folder in the earlier layout and its upgrade, a repo's branch, and the page's
// visibility, told as it changes. Without a picker there's none of it. The two ends pass
// messages as they are, since a real handle survives postMessage and a test's can't.

import { FakeGateway } from '@microquant/api-core/contract';
import { Code, RpcError, serve, type Endpoint } from '@microquant/contracts/rpc';
import {
  STORAGE_CHANGES, STORAGE_SHARE, STORAGE_STATUS, STORAGE_SYNC, STORAGE_USE_BROWSER, STORAGE_USE_FOLDER, STORAGE_USE_REPO, STORAGE_VISIBLE,
  type FolderStorageStatus, type StorageChanges,
} from '@microquant/contracts/storage';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkerBackend, type FolderPicker, type PageVisibility, type PickedFolder, type WorkerBackend } from '../src/index.ts';
import { Device } from './storage.ts';

// Two ends that deliver each other's messages as they are, a task later, as a MessagePort would
function pair(): [Endpoint, Endpoint] {
  const targets = [new EventTarget(), new EventTarget()];
  const end = (own: EventTarget, other: EventTarget): Endpoint => ({
    postMessage: (data) => setTimeout(() => other.dispatchEvent(Object.assign(new Event('message'), { data }))),
    addEventListener: (type, listener) => own.addEventListener(type, listener),
    removeEventListener: (type, listener) => own.removeEventListener(type, listener),
  });
  return [end(targets[0], targets[1]), end(targets[1], targets[0])];
}

/** A folder the picker gives, whose permission request answers `grants`. */
class FakeFolder implements PickedFolder {
  readonly kind = 'directory';
  readonly name = 'workspace';
  grants: PermissionState = 'granted';
  readonly requestPermission = vi.fn<(descriptor: { mode: 'readwrite' }) => Promise<PermissionState>>(async () => this.grants);
}

/** The page's visibility, which a test changes. */
class FakePage extends EventTarget implements PageVisibility {
  visibilityState: DocumentVisibilityState = 'visible';

  show(state: DocumentVisibilityState): void {
    this.visibilityState = state;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

const folderStatus = (handle: PickedFolder, fields: Partial<FolderStorageStatus> = {}): FolderStorageStatus => ({
  location: 'folder', folder: handle.name, access: 'granted', lastSync: '2026-10-19T10:00:00.000Z', conflicts: 1, skipped: 2,
  handle, ...fields,
});

const FOLDER = { name: 'workspace', access: 'granted', lastSync: '2026-10-19T10:00:00.000Z', conflicts: 1, skipped: 2 };

let closing: (() => void)[] = [];
afterEach(() => {
  closing.forEach((close) => close());
  closing = [];
});

function connect(gateway: FakeGateway, { picker = null, page = null }: { picker?: FolderPicker | null; page?: PageVisibility | null } = {}): WorkerBackend {
  const [window, monoserver] = pair();
  const stop = serve(monoserver, gateway);
  const backend = createWorkerBackend(window, { keyStorage: new Device().tab(), storageManager: null, folderPicker: picker, page });
  closing.push(() => {
    backend.close();
    stop();
  });
  return backend;
}

describe("the workspace's folder, from the window", () => {
  it('is left out without a picker, but for the repos, whose syncs follow the page as a folder\'s do', async () => {
    const gateway = new FakeGateway().answer(STORAGE_STATUS, () => ({ location: 'browser' }));
    const page = new FakePage();
    const backend = connect(gateway, { page });

    expect(backend.storage.chooseFolder).toBeUndefined();
    expect(backend.storage.allowFolder).toBeUndefined();
    expect(backend.storage.upgradeFolder).toBeUndefined();
    expect(backend.storage.useBrowser).toBeDefined();
    expect(backend.storage.repoHosts).toEqual(['github.com', 'gitlab.com']);
    page.show('hidden');
    // A shown tab is told once the sign-ins due are renewed, in turn
    await vi.waitFor(() => expect(gateway.callsTo(STORAGE_VISIBLE)).toHaveLength(2));
    await expect(backend.storage.status()).resolves.toEqual({ location: 'browser', persisted: false });
    expect(gateway.calls.map(({ method, body }) => [method, body])).toEqual([
      [STORAGE_VISIBLE, { shown: true }], [STORAGE_VISIBLE, { shown: false }], [STORAGE_STATUS, {}],
    ]);
  });

  it('shows the picker, hands the folder to UseFolder, and resolves with the folder, without its handle', async () => {
    const folder = new FakeFolder();
    const picker = vi.fn<FolderPicker>(async () => folder);
    const gateway = new FakeGateway().answer(STORAGE_USE_FOLDER, ({ body }) => folderStatus((body as { folder: PickedFolder }).folder));
    const backend = connect(gateway, { picker });

    await expect(backend.storage.chooseFolder!()).resolves.toEqual({ location: 'folder', folder: FOLDER, persisted: false });

    expect(picker).toHaveBeenCalledWith({ id: 'microquant-workspace', mode: 'readwrite' });
    expect(gateway.callsTo(STORAGE_USE_FOLDER)).toMatchObject([{ body: { folder } }]);
    expect((gateway.callsTo(STORAGE_USE_FOLDER)[0].body as { folder: unknown }).folder).toBe(folder);
  });

  it('resolves with undefined, calling nothing, when the user closes the picker, and rejects for another failure', async () => {
    const gateway = new FakeGateway();
    const cancelled = connect(gateway, { picker: async () => Promise.reject(new DOMException('The user aborted a request.', 'AbortError')) });
    await expect(cancelled.storage.chooseFolder!()).resolves.toBeUndefined();
    expect(gateway.calls).toEqual([]);

    const failure = new DOMException('Not allowed', 'SecurityError');
    const failing = connect(gateway, { picker: async () => Promise.reject(failure) });
    await expect(failing.storage.chooseFolder!()).rejects.toBe(failure);
  });

  it("rejects with the monoserver's Response when it refuses the folder", async () => {
    const message = 'The folder workspace has other files, and no workspace: choose an empty folder, or one that keeps a workspace';
    const gateway = new FakeGateway().answer(STORAGE_USE_FOLDER, () => {
      throw new RpcError(Code.FAILED_PRECONDITION, message);
    });
    const backend = connect(gateway, { picker: async () => new FakeFolder() });

    const rejection = await backend.storage.chooseFolder!().catch((err: unknown) => err);

    expect(rejection).toBeInstanceOf(Response);
    await expect((rejection as Response).json()).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION, message });
  });

  it('asks for access again with the handle the last status gave, and syncs once allowed', async () => {
    const folder = new FakeFolder();
    let access: FolderStorageStatus['access'] = 'prompt';
    const gateway = new FakeGateway()
      .answer(STORAGE_STATUS, () => folderStatus(folder, { access }))
      .answer(STORAGE_SYNC, () => folderStatus(folder, { access }));
    const backend = connect(gateway, { picker: async () => folder });
    await expect(backend.storage.status()).resolves.toMatchObject({ folder: { access: 'prompt' } });
    access = 'granted';

    await expect(backend.storage.allowFolder!()).resolves.toEqual({ location: 'folder', folder: FOLDER, persisted: false });

    expect(folder.requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' });
    expect(gateway.calls.map(({ method }) => method)).toEqual([STORAGE_STATUS, STORAGE_SYNC]);
  });

  it("reads the status first when it has no handle yet, and doesn't sync when the user refuses", async () => {
    const folder = new FakeFolder();
    folder.grants = 'denied';
    const gateway = new FakeGateway().answer(STORAGE_STATUS, () => folderStatus(folder, { access: 'denied' }));
    const backend = connect(gateway, { picker: async () => folder });

    await expect(backend.storage.allowFolder!()).resolves.toMatchObject({ folder: { access: 'denied' } });

    expect(folder.requestPermission).toHaveBeenCalledOnce();
    expect(gateway.calls.map(({ method }) => method)).toEqual([STORAGE_STATUS, STORAGE_STATUS]);
  });

  it('asks nothing in the browser alone', async () => {
    const gateway = new FakeGateway().answer(STORAGE_STATUS, () => ({ location: 'browser' }));
    const backend = connect(gateway, { picker: async () => new FakeFolder() });

    await expect(backend.storage.allowFolder!()).resolves.toEqual({ location: 'browser', persisted: false });
  });

  it('goes back to the browser alone with UseBrowser', async () => {
    const gateway = new FakeGateway().answer(STORAGE_USE_BROWSER, () => ({ location: 'browser' }));
    const backend = connect(gateway, { picker: async () => new FakeFolder() });

    await expect(backend.storage.useBrowser!()).resolves.toEqual({ location: 'browser', persisted: false });
    expect(gateway.callsTo(STORAGE_USE_BROWSER)).toMatchObject([{ body: {} }]);
  });

  it("keeps the workspace in a repo's branch with UseRepo, and says which", async () => {
    const repo = { host: 'github.com' as const, path: 'ada/dagboards', branch: 'main' };
    const gateway = new FakeGateway().answer(STORAGE_USE_REPO, ({ body }) => ({
      location: 'folder', folder: `github.com/${(body as { path: string }).path}`, repo, access: 'granted', conflicts: 0, skipped: 0,
    }));
    const backend = connect(gateway, {});

    await expect(backend.storage.useRepo!({ host: 'github.com', path: 'ada/dagboards' })).resolves.toEqual({
      location: 'folder', folder: { name: 'github.com/ada/dagboards', repo, access: 'granted', conflicts: 0, skipped: 0 }, persisted: false,
    });
    await backend.storage.useRepo!({ host: 'github.com', path: 'ada/dagboards', branch: 'trunk' });
    expect(gateway.callsTo(STORAGE_USE_REPO).map(({ body }) => body)).toEqual([
      { host: 'github.com', path: 'ada/dagboards' }, { host: 'github.com', path: 'ada/dagboards', branch: 'trunk' },
    ]);
  });

  it("keeps the workspace in a repo on a git server by its URL, which Share names as a folder, by its URL, since no link opens a dagboard from one", async () => {
    const repo = { host: 'http://localhost:3000' as const, path: 'ada/dagboards.git', branch: 'main' };
    const folder = 'http://localhost:3000/ada/dagboards.git';
    const gateway = new FakeGateway()
      .answer(STORAGE_USE_REPO, () => ({ location: 'folder', folder, repo, access: 'granted', conflicts: 0, skipped: 0 }))
      .answer(STORAGE_SHARE, () => ({ where: 'repo', repo, access: 'granted', saved: true, commit: 'a'.repeat(40) }));
    const backend = connect(gateway, {});
    expect(backend.storage.gitServers).toBe(true);

    await expect(backend.storage.useRepo!({ host: repo.host, path: repo.path })).resolves.toEqual({
      location: 'folder', folder: { name: folder, repo, access: 'granted', conflicts: 0, skipped: 0 }, persisted: false,
    });
    expect(gateway.callsTo(STORAGE_USE_REPO)[0]!.body).toEqual({ host: repo.host, path: repo.path });
    await expect(backend.storage.share!('Prices')).resolves.toEqual({ where: 'folder', folder, access: 'granted', saved: true });
  });

  it('syncs now with a Sync that asks for no upgrade, without a picker too, as a repo needs none', async () => {
    const repo = { host: 'github.com' as const, path: 'ada/dagboards', branch: 'main' };
    const synced = { location: 'folder', folder: 'github.com/ada/dagboards', repo, access: 'granted', lastSync: 5, conflicts: 0, skipped: 0 };
    const gateway = new FakeGateway().answer(STORAGE_SYNC, () => synced);
    const backend = connect(gateway, {});

    await expect(backend.storage.sync!()).resolves.toEqual({
      location: 'folder', folder: { name: 'github.com/ada/dagboards', repo, access: 'granted', lastSync: 5, conflicts: 0, skipped: 0 }, persisted: false,
    });
    expect(gateway.callsTo(STORAGE_SYNC)).toMatchObject([{ body: {} }]);
  });

  it('says when the folder keeps the workspace in the earlier layout, and upgrades it with a Sync that asks to', async () => {
    const folder = new FakeFolder();
    let upgraded = false;
    const gateway = new FakeGateway()
      .answer(STORAGE_STATUS, () => folderStatus(folder, upgraded ? {} : { upgrade: true }))
      .answer(STORAGE_SYNC, ({ body }) => {
        upgraded ||= (body as { upgrade?: boolean }).upgrade === true;
        return folderStatus(folder, upgraded ? {} : { upgrade: true });
      });
    const backend = connect(gateway, { picker: async () => folder });
    await expect(backend.storage.status()).resolves.toEqual({ location: 'folder', folder: { ...FOLDER, upgrade: true }, persisted: false });

    await expect(backend.storage.upgradeFolder!()).resolves.toEqual({ location: 'folder', folder: FOLDER, persisted: false });

    expect(gateway.callsTo(STORAGE_SYNC)).toMatchObject([{ body: { upgrade: true } }]);
    expect(folder.requestPermission).not.toHaveBeenCalled();
  });

  it('says what a sync that stopped would delete and replace, by kind and name, and does it with a Sync that confirms', async () => {
    const folder = new FakeFolder();
    const review = {
      deleted: [{ kind: 'dagboard' as const, name: 'Prices', path: 'dagboards/Prices.dgb' }],
      replaced: [{ kind: 'brick' as const, name: 'double', path: 'workspace/double.py' }],
    };
    let confirmed = false;
    const gateway = new FakeGateway()
      .answer(STORAGE_STATUS, () => folderStatus(folder, { review }))
      .answer(STORAGE_SYNC, ({ body }) => {
        confirmed ||= (body as { confirm?: boolean }).confirm === true;
        return folderStatus(folder, confirmed ? {} : { review });
      });
    const backend = connect(gateway, { picker: async () => folder });
    await expect(backend.storage.status()).resolves.toEqual({
      location: 'folder', folder: { ...FOLDER, review: { deleted: [{ kind: 'dagboard', name: 'Prices' }], replaced: [{ kind: 'brick', name: 'double' }] } }, persisted: false,
    });

    await expect(backend.storage.sync!()).resolves.toMatchObject({ folder: { review: { deleted: [{ name: 'Prices' }] } } });
    await expect(backend.storage.confirmSync!()).resolves.toEqual({ location: 'folder', folder: FOLDER, persisted: false });

    expect(gateway.callsTo(STORAGE_SYNC).map(({ body }) => body)).toEqual([{}, { confirm: true }]);
  });

  it('says what the first sync with a folder just chosen would add to each side, by kind and name, and does it with a Sync that confirms', async () => {
    const folder = new FakeFolder();
    const review = {
      deleted: [], replaced: [],
      first: {
        toFolder: [{ kind: 'dagboard' as const, name: 'Prices', path: 'dagboards/Prices.dgb' }],
        toBrowser: [{ kind: 'brick' as const, name: 'double', path: 'workspace/double.py' }, { kind: 'data' as const, name: 'a.csv', path: 'data/a.csv' }],
      },
    };
    const gateway = new FakeGateway()
      .answer(STORAGE_STATUS, () => folderStatus(folder, { review }))
      .answer(STORAGE_SYNC, () => folderStatus(folder, {}));
    const backend = connect(gateway, { picker: async () => folder });
    await expect(backend.storage.status()).resolves.toEqual({
      location: 'folder',
      folder: {
        ...FOLDER,
        review: {
          deleted: [], replaced: [],
          first: { toFolder: [{ kind: 'dagboard', name: 'Prices' }], toBrowser: [{ kind: 'brick', name: 'double' }, { kind: 'data', name: 'a.csv' }] },
        },
      },
      persisted: false,
    });

    await expect(backend.storage.confirmSync!()).resolves.toEqual({ location: 'folder', folder: FOLDER, persisted: false });

    expect(gateway.callsTo(STORAGE_SYNC).map(({ body }) => body)).toEqual([{ confirm: true }]);
  });

  it("says the first sync's folder keeps another workspace, and keeps this browser's with a Sync that keeps it", async () => {
    const folder = new FakeFolder();
    const review = {
      deleted: [], replaced: [],
      first: {
        toFolder: [{ kind: 'dagboard' as const, name: 'Prices', path: 'dagboards/Prices.dgb' }],
        toBrowser: [{ kind: 'dagboard' as const, name: 'Rates', path: 'dagboards/Rates.dgb' }],
        another: true as const,
      },
    };
    const gateway = new FakeGateway()
      .answer(STORAGE_STATUS, () => folderStatus(folder, { review }))
      .answer(STORAGE_SYNC, () => folderStatus(folder, {}));
    const backend = connect(gateway, { picker: async () => folder });
    expect((await backend.storage.status()).folder?.review).toEqual({
      deleted: [], replaced: [], first: { toFolder: [{ kind: 'dagboard', name: 'Prices' }], toBrowser: [{ kind: 'dagboard', name: 'Rates' }], another: true },
    });

    await expect(backend.storage.keepSync!()).resolves.toEqual({ location: 'folder', folder: FOLDER, persisted: false });

    expect(gateway.callsTo(STORAGE_SYNC).map(({ body }) => body)).toEqual([{ keep: true }]);
  });

  it("keeps the browser's versions of what a sync that stopped would delete and replace, with a Sync that keeps them", async () => {
    const folder = new FakeFolder();
    const review = { deleted: [{ kind: 'dagboard' as const, name: 'Prices', path: 'dagboards/Prices.dgb' }], replaced: [] };
    const gateway = new FakeGateway()
      .answer(STORAGE_STATUS, () => folderStatus(folder, { review }))
      .answer(STORAGE_SYNC, () => folderStatus(folder, {}));
    const backend = connect(gateway, { picker: async () => folder });

    await expect(backend.storage.keepSync!()).resolves.toEqual({ location: 'folder', folder: FOLDER, persisted: false });

    expect(gateway.callsTo(STORAGE_SYNC).map(({ body }) => body)).toEqual([{ keep: true }]);
  });

  it('says what the last confirmed sync deleted and replaced, by kind and name, and takes it back with a Sync that undoes', async () => {
    const folder = new FakeFolder();
    const undo = { at: '2026-10-19T09:00:00.000Z', deleted: [{ kind: 'dagboard' as const, name: 'Prices', path: 'dagboards/Prices.dgb' }], replaced: [] };
    const gateway = new FakeGateway()
      .answer(STORAGE_STATUS, () => folderStatus(folder, { undo }))
      .answer(STORAGE_SYNC, () => folderStatus(folder, {}));
    const backend = connect(gateway, { picker: async () => folder });
    await expect(backend.storage.status()).resolves.toEqual({
      location: 'folder', folder: { ...FOLDER, undo: { at: '2026-10-19T09:00:00.000Z', deleted: [{ kind: 'dagboard', name: 'Prices' }], replaced: [] } }, persisted: false,
    });

    await expect(backend.storage.undoSync!()).resolves.toEqual({ location: 'folder', folder: FOLDER, persisted: false });

    expect(gateway.callsTo(STORAGE_SYNC).map(({ body }) => body)).toEqual([{ undo: true }]);
  });

  it('says whether the page is shown, as it connects and as it changes, until it closes', async () => {
    const gateway = new FakeGateway().answer(STORAGE_VISIBLE, () => ({}));
    const page = new FakePage();
    const backend = connect(gateway, { picker: async () => new FakeFolder(), page });
    page.show('hidden');
    page.show('visible');
    await vi.waitFor(() => expect(gateway.callsTo(STORAGE_VISIBLE)).toHaveLength(3));
    expect(gateway.callsTo(STORAGE_VISIBLE).map(({ body }) => body)).toEqual([{ shown: true }, { shown: false }, { shown: true }]);

    backend.close();
    page.show('hidden');
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(gateway.callsTo(STORAGE_VISIBLE)).toHaveLength(3);
  });

  it("tells the page which bricks and dagboards changed under it, and when the sources, the widget packages or the status did, from the monoserver's stream, until the page stops listening", async () => {
    let stopped = false;
    const gateway = new FakeGateway().answerStream(STORAGE_CHANGES, async function* ({ signal }) {
      yield { bricks: [], dagboards: [], listening: true } satisfies StorageChanges;
      yield { bricks: ['_private/double'], dagboards: ['_private/Prices'] } satisfies StorageChanges;
      // An older monoserver names no dagboards
      yield { bricks: ['_private/fit'] } satisfies StorageChanges;
      yield { bricks: ['rates/fx.convert'], dagboards: [], sources: true } satisfies StorageChanges;
      yield { bricks: [], dagboards: [], widgets: true } satisfies StorageChanges;
      yield { bricks: [], dagboards: [], status: true } satisfies StorageChanges;
      await new Promise((resolve) => signal.addEventListener('abort', resolve));
      stopped = true;
    });
    const backend = connect(gateway);
    const heard: unknown[] = [];
    const stop = backend.storage.onChange!((changes) => heard.push(changes));

    await vi.waitFor(() =>
      expect(heard).toEqual([
        { bricks: [], dagboards: [], all: true },
        { bricks: ['_private/double'], dagboards: ['_private/Prices'] },
        { bricks: ['_private/fit'], dagboards: [] },
        { bricks: ['rates/fx.convert'], dagboards: [], sources: true },
        { bricks: [], dagboards: [], widgets: true },
        { bricks: [], dagboards: [], status: true },
      ]),
    );
    stop();
    await vi.waitFor(() => expect(stopped).toBe(true));
    expect(gateway.callsTo(STORAGE_CHANGES)).toHaveLength(1);
  });
});
