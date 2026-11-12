// Folder sources: what a folder's driver finds of the folder the user chose, its library,
// whether the app may write there, and the folders it refuses, through Sources' add; and its
// status, with the handle the window asks for access again with, and a local git clone's branch
// and uncommitted files, read on repos the git command line makes; and over the folder's real sync,
// its access found again on each read. The router offers the kind where the app keeps folders.

import 'fake-indexeddb/auto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JsonObject } from '@bufbuild/protobuf';
import { Code, type RpcError } from '@microquant/contracts/rpc';
import {
  NOT_A_WORKSPACE, READ_ONLY_SOURCE, SOURCES_ERROR_DOMAIN, SOURCES_LIST, type AddSourceRequest, type ListSourcesResponse,
} from '@microquant/contracts/sources';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRouter } from '../../src/router.ts';
import { PYODIDE_PYTHON, WEBR_R } from '../../src/runtimes.ts';
import {
  folderSources, keepSyncedChoice, openSyncedSource, readRecords, Sources, syncedChoice, type SourceRecord, type SyncedFolders, type SyncedSourceOptions,
} from '../../src/sources/index.ts';
import type { FolderChoice } from '../../src/store/folder/device.ts';
import { ObjectStore, type FolderHandle } from '../../src/store/index.ts';
import { diskFolder } from '../sharing/disk-folder.ts';
import { commitAll, git } from '../sharing/git.ts';
import { ManualTimers, MemoryDeviceStore } from '../store/folder-fakes.ts';
import { MemoryDriver, MemoryStorage } from '../store/memory-driver.ts';
import { MemoryFolder } from '../store/memory-folder.ts';

// A dagboard with no node, as the app writes one
const DGB = `${JSON.stringify({ name: 'FX', nodes: {} }, null, 2)}\n`;

const PYPROJECT = (library: string) => `[project]\nname = "${library}"\nversion = "0.1.0"\n\n[tool.bricks]\nname = "${library}"\nbrowser-exclude = []\n`;

/** synced.ts in memory: each source's folder, by the copy its details name, and its working copy. */
class FakeSynced implements SyncedFolders {
  readonly folders = new Map<string, FolderHandle>();
  // The copies of the sources removed, whose working copies and device stores went
  readonly forgotten: string[] = [];
  // Each status reads after a sync of its own
  private syncs = 0;

  async keep(handle: FolderHandle): Promise<JsonObject> {
    const copy = `copy-${this.folders.size + 1}`;
    this.folders.set(copy, handle);
    return { copy };
  }

  async open(record: SourceRecord) {
    const store = new ObjectStore({ driver: new MemoryDriver(new MemoryStorage()), persist: async () => false });
    return {
      store,
      status: async () => ({ writable: record.access === 'read-write', lastRead: new Date(Date.UTC(2026, 9, 21, 16, 0, this.syncs++)).toISOString() }),
      close: () => store.close(),
    };
  }

  async forget(record: SourceRecord): Promise<void> {
    this.forgotten.push(String(record.details?.copy));
  }

  async choice(record: SourceRecord): Promise<FolderChoice | undefined> {
    const handle = this.folders.get(String(record.details?.copy));
    return handle && { handle, chosen: '2026-10-21T16:00:00.000Z', conflicts: 0, skipped: 0 };
  }
}

interface World {
  sources: Sources;
  synced: FakeSynced;
  add(folder: FolderHandle, request?: Partial<AddSourceRequest>): ReturnType<Sources['add']>;
}

const closing: (() => void)[] = [];
afterEach(() => closing.splice(0).forEach((close) => close()));

function world(workspaceFolder?: FolderHandle): World {
  const browser = new ObjectStore({ driver: new MemoryDriver(new MemoryStorage()), persist: async () => false });
  const synced = new FakeSynced();
  const sources = new Sources({
    browser,
    drivers: [folderSources({ synced, libraries: () => ['examples', 'brickutils'], workspaceFolder: async () => workspaceFolder })],
    libraries: () => ['examples', 'brickutils'],
    now: () => new Date('2026-10-21T16:00:00.000Z'),
    // webR's R, which a source's R libraries are compared with
    runtimes: () => [WEBR_R],
  });
  closing.push(() => sources.close(), () => browser.close());
  return { sources, synced, add: (folder, request = {}) => sources.add({ kind: 'folder', folder, ...request }) };
}

const errorOf = (call: Promise<unknown>): Promise<RpcError> =>
  call.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e as RpcError);

// A repo's folder, with its library's pyproject.toml and a brick
function repoFolder(name: string, library: string): MemoryFolder {
  const folder = new MemoryFolder({ name });
  folder.put('pyproject.toml', PYPROJECT(library));
  folder.put(`${library}/fx.py`, 'def convert(x: float) -> float:\n    return x\n');
  return folder;
}

// The same, in workspace format 4: its settings.json names the library, whose package is in logicbricks/python/<library>/
function format4Folder(name: string, library: string): MemoryFolder {
  const folder = new MemoryFolder({ name });
  folder.put('settings.json', JSON.stringify({ format: 4, library: { python: library } }));
  folder.put('pyenv.json', JSON.stringify({ format: 4, release: 'py-2026.10', packages: { scipy: '>=1.14' } }));
  folder.put(`logicbricks/python/${library}/fx.py`, 'def convert(x: float) -> float:\n    return x\n');
  return folder;
}

const FORMAT4_READ_ONLY = "Rates is in workspace format 4, which this release of the app reads but doesn't write yet";

describe('adding a folder', () => {
  it("takes its library from its pyproject.toml, its title from its name, and read-write where the browser lets the app write", async () => {
    const w = world();
    const source = await w.add(repoFolder('Rates', 'rates'));
    expect(source).toMatchObject({
      namespace: 'rates', kind: 'folder', title: 'Rates', access: 'read-write', library: 'rates', published: false, location: 'Rates',
      status: { writable: true },
    });
    expect(w.synced.folders.get('copy-1')?.name).toBe('Rates');
  });

  it('adds read-only where the browser asks first, and refuses read-write there', async () => {
    const w = world();
    const folder = repoFolder('Rates', 'rates');
    folder.permission = 'prompt';
    const err = await errorOf(w.add(folder, { access: 'read-write' }));
    expect(err.code).toBe(Code.FAILED_PRECONDITION);
    expect((err.details as { reason: string }[])[0]?.reason).toBe(READ_ONLY_SOURCE);
    expect(await w.add(folder)).toMatchObject({ access: 'read-only', status: { writable: false } });
  });

  it("names the library of a workspace's folder without a pyproject.toml after the folder, as a Python package can be named", async () => {
    const w = world();
    const named = async (name: string) => {
      const folder = new MemoryFolder({ name });
      folder.put('dagboards/FX.dgb', DGB);
      return (await w.add(folder)).library;
    };
    expect(await named('My Rates')).toBe('my_rates');
    expect(await named('2026 models')).toBe('_2026_models');
    expect(await named('examples')).toBe('bricks');
    expect(await named('…')).toBe('bricks');
  });

  it("takes a folder with any of a workspace's files: its lock, a pyproject.toml with [tool.bricks], or a dagboard", async () => {
    const w = world();
    const lock = new MemoryFolder({ name: 'Locked' });
    lock.put('.dagboard/lock.json', `${JSON.stringify({ format: 3, edition: 'single-user', libraries: [], runtimes: [] })}\n`);
    expect(await w.add(lock)).toMatchObject({ library: 'locked' });
    expect(await w.add(repoFolder('Rates', 'rates'))).toMatchObject({ library: 'rates' });
    const dagboards = new MemoryFolder({ name: 'Boards' });
    dagboards.put('dagboards/FX.dgb', DGB);
    expect(await w.add(dagboards)).toMatchObject({ library: 'boards' });
    expect(await w.sources.namespaces()).toEqual(['locked', 'rates', 'boards']);
  });

  it("refuses a folder that isn't a dagboard workspace, an empty one, one in an earlier release's layout, and one that's gone", async () => {
    const w = world();
    const notes = new MemoryFolder({ name: 'Notes' });
    notes.put('todo.txt', 'buy milk\n');
    const refused = await errorOf(w.add(notes));
    expect(refused).toMatchObject({ code: Code.FAILED_PRECONDITION, message: expect.stringMatching(/^This folder isn't a dagboard workspace: Notes has none of a workspace's files/) });
    expect(refused.details).toEqual([{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: NOT_A_WORKSPACE, domain: SOURCES_ERROR_DOMAIN, metadata: { source: 'Notes' } }]);

    // A Python project's pyproject.toml, without [tool.bricks], and a dagboard in a folder of dagboards/, aren't a workspace's
    const code = new MemoryFolder({ name: 'Code' });
    code.put('pyproject.toml', '[project]\nname = "fx"\n');
    code.put('fx/convert.py', 'def convert(x):\n    return x\n');
    code.put('dagboards/old/FX.dgb', DGB);
    expect(await errorOf(w.add(code))).toMatchObject({ code: Code.FAILED_PRECONDITION, message: expect.stringContaining("This folder isn't a dagboard workspace") });

    // An empty folder may keep the workspace, from Settings' Storage, but isn't a source; nor is one with a README alone
    expect(await errorOf(w.add(new MemoryFolder({ name: 'Empty' })))).toMatchObject({
      code: Code.FAILED_PRECONDITION, message: "This folder isn't a dagboard workspace: Empty is empty",
    });
    const readme = new MemoryFolder({ name: 'New' });
    readme.put('README.md', '# A new repo\n');
    expect(await errorOf(w.add(readme))).toMatchObject({ code: Code.FAILED_PRECONDITION, message: expect.stringContaining("New has none of a workspace's files") });

    const old = new MemoryFolder({ name: 'Old' });
    old.put('manifest.json', '{}');
    expect(await errorOf(w.add(old))).toMatchObject({ code: Code.INVALID_ARGUMENT, message: expect.stringContaining("an earlier release's layout") });

    const gone = repoFolder('Gone', 'gone');
    gone.detach();
    expect(await errorOf(w.add(gone))).toMatchObject({ code: Code.NOT_FOUND });
    expect(await w.sources.namespaces()).toEqual([]);
    expect(w.synced.folders.size).toBe(0);
  });

  it("refuses a folder whose lock is of a newer format than the app reads, and takes one of format 3", async () => {
    const w = world();
    const lock = (format: number) => `${JSON.stringify({ format, edition: 'single-user', libraries: [], runtimes: [], environment: 'py-2026.10' })}\n`;
    const newer = repoFolder('Newer', 'newer');
    newer.put('.dagboard/lock.json', lock(5));
    expect(await errorOf(w.add(newer))).toMatchObject({ code: Code.FAILED_PRECONDITION, message: expect.stringContaining('keeps a workspace of a newer release of the app') });
    const current = repoFolder('Current', 'current');
    current.put('.dagboard/lock.json', lock(3));
    expect(await w.add(current)).toMatchObject({ namespace: 'current' });
  });

  it('adds a folder in workspace format 4 read-only only, saying why, with its library from settings.json and what its pyenv.json declares', async () => {
    const w = world();
    expect(await w.sources.preview({ kind: 'folder', folder: format4Folder('Rates', 'rates') })).toMatchObject({
      title: 'Rates', library: 'rates', access: 'read-only', blocked: false,
    });
    const err = await errorOf(w.add(format4Folder('Rates', 'rates'), { access: 'read-write' }));
    expect(err).toMatchObject({ code: Code.FAILED_PRECONDITION, message: `${FORMAT4_READ_ONLY}, so it can be added read-only only` });
    expect(await w.add(format4Folder('Rates', 'rates'))).toMatchObject({ namespace: 'rates', library: 'rates', access: 'read-only' });
    // A lock of format 4 tells it too
    const locked = repoFolder('Locked', 'locked');
    locked.put('.dagboard/lock.json', JSON.stringify({ format: 4, edition: 'single-user' }));
    expect(await w.add(locked)).toMatchObject({ library: 'workspace', access: 'read-only' });
    // A settings.json the format refuses
    const refused = format4Folder('Refused', 'refused');
    refused.put('settings.json', JSON.stringify({ format: 4, library: { python: 'not-a-name' } }));
    expect(await errorOf(w.add(refused))).toMatchObject({ code: Code.INVALID_ARGUMENT });
  });

  it('previews a folder with what its lock says of its environment, and keeps no working copy for it', async () => {
    const w = world();
    const folder = repoFolder('Rates', 'rates');
    folder.put('.dagboard/lock.json', `${JSON.stringify({
      format: 3, edition: 'single-user', libraries: [], environment: 'py-2026.09',
      runtimes: [{ id: { org: '_root', bucket: 'lib', name: 'pyodide' }, language: 'python', languageVersion: '3.14.2', dependencies: [{ name: 'pandas', version: '2.2.0' }] }],
    })}\n`);
    expect(await w.sources.preview({ kind: 'folder', folder })).toEqual({
      title: 'Rates', library: 'rates', location: 'Rates', access: 'read-write', blocked: false,
      differences: [{ kind: 'missing', runtime: 'python', package: 'pandas', version: '2.2.0' }],
    });
    expect(w.synced.folders.size).toBe(0);
    expect(await w.sources.namespaces()).toEqual([]);
  });

  it("previews a folder with what its R libraries' DESCRIPTIONs require, one in r/ or one in each of its folders, and refuses a floor webR's R doesn't meet", async () => {
    const w = world();
    const one = repoFolder('Survival', 'survival_fx');
    one.put('r/DESCRIPTION', 'Package: rsurv\nVersion: 1.0\nDepends: R (>= 4.4), stats\nImports: survival (>= 3.0), MASS, dplyr\n');
    // A library's own folders aren't libraries
    one.put('r/inst/DESCRIPTION', 'Package: inner\nVersion: 1.0\nImports: ggplot2\n');
    expect(await w.sources.preview({ kind: 'folder', folder: one })).toMatchObject({
      differences: [{ kind: 'not-allowed', runtime: 'r', library: 'rsurv', package: 'dplyr' }], blocked: true,
    });
    const several = repoFolder('Plots', 'plots');
    several.put('r/rplots/DESCRIPTION', 'Package: rplots\nVersion: 1.0\nImports: lattice (< 0.20)\n');
    several.put('r/rfits/DESCRIPTION', 'Package: rfits\nVersion: 1.0\nDepends: R (>= 99.0)\nImports: nlme\n');
    several.put('r/notes/README.md', '# Notes\n');
    expect(await w.sources.preview({ kind: 'folder', folder: several })).toMatchObject({
      differences: [
        { kind: 'floor', runtime: 'r', package: 'R', floor: '>=99.0', version: '4.6.0', library: 'rfits' },
        { kind: 'version', runtime: 'r', package: 'lattice', version: '< 0.20', workspace: '0.23-1' },
      ],
      blocked: true,
    });
    // A DESCRIPTION that names a package R wouldn't take is refused, by its path
    const bad = repoFolder('Bad', 'bad');
    bad.put('r/DESCRIPTION', 'Package: rbad\nVersion: 1.0\nImports: survival MASS\n');
    expect(await errorOf(w.sources.preview({ kind: 'folder', folder: bad }))).toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "r/DESCRIPTION's Depends or Imports: survival MASS isn't an R package's name",
    });
    expect(w.synced.folders.size).toBe(0);
    // A floor newer than webR's version keeps its bricks from running as they are, so it's added once the user accepts it
    expect(await errorOf(w.add(several))).toMatchObject({
      code: Code.FAILED_PRECONDITION, message: "Plots's r/rfits/DESCRIPTION needs R >=99.0, and dagboard.ai's R environment has 4.6.0",
    });
    expect(await w.add(several, { acceptDifferences: true })).toMatchObject({ namespace: 'plots' });
  });

  it('refuses a folder that is a source already, which two syncs would write', async () => {
    const w = world();
    const folder = repoFolder('Rates', 'rates');
    const same = Object.assign(folder, { isSameEntry: async (other: FolderHandle) => other === folder });
    await w.add(same);
    expect(await errorOf(w.add(same))).toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "Rates is the source Rates already, so it can't be another source too",
    });
    expect(await w.sources.namespaces()).toEqual(['rates']);
    expect(w.synced.folders.size).toBe(1);
  });

  it('refuses the folder the workspace is kept in', async () => {
    const folder = repoFolder('Workspace', 'workspace');
    const same = Object.assign(folder, { isSameEntry: async (other: FolderHandle) => other === folder });
    const w = world(folder);
    expect(await errorOf(w.add(same))).toMatchObject({ code: Code.INVALID_ARGUMENT, message: expect.stringContaining('The workspace is kept in Workspace already') });
  });
});

describe('removing a folder source', () => {
  it('takes its working copy and device store, once its connection closed, and leaves the folder and the other sources', async () => {
    const w = world();
    const rates = repoFolder('Rates', 'rates');
    await w.add(rates);
    await w.add(repoFolder('Prices', 'prices'));
    expect((await w.sources.open('rates')).store).toBeDefined();

    await w.sources.remove('rates');

    await vi.waitFor(() => expect(w.synced.forgotten).toEqual(['copy-1']));
    expect((await w.sources.list()).map(({ namespace }) => namespace)).toEqual(['workspace', 'prices']);
    expect(rates.paths()).toContain('pyproject.toml');
  });
});

describe("a folder source's status", () => {
  it('has the handle the window asks for write access again with', async () => {
    const w = world();
    const folder = repoFolder('Rates', 'rates');
    await w.add(folder);
    const [, source] = await w.sources.list();
    expect(source?.handle).toBe(folder);
    expect(source?.status).not.toHaveProperty('handle');
    expect(source?.status).not.toHaveProperty('branch');
  });

  describe('of a local git clone', () => {
    let root: string;
    beforeEach(() => {
      root = mkdtempSync(join(tmpdir(), 'mq-folder-source-'));
      git(root, 'init', '--quiet');
    });
    afterEach(() => rmSync(root, { recursive: true, force: true }));

    const write = (path: string, text: string) => {
      mkdirSync(join(root, path, '..'), { recursive: true });
      writeFileSync(join(root, path), text);
    };

    it("has its branch, and the source's files its HEAD's commit doesn't hold as the folder has them", async () => {
      write('pyproject.toml', PYPROJECT('rates'));
      write('rates/fx.py', 'def convert(x: float) -> float:\n    return x\n');
      write('dagboards/FX.dgb', '{}\n');
      write('notes.txt', 'not the source\n');
      const w = world();
      await w.add(diskFolder(root));
      const status = async () => (await w.sources.list())[1]?.status;

      // Before the first commit, every file of the source's
      expect(await status()).toMatchObject({ branch: 'main', uncommitted: ['dagboards/FX.dgb', 'pyproject.toml', 'rates/fx.py'] });

      commitAll(root, 'First');
      expect(await status()).toMatchObject({ branch: 'main', uncommitted: [] });

      write('rates/fx.py', 'def convert(x: float) -> float:\n    return 2 * x\n');
      write('data/fx.csv', 'a,b\n');
      rmSync(join(root, 'dagboards/FX.dgb'));
      write('rates/__pycache__/fx.cpython-312.pyc', 'cache');
      git(root, 'checkout', '--quiet', '-b', 'try');
      expect(await status()).toMatchObject({ branch: 'try', uncommitted: ['dagboards/FX.dgb', 'data/fx.csv', 'rates/fx.py'] });
    });
  });
});

describe("a folder source's access, found again on each read", () => {
  // Sources over the folder's real sync, as the router makes it
  function synced(): { sources: Sources; browser: ObjectStore } {
    const browser = new ObjectStore({ driver: new MemoryDriver(new MemoryStorage()), persist: async () => false });
    // A folder's handle in memory can't be cloned into IndexedDB, as the browser's can
    const devices = new Map<string, MemoryDeviceStore>();
    const options: SyncedSourceOptions = {
      indexedDB: new IDBFactory(), timers: new ManualTimers(), observe: null, onError: () => {},
      devices: (name) => devices.get(name) ?? devices.set(name, new MemoryDeviceStore()).get(name)!,
    };
    const sources = new Sources({
      browser,
      drivers: [folderSources({
        synced: {
          keep: (handle) => keepSyncedChoice({ handle }, options), open: (record) => openSyncedSource(record, options), choice: (record) => syncedChoice(record, options),
        },
        libraries: () => ['examples', 'brickutils'],
      })],
      libraries: () => ['examples', 'brickutils'],
    });
    closing.push(() => sources.close(), () => browser.close());
    return { sources, browser };
  }

  const kept = async (browser: ObjectStore) => (await readRecords(browser))[0]?.access;

  it('stays read-write, with no error, while the permission lapsed after a reload, so the window asks for it again', async () => {
    const { sources, browser } = synced();
    const folder = repoFolder('Rates', 'rates');
    expect(await sources.add({ kind: 'folder', folder })).toMatchObject({ access: 'read-write', status: { writable: true } });

    folder.permission = 'prompt';
    const [, lapsed] = await sources.list();
    expect(lapsed).toMatchObject({ access: 'read-write', handle: folder });
    expect(lapsed?.status).toEqual({ writable: false, lastRead: expect.any(String), asksAccess: true });
    await expect(errorOf(sources.checkWritable(await sources.open('rates')))).resolves.toMatchObject({
      code: Code.FAILED_PRECONDITION, message: 'The app may no longer write to Rates: allow it again, or save a copy to another source',
    });

    folder.permission = 'granted';
    expect((await sources.list())[1]).toMatchObject({ access: 'read-write', status: { writable: true } });
    await sources.checkWritable(await sources.open('rates'));
    expect(await kept(browser)).toBe('read-write');
  });

  it("turns read-only where the browser denies writing, and read-write again once it allows it, and keeps it in the record", async () => {
    const { sources, browser } = synced();
    const folder = repoFolder('Rates', 'rates');
    await sources.add({ kind: 'folder', folder });

    folder.permission = 'denied';
    expect((await sources.list())[1]).toMatchObject({ access: 'read-only', status: { writable: false } });
    // A refusal the browser keeps isn't asked again on a click
    expect((await sources.list())[1]?.status.asksAccess).toBeUndefined();
    await expect(errorOf(sources.checkWritable(await sources.open('rates')))).resolves.toMatchObject({
      code: Code.FAILED_PRECONDITION, message: 'Rates is read-only: save a copy to a source the app may write to',
    });
    expect(await kept(browser)).toBe('read-only');

    folder.permission = 'granted';
    await sources.checkWritable(await sources.open('rates'));
    expect(await kept(browser)).toBe('read-write');
    expect((await sources.list())[1]).toMatchObject({ access: 'read-write', status: { writable: true } });
  });

  it("answers Share for its dagboard from its folder, as the workspace's folder answers it, and asks for access again once it lapses", async () => {
    const { sources } = synced();
    const folder = repoFolder('Rates', 'rates');
    folder.put('dagboards/FX.dgb', DGB);
    await sources.add({ kind: 'folder', folder });

    expect(await sources.share('rates', 'FX')).toEqual({ where: 'folder', folder: 'Rates', access: 'granted', saved: true });
    expect(await sources.share('rates', 'Rates')).toEqual({ where: 'folder', folder: 'Rates', access: 'granted', saved: false });
    folder.permission = 'prompt';
    expect(await sources.share('rates', 'FX')).toEqual({ where: 'folder', folder: 'Rates', access: 'prompt' });
    await expect(errorOf(sources.share('other', 'FX'))).resolves.toMatchObject({ code: Code.NOT_FOUND });
  });

  it("keeps a read-only folder read-only while the browser can't tell, and turns it read-write where it allows writing", async () => {
    const { sources, browser } = synced();
    const folder = repoFolder('Rates', 'rates');
    folder.permission = 'prompt';
    expect(await sources.add({ kind: 'folder', folder })).toMatchObject({ access: 'read-only', status: { writable: false } });
    // The browser asks again, so the window offers to allow it, with the folder's handle, after each reload
    expect((await sources.list())[1]).toMatchObject({
      access: 'read-only', handle: folder, status: { error: 'Allow the app to use the folder Rates again', asksAccess: true },
    });

    // As one the switch of an earlier release turned read-only
    folder.permission = 'granted';
    expect((await sources.list())[1]).toMatchObject({ access: 'read-write', status: { writable: true } });
    await sources.checkWritable(await sources.open('rates'));
    expect(await kept(browser)).toBe('read-write');
  });
});

describe('a folder source in workspace format 4', () => {
  it("stays read-only where the browser lets the app write, over the folder's real sync, which writes nothing there", async () => {
    const browser = new ObjectStore({ driver: new MemoryDriver(new MemoryStorage()), persist: async () => false });
    const devices = new Map<string, MemoryDeviceStore>();
    const options: SyncedSourceOptions = {
      indexedDB: new IDBFactory(), timers: new ManualTimers(), observe: null, onError: () => {},
      devices: (name) => devices.get(name) ?? devices.set(name, new MemoryDeviceStore()).get(name)!,
    };
    const sources = new Sources({
      browser,
      drivers: [folderSources({
        synced: {
          keep: (handle) => keepSyncedChoice({ handle }, options), open: (record) => openSyncedSource(record, options), choice: (record) => syncedChoice(record, options),
        },
        libraries: () => ['examples', 'brickutils'],
      })],
      libraries: () => ['examples', 'brickutils'],
    });
    closing.push(() => sources.close(), () => browser.close());
    const folder = format4Folder('Rates', 'rates');
    folder.put('dagboards/FX.dgb', DGB);
    folder.take();
    expect(await sources.add({ kind: 'folder', folder })).toMatchObject({ access: 'read-only', library: 'rates' });
    // The folder's status finds it read-only, though the browser lets the app write there
    expect((await sources.list())[1]).toMatchObject({ access: 'read-only', status: { writable: false } });
    await expect(errorOf(sources.checkWritable(await sources.open('rates')))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect((await readRecords(browser))[0]?.access).toBe('read-only');
    expect(folder.take()).toEqual([]);
    expect(folder.files().has('pyproject.toml')).toBe(false);
  });
});

describe("a folder's declarations, checked against the app's environment release", () => {
  // The app's environment release, py-2026.11, with Pyodide's and webR's packages, and the
  // workspace's own pyenv.json, where a test gives one
  function checking(own?: Record<string, string>) {
    const browser = new ObjectStore({ driver: new MemoryDriver(new MemoryStorage()), persist: async () => false });
    const added: Record<string, string>[] = [];
    const sources = new Sources({
      browser,
      drivers: [folderSources({ synced: new FakeSynced(), libraries: () => ['examples', 'brickutils'] })],
      libraries: () => ['examples', 'brickutils'],
      environment: async () => ({ release: 'py-2026.11', base: ['numpy', 'pandas'], packages: ['scipy', 'statsmodels', 'scikit-learn'], libraries: {}, never: [] }),
      runtimes: () => [PYODIDE_PYTHON, WEBR_R],
      ...(own !== undefined && {
        workspacePyenv: { packages: async () => own, add: async (packages: Record<string, string>) => void added.push(packages) },
      }),
    });
    closing.push(() => sources.close(), () => browser.close());
    return { sources, added, preview: (folder: FolderHandle) => sources.preview({ kind: 'folder', folder }) };
  }
  const pyodide = (name: string) => PYODIDE_PYTHON.dependencies.find((dependency) => dependency.name === name)!.version;
  const json = (value: unknown) => JSON.stringify(value);

  it("refuses a format-4 library whose pyenv.json or renv.json needs a newer release, Python or package than the app's, naming each", async () => {
    const { sources, preview } = checking();
    const ahead = format4Folder('Ahead', 'ahead');
    ahead.put('pyenv.json', json({ format: 4, release: 'py-2026.10', python: '>=3.99', packages: { pandas: '>=99.0', scipy: '>=1.0', yfinance: '>=0.2' } }));
    // One environment release covers Python and R, so renv.json's newer one is the library's
    ahead.put('renv.json', json({ format: 4, release: 'py-2026.12' }));
    expect(await preview(ahead)).toMatchObject({
      workspace: 'py-2026.11', blocked: true,
      differences: [
        { kind: 'newer-release', release: 'py-2026.12', workspace: 'py-2026.11', required: true },
        { kind: 'not-allowed', package: 'yfinance' },
        { kind: 'floor', runtime: 'python', package: 'python', floor: '>=3.99', version: PYODIDE_PYTHON.languageVersion },
        { kind: 'floor', runtime: 'python', package: 'pandas', floor: '>=99.0', version: pyodide('pandas') },
      ],
    });
    ahead.put('pyenv.json', json({ format: 4, python: '>=3.99', packages: { pandas: '>=99.0', scipy: '>=1.0' } }));
    expect(await errorOf(sources.add({ kind: 'folder', folder: ahead }))).toMatchObject({
      code: Code.FAILED_PRECONDITION, message: "Ahead's renv.json requires the environment py-2026.12, and this app has py-2026.11: reload when the app offers a newer release",
    });
    ahead.put('renv.json', json({ format: 4, release: 'py-2026.10' }));
    expect(await errorOf(sources.add({ kind: 'folder', folder: ahead }))).toMatchObject({
      code: Code.FAILED_PRECONDITION,
      message: `Ahead's pyenv.json needs python >=3.99, and dagboard.ai's Python environment has ${PYODIDE_PYTHON.languageVersion}; `
        + `Ahead's pyenv.json needs pandas >=99.0, and dagboard.ai's Python environment has ${pyodide('pandas')}`,
    });
    // Accepted, it's added with the newer of its two releases, which the workspace's environment names as a need
    ahead.put('renv.json', json({ format: 4, release: 'py-2026.12' }));
    expect(await sources.add({ kind: 'folder', folder: ahead, acceptDifferences: true })).toMatchObject({ namespace: 'ahead' });
    expect(await sources.requiringLibraries()).toEqual([{ name: 'ahead', source: 'ahead', release: 'py-2026.12' }]);
    // Floors the release meets are no difference
    const met = format4Folder('Met', 'met');
    met.put('pyenv.json', json({ format: 4, release: 'py-2026.11', python: '>=3.11', packages: { numpy: '>=2.1.2', pandas: '>=2.2.3', scipy: '*' } }));
    expect(await preview(met)).toMatchObject({ differences: [], blocked: false });
  });

  it("checks a format-3 library's requires-python and dependencies, of the packages the environment holds, as before", async () => {
    const { preview } = checking();
    const old = repoFolder('Old', 'old');
    old.put('pyproject.toml', [
      '[project]', 'name = "old"', 'version = "0.1.0"', 'requires-python = ">=3.99"',
      'dependencies = ["pandas>=99.0", "numpy>=1.0", "yfinance>=0.2.40", "scipy>=99; sys_platform == \'linux\'"]',
      '', '[tool.bricks]', 'name = "old"', 'packages = ["scipy"]', 'requires-environment = "py-2026.10"', '',
    ].join('\n'));
    expect(await preview(old)).toMatchObject({
      blocked: true,
      differences: [
        { kind: 'floor', runtime: 'python', package: 'python', floor: '>=3.99', version: PYODIDE_PYTHON.languageVersion },
        { kind: 'floor', runtime: 'python', package: 'pandas', floor: '>=99.0', version: pyodide('pandas') },
      ],
    });
    // Without floors, [tool.bricks] reads as it did
    expect(await preview(repoFolder('Plain', 'plain'))).toMatchObject({ differences: [], blocked: false });
  });

  it("reads a format-4 R library's needs from renv.json, and warns where its DESCRIPTION doesn't agree with renv.json and settings.json", async () => {
    const { sources, preview } = checking();
    const folder = format4Folder('Rates', 'rates');
    folder.put('settings.json', json({ format: 4, version: '1.1.0', library: { python: 'rates', r: 'rrates' } }));
    folder.put('renv.json', json({ format: 4, r: '>=4.4', packages: { survival: '>=99.0', MASS: '*' } }));
    // The DESCRIPTION's dplyr is off webR's allow-list, but renv.json is what the app reads
    folder.put('logicbricks/r/rrates/DESCRIPTION', 'Package: rrates\nVersion: 1.0.0\nDepends: R (>= 4.3)\nImports: survival (>= 3.0), dplyr\n');
    expect(await preview(folder)).toMatchObject({
      blocked: true,
      differences: [
        { kind: 'floor', runtime: 'r', package: 'survival', floor: '>=99.0', version: '3.8-12', library: 'rrates' },
        { kind: 'mismatch', runtime: 'r', library: 'rrates', file: 'settings.json', declared: '1.1.0', described: '1.0.0' },
        { kind: 'mismatch', runtime: 'r', library: 'rrates', file: 'renv.json', declared: '>=4.4', described: '>=4.3' },
        { kind: 'mismatch', runtime: 'r', library: 'rrates', file: 'renv.json', package: 'MASS', declared: '*' },
        { kind: 'mismatch', runtime: 'r', library: 'rrates', file: 'renv.json', package: 'dplyr', described: '*' },
        { kind: 'mismatch', runtime: 'r', library: 'rrates', file: 'renv.json', package: 'survival', declared: '>=99.0', described: '>=3.0' },
      ],
    });
    expect(await errorOf(sources.add({ kind: 'folder', folder }))).toMatchObject({
      code: Code.FAILED_PRECONDITION, message: "Rates's renv.json needs survival >=99.0, and dagboard.ai's R environment has 3.8-12",
    });
    // Mismatches alone are warnings
    folder.put('renv.json', json({ format: 4, r: '>=4.4', packages: { survival: '>=3.0', MASS: '*' } }));
    expect(await preview(folder)).toMatchObject({ blocked: false, differences: expect.arrayContaining([expect.objectContaining({ kind: 'mismatch' })]) });
    // A package off webR's allow-list in renv.json is refused by that file
    folder.put('renv.json', json({ format: 4, packages: { ggplot2: '*' } }));
    expect(await errorOf(sources.add({ kind: 'folder', folder }))).toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "Rates's R library rrates's renv.json declares ggplot2 in packages, which isn't in dagboard.ai's R environment",
    });
    // Without renv.json, its DESCRIPTION declares what it needs, and only settings.json's version is compared
    folder.remove('renv.json');
    expect(await preview(folder)).toMatchObject({
      differences: [
        { kind: 'not-allowed', runtime: 'r', library: 'rrates', package: 'dplyr' },
        { kind: 'mismatch', runtime: 'r', library: 'rrates', file: 'settings.json', declared: '1.1.0', described: '1.0.0' },
      ],
    });
  });

  it("offers the packages its library declares that the workspace's own pyenv.json lacks, and adds those the user confirms", async () => {
    const own = { numpy: '>=2.0' };
    const { sources, added, preview } = checking(own);
    const folder = format4Folder('Models', 'models');
    folder.put('pyenv.json', json({ format: 4, packages: { scipy: '>=1.14', numpy: '>=2.1', statsmodels: '*' } }));
    expect(await preview(folder)).toMatchObject({
      differences: [], blocked: false, fixes: [{ package: 'scipy', version: '>=1.14' }, { package: 'statsmodels', version: '*' }],
    });
    // One that isn't a fix is refused, and nothing is added
    expect(await errorOf(sources.add({ kind: 'folder', folder, addPackages: ['scipy', 'pandas'] }))).toMatchObject({
      code: Code.INVALID_ARGUMENT, message: "pandas isn't a package Models's library declares and the workspace's pyenv.json lacks",
    });
    expect(await errorOf(sources.add({ kind: 'folder', folder, addPackages: 'scipy' as unknown as string[] }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(added).toEqual([]);
    expect(await sources.add({ kind: 'folder', folder, addPackages: ['scipy'] })).toMatchObject({ namespace: 'models' });
    expect(added).toEqual([{ scipy: '>=1.14' }]);
    // A package off the allow-list is no fix, and a format-3 library's [tool.bricks] packages are offered too
    const old = repoFolder('Old', 'old');
    old.put('pyproject.toml', '[project]\nname = "old"\ndependencies = ["statsmodels>=0.14"]\n\n[tool.bricks]\nname = "old"\npackages = ["statsmodels", "seaborn"]\n');
    expect(await preview(old)).toMatchObject({ fixes: [{ package: 'statsmodels', version: '>=0.14' }], blocked: true });
  });

  it("offers nothing where the workspace has no pyenv.json of its own", async () => {
    const folder = format4Folder('Models', 'models');
    expect(await checking().preview(folder)).not.toHaveProperty('fixes');
    const none = new Sources({
      browser: new ObjectStore({ driver: new MemoryDriver(new MemoryStorage()), persist: async () => false }),
      drivers: [folderSources({ synced: new FakeSynced(), libraries: () => [] })], libraries: () => [],
      workspacePyenv: { packages: async () => undefined, add: async () => expect.unreachable('nothing to add') },
    });
    closing.push(() => none.close());
    expect(await none.preview({ kind: 'folder', folder })).not.toHaveProperty('fixes');
    expect(await errorOf(none.add({ kind: 'folder', folder, addPackages: ['scipy'] }))).toMatchObject({ code: Code.INVALID_ARGUMENT });
  });
});

describe('the router', () => {
  it('offers folder sources where the app keeps folders', async () => {
    const store = new ObjectStore({ driver: new MemoryDriver(new MemoryStorage()), persist: async () => false });
    closing.push(() => store.close());
    const kinds = async (router: ReturnType<typeof createRouter>) =>
      ((await router.unary(SOURCES_LIST, {}, { metadata: {}, signal: new AbortController().signal })) as ListSourcesResponse).kinds;
    expect(await kinds(createRouter({ store, folder: { indexedDB: new IDBFactory(), timers: new ManualTimers(), observe: null, onError: () => {} } }))).toEqual(['folder']);
    expect(await kinds(createRouter({ store }))).toEqual([]);
  });
});
