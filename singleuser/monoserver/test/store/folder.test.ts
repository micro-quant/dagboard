// A folder's sync, over a folder in memory (memory-folder.ts) and workspaces in
// fake-indexeddb: the folder in the repo layout, zipped as the workspace's export and
// imported in another browser; first syncs onto an empty folder, a new repo's, one that keeps a
// workspace and one that doesn't; each rule of the sync both ways, with conflicts, deletes, bricks
// edited as .py files, data files, files it can't read and the export reminder; the library's
// name changed on either side; results kept with their dagboard; the README, kept in step until
// the user changes it, with the link to the repo the user pushes to; a folder in format 1's layout,
// upgraded once the user agrees; no access; a sync stopped half-way; two tabs; another tab's
// commit during a sync; awkward ids, on a folder that ignores case too; status; and the widgets
// installed, each in its folder, widgets/<type>/, each way, with those it can't
// take, pinned in the lock by their files with their references at their sources, without
// the sources they may come from, the workspace's own widgets, and the package files
// an earlier release kept, moved to their folders. They run over a folder on the device, and over a folder in each cloud drive's fake (drive-fakes.ts), where no access is
// no sign-in, and a folder moved or deleted is one in the drive's bin.

import type { JsonObject } from '@bufbuild/protobuf';
import { linkProvider, type HostedRepo } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { DRIVE_PROVIDERS, type DriveProvider } from '@microquant/contracts/storage';
import {
  NPM_REGISTRY, packageFileName, sha256Hex, widgetFilesSha256, widgetFolder, widgetFolderFiles, writePackageFile, type WidgetDraft,
} from '@microquant/contracts/widget-packages';
import type { WidgetPackage } from '@microquant/contracts/widgets';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256, unzip, zip } from '../../src/bundles/files.ts';
import { writeBundle } from '../../src/bundles/format.ts';
import { LOCK, lockFile, README, readLock, readmeText } from '../../src/bundles/repo.ts';
import { CASELESS } from '../../src/store/drive/index.ts';
import { IndexedDBDriver, StorageService, type FolderHandle, type FolderStatus, type ObjectChange, type StorageDriver, type SyncReport } from '../../src/store/index.ts';
import { InstalledWidgets, PackageSources } from '../../src/widgets/index.ts';
import {
  DAGBOARD, dagboardUsing, FUNCTION_INFO, PYODIDE_ID, R_ID, saveBrick, saveOldBrick, saveSettings, searchMetadata, SETTINGS_ID,
  SNAPSHOT, snapshot, USER_SETTINGS, workspace, type Workspace,
} from '../bundles/fixtures.ts';
import { Clock } from './folder-fakes.ts';
import { FakeDrive, FakeDriveFolder } from './drive-fakes.ts';
import { device, overDrive, tab, type Device, type Tab } from './folder-fixtures.ts';
import { MemoryFolder } from './memory-folder.ts';

type Folder = MemoryFolder | FakeDriveFolder;

// The names in a folder, its files' and its folders'
async function namesIn(folder: FolderHandle): Promise<string[]> {
  const found: string[] = [];
  for await (const { name } of folder.values()) {
    found.push(name);
  }
  return found;
}

// Each kind of folder the workspace can be kept in
const KINDS = ['device', ...DRIVE_PROVIDERS] as const;

describe.each(KINDS)('a folder %s', (kind: 'device' | DriveProvider) => {
  let clock: Clock;
  let drive: FakeDrive | undefined;
  beforeEach(() => {
    clock = new Clock();
    drive = kind === 'device' ? undefined : new FakeDrive(kind, { clock: clock.ms });
    overDrive(drive);
  });

  // A folder on the device, or in the drive, which compares names as it does
  const folderOf = (options: { caseless?: boolean } = {}) => (drive === undefined ? new MemoryFolder({ clock: clock.ms, ...options }) : drive.folder());

  // Keeps the tab's workspace in the folder too
  const use = (t: Tab, folder: Folder) => (folder instanceof FakeDriveFolder ? t.useDrive(folder.ref) : t.use(folder));

  // What the status says of the folder: in the drive, with its name
  const drives = (): { drive?: DriveProvider } => (drive === undefined ? {} : { drive: drive.provider });

  const USER = { favourites: ['dashboard:_root._private.D1'], siteAppearance: { colorScheme: 'dark', styles: { spotlightResults: 'contextual' } } };
  const REMINDER = { off: false, lastExport: '2026-10-18T10:00:00.000Z' };
  const LOOK = { primaryColor: 'teal' };

  const DOUBLE = 'def handle(x):\n    return 2 * x\n';
  const FIT = 'def handle(y):\n    return y\n';

  // D1 uses a temporary brick and a library brick, and has a snapshot; D2 uses a brick in a runtime
  // the catalogue doesn't have. The workspace has a data file, the user's settings, with this
  // browser's export reminder, and the appearance.
  async function sample(ws: Workspace): Promise<void> {
    await saveBrick(ws, '_private/double', DOUBLE);
    await saveBrick(ws, '_private/fit', FIT, R_ID);
    await saveDagboard(ws, 'D1', 'first', '_private/double', '_root.lib/examples/math.sqrt');
    await saveDagboard(ws, 'D2', 'second', '_private/fit');
    await ws.store.save({ type: SNAPSHOT, id: 'D1', object: snapshot(1) });
    await ws.store.write({ data: [{ path: 'prices.csv', bytes: new TextEncoder().encode('close\n1\n') }] });
    await saveSettings(ws, { userSettings: withStyles({ exportReminder: REMINDER }), appearance: LOOK });
  }

  // The sample's user settings, with these styles too
  const withStyles = (styles: JsonObject): JsonObject => ({ ...USER, siteAppearance: { ...USER.siteAppearance, styles: { ...USER.siteAppearance.styles, ...styles } } });

  // Saves a dagboard as studio does, which deletes its snapshot
  const saveDagboard = (ws: Workspace, id: string, description: string, ...bricks: string[]) =>
    ws.store.save({ type: DAGBOARD, id, object: dagboardUsing(...bricks), searchMetadata: searchMetadata(description) }, [{ type: SNAPSHOT, id }]);

  const deleteDagboard = (ws: Workspace, id: string) => ws.store.delete(DAGBOARD, id, [{ type: SNAPSHOT, id }]);

  // The folder as an export: its files, without the conflict copies or what the user keeps beside
  // them, and with the lock of a whole workspace's export, which says it's a backup
  const bundleOf = (folder: Folder) => zip(new Map([...folder.files()]
    .filter(([path]) => !path.startsWith('conflicts/') && path !== '.DS_Store')
    .map(([path, bytes]) => [path, path === LOCK ? asBackup(bytes) : path === README ? asExported(folder, bytes) : bytes])));

  function asBackup(bytes: Uint8Array): Uint8Array {
    const { edition, libraries, runtimes, widgets } = readLock(bytes);
    return lockFile({ libraries, runtimes, widgets }, edition, true);
  }

  // The README the sync writes in a drive's folder has the folder's link, which the export,
  // kept in no folder, leaves out
  function asExported(folder: Folder, bytes: Uint8Array): Uint8Array {
    if (!(folder instanceof FakeDriveFolder)) {
      return bytes;
    }
    const text = new TextDecoder().decode(bytes);
    const library = /^# (.*)\n/.exec(text)?.[1] ?? '';
    const git = /\(https:\/\/dagboard\.ai\/open\?src=git:([^/]+)\/([^)]+)\)/.exec(text);
    const repo = git === null ? undefined : ({ host: git[1], path: git[2] } as HostedRepo);
    return text === readmeText({ library, repo, drive: folder.ref }) ? new TextEncoder().encode(readmeText({ library, repo })) : bytes;
  }

  const tabsOf = async (ws: Workspace, id: string) => ((await ws.store.get(DAGBOARD, id)).object as { tabs: { name: string }[] }).tabs.map(({ name }) => name);

  // A dagboard's .dgb file
  const dgbOf = (folder: Folder, id: string) => folder.json(`dagboards/${id}.dgb`) as { title: string; description?: string; dagboard: JsonObject };

  const tabsIn = (folder: Folder, id: string) => (dgbOf(folder, id).dagboard.tabs as JsonObject[]).map(({ name }) => name);

  // Renames a dagboard's tab in the folder, as another device's save, or a git pull, would
  const editInFolder = (folder: Folder, id: string, tabName: string) =>
    folder.edit(`dagboards/${id}.dgb`, (file) => {
      (file.dagboard as JsonObject).tabs = [{ name: tabName }];
    });

  const editInBrowser = (ws: Workspace, id: string, tabName: string) =>
    ws.store.save({ type: DAGBOARD, id, object: { ...dagboardUsing('_private/double'), tabs: [{ name: tabName }] }, searchMetadata: searchMetadata(id) }, [{ type: SNAPSHOT, id }]);

  const stamp = () => clock.now().toISOString().replace(/:/g, '-');

  const NOTHING = { written: [], removed: [], imported: [], deleted: [], conflicts: [], skipped: [], deferred: false };

  async function rejection(promise: Promise<unknown>): Promise<RpcError> {
    const err = await promise.then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(RpcError);
    return err as RpcError;
  }

  // A sync that stops for the user's word, since it would delete in the browser what the folder no
  // longer has, `deleted` by path, and then the sync once they agree, which keeps a copy of each in
  // conflicts/<time>/
  async function confirmed(t: Tab, deleted: string[]): Promise<SyncReport | undefined> {
    const stopped = await t.driver.sync();
    expect(stopped).toMatchObject({ written: [], removed: [], imported: [], deleted: [], conflicts: [] });
    expect(stopped?.review?.deleted.map(({ path }) => path)).toEqual(deleted);
    expect(await t.driver.status()).toMatchObject({ review: stopped?.review });
    const report = await t.driver.sync({ confirm: true });
    expect(report?.conflicts).toEqual(expect.arrayContaining(deleted.map((path) => expect.stringMatching(new RegExp(`^conflicts/[^/]+/${path}`)))));
    expect(await t.driver.status()).not.toHaveProperty('review');
    return report;
  }

  // A device's tab with the sample, syncing with a new folder
  async function synced(options: { caseless?: boolean } = {}): Promise<{ on: Device; a: Tab; folder: Folder }> {
    const on = device();
    const a = tab(on, clock);
    await sample(a);
    const folder = folderOf(options);
    clock.tick();
    await use(a, folder);
    folder.take();
    clock.tick();
    return { on, a, folder };
  }

  // The repo layout's files of the sample
  const SAMPLE = [
    '.dagboard/bricks/double.json', '.dagboard/bricks/fit.json', '.dagboard/lock.json', '.dagboard/settings/appearance.json', '.dagboard/settings/user.json',
    '.dagboard/snapshots/D1.json', '.gitignore', 'README.md', 'dagboards/D1.dgb', 'dagboards/D2.dgb', 'data/prices.csv', 'pyproject.toml', 'workspace/__init__.py',
    'workspace/double.py', 'workspace/fit.py',
  ];

  describe("a folder's first sync", () => {
    it("gives an empty folder the workspace in the repo layout, so that the folder zipped is the workspace's export, byte for byte", async () => {
      const a = tab(device(), clock);
      await sample(a);
      const folder = folderOf();
      folder.put('.DS_Store', 'Finder');

      const report = await use(a, folder);

      expect(folder.paths()).toEqual(['.DS_Store', ...SAMPLE]);
      expect(Buffer.compare(bundleOf(folder), await a.bundles.export())).toBe(0);
      // The bricks as their code, and the dagboards naming them by their module path, relative
      expect(folder.text('workspace/double.py')).toBe(DOUBLE);
      expect(dgbOf(folder, 'D1')).toMatchObject({ title: 'D1', description: 'first' });
      expect(folder.text('dagboards/D1.dgb')).toContain('"functionId": "double"');
      expect(folder.text('dagboards/D1.dgb')).toContain('"functionId": "examples/math.sqrt"');
      // The derived files last, and nothing of sos's metadata or this browser's export reminder
      expect(folder.take().slice(-4)).toEqual(['write .gitignore', 'write workspace/__init__.py', 'write .dagboard/bricks/double.json', 'write .dagboard/bricks/fit.json']);
      expect([...folder.files().values()].map((bytes) => new TextDecoder().decode(bytes)).join()).not.toMatch(/mtimeUtc|"hash"|exportReminder/);
      expect(report).toEqual({
        ...NOTHING,
        written: [
          '.dagboard/settings/appearance.json', '.dagboard/settings/user.json', '.dagboard/snapshots/D1.json', 'dagboards/D1.dgb', 'dagboards/D2.dgb', 'data/prices.csv',
          'workspace/double.py', 'workspace/fit.py', '.dagboard/lock.json', 'pyproject.toml', 'README.md', '.gitignore', 'workspace/__init__.py',
          '.dagboard/bricks/double.json', '.dagboard/bricks/fit.json',
        ],
      });
      await expect(a.driver.status()).resolves.toEqual({
        location: 'folder', folder: 'workspace', ...drives(), access: 'granted', lastSync: clock.now().toISOString(), conflicts: 0, skipped: 0,
      } satisfies FolderStatus);
    });

    it('leaves a folder that another browser imports as an export', async () => {
      const { a, folder } = await synced();
      const other = workspace();
      await other.bundles.import(bundleOf(folder), 'replace');
      expect(Buffer.compare(await other.bundles.export(), await a.bundles.export())).toBe(0);
    });

    it('keeps where the dagboards from outside came from in .dagboard/sources.json, each way', async () => {
      const { a, folder } = await synced();
      const sources = { dagboards: { D1: { bricks: { double: 'hash' }, file: 'shared.zip', trusted: '2026-10-20T08:00:00.000Z' } } };
      await a.store.save({ type: 'google.protobuf.Struct', id: 'dagboard.sources', object: { '@type': 'google.protobuf.Struct', ...sources } });
      clock.tick();
      expect(await a.driver.sync()).toMatchObject({ written: ['.dagboard/sources.json'], imported: [] });
      expect(folder.json('.dagboard/sources.json')).toEqual(sources);
      expect(Buffer.compare(bundleOf(folder), await a.bundles.export())).toBe(0);
      // Trusted again on another device
      clock.tick();
      folder.edit('.dagboard/sources.json', (file) => {
        (file.dagboards as { D1: { trusted: string } }).D1.trusted = '2026-10-21T00:00:00.000Z';
      });
      expect(await a.driver.sync()).toMatchObject({ imported: ['.dagboard/sources.json'] });
      expect(await a.bundles.source('D1')).toMatchObject({ file: 'shared.zip', trusted: '2026-10-21T00:00:00.000Z' });
      // A file that doesn't hold them is skipped, and the working copy keeps its own
      clock.tick();
      folder.put('.dagboard/sources.json', '{"dagboards": {"D1": {"file": 1}}}');
      expect(await a.driver.sync()).toMatchObject({ imported: [], skipped: ['.dagboard/sources.json'] });
      expect(await a.bundles.source('D1')).toMatchObject({ trusted: '2026-10-21T00:00:00.000Z' });
      clock.tick();
      folder.remove('.dagboard/sources.json');
      expect(await confirmed(a, ['.dagboard/sources.json'])).toMatchObject({ deleted: ['.dagboard/sources.json'] });
      expect(await a.bundles.source('D1')).toBeNull();
    });

    it("takes a new repo's folder, with a README and a licence, and keeps the README", async () => {
      const a = tab(device(), clock);
      await sample(a);
      const folder = folderOf();
      folder.put('README.md', '# Mine\n');
      folder.put('LICENSE', 'MIT');
      folder.put('.git/HEAD', 'ref: refs/heads/main\n');

      await use(a, folder);

      expect(folder.text('README.md')).toBe('# Mine\n');
      expect(folder.paths()).toContain('LICENSE');
      expect(folder.paths()).toContain('workspace/double.py');
    });

    it('refuses a folder with other files and no workspace, choosing nothing', async () => {
      const a = tab(device(), clock);
      await sample(a);
      for (const [path, text] of [['notes/todo.txt', 'x'], ['pyproject.toml', '[project]\nname = "mine"\n']]) {
        const folder = folderOf();
        folder.put(path, text);
        const err = await rejection(use(a, folder));
        expect(err.code).toBe(Code.FAILED_PRECONDITION);
        expect(err.message).toBe(`The folder ${folder.name} has other files, and no workspace: choose an empty folder, or one that keeps a workspace`);
        expect(folder.paths()).toEqual([path]);
      }
      await expect(a.driver.status()).resolves.toEqual({ location: 'browser' });
    });

    it('refuses a folder that keeps a workspace of a newer format, and stops syncing one that becomes one', async () => {
      const a = tab(device(), clock);
      const folder = folderOf();
      folder.put('pyproject.toml', '[tool.bricks]\nname = "workspace"\n');
      folder.put('.dagboard/lock.json', JSON.stringify({ format: 5, edition: 'single-user' }));
      const err = await rejection(use(a, folder));
      expect(err.code).toBe(Code.FAILED_PRECONDITION);
      expect(err.message).toMatch(/^The folder workspace keeps a workspace of a newer release of the app, which this one can't sync: the workspace has format version 5/);
      await expect(a.driver.status()).resolves.toEqual({ location: 'browser' });

      const { a: b, folder: kept } = await synced();
      kept.edit('.dagboard/lock.json', (lock) => {
        lock.format = 5;
      });
      await saveDagboard(b, 'D3', 'third');
      expect((await rejection(b.driver.sync())).code).toBe(Code.FAILED_PRECONDITION);
      expect(kept.take()).toEqual([]);
    });

    it('refuses a folder in workspace format 4, which the app reads and doesn\'t write yet, and stops syncing one that becomes one', async () => {
      const a = tab(device(), clock);
      for (const [path, text] of [['settings.json', '{"format": 4}'], ['logicbricks/python/workspace/double.py', DOUBLE], ['.dagboard/lock.json', '{"format": 4}']]) {
        const folder = folderOf();
        folder.put(path!, text!);
        const err = await rejection(use(a, folder));
        expect(err.code, path).toBe(Code.FAILED_PRECONDITION);
        expect(err.message, path).toMatch(/^The folder workspace( \d)? is in workspace format 4, which this release of the app reads but doesn't write yet: /);
        await expect(a.driver.status()).resolves.toEqual({ location: 'browser' });
        expect(folder.take()).toEqual([]);
      }

      // By its files, or its lock, as a newer release leaves it
      for (const change of [(kept: ReturnType<typeof folderOf>) => kept.put('pyenv.json', '{"format": 4}'), (kept: ReturnType<typeof folderOf>) => kept.edit('.dagboard/lock.json', (lock) => {
        lock.format = 4;
      })]) {
        const { a: b, folder: kept } = await synced();
        change(kept);
        kept.take();
        await saveDagboard(b, 'D3', 'third');
        const stopped = await rejection(b.driver.sync());
        expect(stopped.code).toBe(Code.FAILED_PRECONDITION);
        expect(stopped.message).toContain("is in workspace format 4, which this release of the app reads but doesn't write yet");
        expect(kept.take()).toEqual([]);
      }
    });

    it('reads a folder in workspace format 4 read-only, as a source does, its bricks from logicbricks/python/<library>/, writing nothing there', async () => {
      const { folder } = await synced();
      // The sample's workspace, as a newer release keeps it in format 4
      for (const [path, bytes] of folder.files()) {
        if (path.startsWith('workspace/')) {
          folder.put(`logicbricks/python/${path}`, bytes);
          folder.remove(path);
        }
      }
      folder.remove('pyproject.toml');
      folder.put('settings.json', '{"format": 4, "library": {"python": "workspace"}}');
      folder.edit('.dagboard/lock.json', (lock) => {
        lock.format = 4;
      });
      folder.take();
      clock.tick();

      const reader = tab(device(), clock, { readOnly: true });
      await use(reader, folder);
      const bricks = async () => (await reader.registry.temporaryBricks()).map(({ functionId, info }) => [functionId, info.code]).sort();
      expect(await bricks()).toEqual([['_private/double', DOUBLE], ['_private/fit', FIT]]);
      expect((await reader.store.list(DAGBOARD)).map(({ id }) => id).sort()).toEqual(['D1', 'D2']);
      expect(folder.take()).toEqual([]);

      // The folder's changes come in, a brick changed, one added and one removed, and nothing goes out
      folder.put('logicbricks/python/workspace/double.py', 'def handle(x, y):\n    return 2 * x + y\n');
      folder.put('logicbricks/python/workspace/txt/upper.py', 'def handle(text):\n    return text.upper()\n');
      folder.remove('logicbricks/python/workspace/fit.py');
      clock.tick();
      await reader.driver.sync();
      expect(await bricks()).toEqual([['_private/double', 'def handle(x, y):\n    return 2 * x + y\n'], ['_private/txt.upper', 'def handle(text):\n    return text.upper()\n']]);
      expect(folder.take()).toEqual([]);
      expect(folder.files().has('pyproject.toml')).toBe(false);
    });

    it('refuses a folder the app may not write', async () => {
      const a = tab(device(), clock);
      const folder = folderOf();
      folder.permission = 'prompt';
      expect((await rejection(use(a, folder))).code).toBe(Code.PERMISSION_DENIED);
      await expect(a.driver.status()).resolves.toEqual({ location: 'browser' });
    });

    it('merges a folder that keeps the workspace: each side gets what the other has, and of two versions the newer wins, with the other as a conflict copy', async () => {
      const { a, folder } = await synced();
      // Another device, whose D2 is newer, which has a D3, and the same data file
      const b = tab(device(), clock);
      await editInBrowser(b, 'D2', 'Theirs');
      await saveDagboard(b, 'D3', 'third', '_private/double');
      await b.store.write({ data: [{ path: 'prices.csv', bytes: new TextEncoder().encode('close\n1\n') }] });
      const ours = folder.text('dagboards/D2.dgb');
      clock.tick();

      const report = await use(b, folder);

      expect(report.conflicts).toEqual([`conflicts/${stamp()}/dagboards/D2.dgb`]);
      expect(folder.text(report.conflicts[0])).toBe(ours);
      expect(report.imported).toEqual([
        '.dagboard/settings/appearance.json', '.dagboard/settings/user.json', '.dagboard/snapshots/D1.json', 'dagboards/D1.dgb',
        'workspace/double.py', 'workspace/fit.py',
      ]);
      expect(report.written).toEqual(['dagboards/D2.dgb', 'dagboards/D3.dgb']);
      expect(await tabsOf(b, 'D2')).toEqual(['Theirs']);
      // B takes A's bricks with the metadata the folder keeps for them, and the workspace's part of
      // A's settings, A's favourites, without A's theme, search or export reminder, which are A's device's
      expect(await b.registry.temporaryBricks()).toEqual(await a.registry.temporaryBricks());
      const theirs = (await a.store.get(USER_SETTINGS, SETTINGS_ID)).object as JsonObject;
      expect((await b.store.get(USER_SETTINGS, SETTINGS_ID)).object).toEqual({ ...theirs, siteAppearance: null });

      clock.tick();
      const back = await a.driver.sync();
      expect(back).toMatchObject({ imported: ['dagboards/D2.dgb', 'dagboards/D3.dgb'], written: [], conflicts: [] });
      expect(Buffer.compare(await a.bundles.export(), await b.bundles.export())).toBe(0);
      await expect(b.driver.status()).resolves.toMatchObject({ conflicts: 1 });
    });
  });

  describe('later syncs', () => {
    it('write what the user saves, and nothing at all when nothing changed', async () => {
      const { a, folder } = await synced();
      // D1 no longer uses the examples library, which leaves the lock
      await editInBrowser(a, 'D1', 'Edited');

      expect(await a.driver.sync()).toMatchObject({ written: ['dagboards/D1.dgb', '.dagboard/lock.json'], removed: ['.dagboard/snapshots/D1.json'] });
      expect(folder.json('.dagboard/lock.json')).toMatchObject({ libraries: [] });
      expect(tabsIn(folder, 'D1')).toEqual(['Edited']);
      expect(Buffer.compare(bundleOf(folder), await a.bundles.export())).toBe(0);
      folder.take();

      clock.tick();
      expect(await a.driver.sync()).toEqual(NOTHING);
      expect(folder.take()).toEqual([]);
    });

    it('bring in a file changed in the folder, with the metadata a save gives it, and each tab hears of it once', async () => {
      const { on, a, folder } = await synced();
      const b = tab(on, clock);
      const heard: ObjectChange[] = [];
      const heardThere: ObjectChange[] = [];
      a.store.onChange((change) => heard.push(change));
      b.store.onChange((change) => heardThere.push(change));
      editInFolder(folder, 'D2', 'Elsewhere');
      clock.tick();

      expect(await a.driver.sync()).toMatchObject({ imported: ['dagboards/D2.dgb'], written: [], conflicts: [] });

      const { object, metadata } = await a.store.get(DAGBOARD, 'D2');
      expect(await tabsOf(a, 'D2')).toEqual(['Elsewhere']);
      const fresh = workspace({ now: clock.now });
      const saved = await fresh.store.save({ type: DAGBOARD, id: 'D2', object: object!, searchMetadata: { singleValue: searchMetadata('second').singleValue, multiValue: {} } });
      expect(metadata).toEqual(saved);
      await vi.waitFor(() => expect(heardThere).toHaveLength(1));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(heard).toEqual([{ event: 'update', type: DAGBOARD, id: 'D2' }]);
      expect(heardThere).toEqual([{ event: 'update', type: DAGBOARD, id: 'D2' }]);
      expect(await tabsOf(b, 'D2')).toEqual(['Elsewhere']);
    });

    it("take a dagboard's description, icon and tags from its file, and a dagboard added by hand", async () => {
      const { a, folder } = await synced();
      folder.edit('dagboards/D1.dgb', (file) => {
        file.description = 'renamed';
        file.tags = ['prices'];
      });
      folder.put('dagboards/D9.dgb', JSON.stringify({ format: 'dgb/1', title: 'D9', dagboard: { dag: { nodes: {} }, tabs: [{ name: 'Main' }] } }));
      clock.tick();

      expect(await a.driver.sync()).toMatchObject({ imported: ['dagboards/D1.dgb', 'dagboards/D9.dgb'], written: [] });
      expect((await a.store.get(DAGBOARD, 'D1')).metadata.searchMetadata).toEqual(searchMetadata('renamed', 'prices'));
      expect((await a.store.get(DAGBOARD, 'D9')).metadata.searchMetadata).toBeNull();
    });

    it("bring in a brick's code edited in the folder, with the metadata its runtime reads, and bricks added by hand, leaving the package's other modules alone", async () => {
      const { a, folder } = await synced();
      folder.put('workspace/double.py', 'def handle(x, y):\n    return 2 * x + y\n');
      folder.put('workspace/txt/upper.py', 'def handle(text):\n    return text.upper()\n');
      folder.put('workspace/helpers.py', 'def twice(x):\n    return 2 * x\n');
      folder.put('workspace/test_double.py', 'def handle(x):\n    assert True\n');
      folder.put('workspace/_private.py', 'def handle(x):\n    return x\n');
      clock.tick();

      const report = await a.driver.sync();

      expect(report).toMatchObject({ imported: ['workspace/double.py', 'workspace/txt/upper.py'], skipped: [], conflicts: [] });
      expect(report?.written).toEqual(['workspace/txt/__init__.py', '.dagboard/bricks/double.json', '.dagboard/bricks/txt/upper.json']);
      const bricks = new Map((await a.registry.temporaryBricks()).map(({ functionId, info }) => [functionId, info]));
      expect([...bricks.keys()].sort()).toEqual(['_private/double', '_private/fit', '_private/txt.upper']);
      expect(bricks.get('_private/double')?.metadata?.inputs.map(({ name }) => name)).toEqual(['x', 'y']);
      expect(bricks.get('_private/double')?.metadata?.runtimeEnvId).toMatchObject(PYODIDE_ID);
      expect(bricks.get('_private/txt.upper')?.code).toBe('def handle(text):\n    return text.upper()\n');
      // The package's modules that aren't bricks stay the folder's, and the export leaves them out
      expect(folder.text('workspace/helpers.py')).toBe('def twice(x):\n    return 2 * x\n');
      clock.tick();
      expect(await a.driver.sync()).toEqual(NOTHING);
      const other = workspace();
      await other.bundles.import(bundleOf(folder), 'replace');
      expect((await other.registry.temporaryBricks()).map(({ functionId }) => functionId).sort()).toEqual([...bricks.keys()].sort());
    });

    it("remove a package folder's empty __init__.py once its last brick goes, with the folder, and keep one that holds more", async () => {
      const { a, folder } = await synced();
      await saveBrick(a, '_private/txt.upper', DOUBLE);
      await saveBrick(a, '_private/deep.er.most', DOUBLE);
      await saveBrick(a, '_private/kept.one', DOUBLE);
      clock.tick();
      await a.driver.sync();
      folder.put('workspace/kept/helpers.py', 'def twice(x):\n    return 2 * x\n');
      clock.tick();
      await a.driver.sync();
      for (const brick of ['txt.upper', 'deep.er.most', 'kept.one']) {
        await a.registry.deleteTemporary(`_private/${brick}`);
      }
      clock.tick();

      const report = await a.driver.sync();

      expect(report?.removed).toEqual(expect.arrayContaining([
        'workspace/txt/__init__.py', 'workspace/deep/er/__init__.py', 'workspace/deep/__init__.py', '.dagboard/bricks/txt/upper.json',
      ]));
      expect(report?.removed).not.toContain('workspace/kept/__init__.py');
      expect(folder.paths().filter((path) => path.startsWith('workspace/') || path.startsWith('.dagboard/bricks/'))).toEqual([
        '.dagboard/bricks/double.json', '.dagboard/bricks/fit.json', 'workspace/__init__.py', 'workspace/double.py', 'workspace/fit.py',
        'workspace/kept/__init__.py', 'workspace/kept/helpers.py',
      ]);
      if (folder instanceof MemoryFolder) {
        // The folders go too, not just their files
        const names = async (path: string) => {
          let dir: FolderHandle = folder;
          for (const name of path.split('/')) dir = await dir.getDirectoryHandle(name);
          return namesIn(dir);
        };
        expect((await names('workspace')).sort()).toEqual(['__init__.py', 'double.py', 'fit.py', 'kept']);
        expect((await names('.dagboard/bricks')).sort()).toEqual(['double.json', 'fit.json']);
      }
      clock.tick();
      expect(await a.driver.sync()).toEqual(NOTHING);
    });

    it('tell the window which bricks and dagboards a sync brought in, once it listens, until it stops listening', async () => {
      const { a, folder } = await synced();
      const listening = new AbortController();
      const changes = new StorageService(a.store, a.driver).changes(listening.signal);
      expect((await changes.next()).value).toEqual({ bricks: [], dagboards: [], listening: true });

      folder.put('workspace/double.py', 'def handle(x, y):\n    return 2 * x + y\n');
      folder.put('workspace/txt/upper.py', 'def handle(text):\n    return text.upper()\n');
      editInFolder(folder, 'D2', 'Elsewhere');
      clock.tick();
      const next = changes.next();
      expect(await a.driver.sync()).toMatchObject({ imported: ['dagboards/D2.dgb', 'workspace/double.py', 'workspace/txt/upper.py'] });
      const { value } = await next;
      expect([...(value as { bricks: string[] }).bricks].sort()).toEqual(['_private/double', '_private/txt.upper']);
      expect((value as { dagboards: string[] }).dagboards).toEqual(['_private/D2']);

      const last = changes.next();
      listening.abort();
      expect(await last).toEqual({ done: true, value: undefined });
    });

    it("keep a brick the app saved under a name bridge-core doesn't find as one, such as _helper, a brick on another device and in the folder's zip", async () => {
      const { a, folder } = await synced();
      await saveBrick(a, '_private/_helper', 'def handle(x):\n    return x\n');
      clock.tick();
      expect(await a.driver.sync()).toMatchObject({ written: ['workspace/_helper.py', '.dagboard/bricks/_helper.json'] });

      const b = tab(device(), clock);
      await use(b, folder);
      expect((await b.registry.temporaryBricks()).map(({ functionId }) => functionId)).toContain('_private/_helper');
      const other = workspace();
      await other.bundles.import(bundleOf(folder), 'replace');
      expect((await other.registry.temporaryBricks()).map(({ functionId }) => functionId)).toContain('_private/_helper');
    });

    it("take a brick's metadata from .dagboard/bricks/ when it's of the brick's code, and skip a brick its runtime can't read until it's fixed", async () => {
      const on = device();
      const readMetadata = vi.fn(async (code: string) => {
        if (code.includes('syntax error')) {
          throw new RpcError(Code.NOT_FOUND, 'could not retrieve meta data from worker: SyntaxError');
        }
        return b.bundles.readMetadata(code);
      });
      const b = tab(on, clock, { repo: { appLibraries: () => b.bundles.appLibraries(), lock: (d, f) => b.bundles.lock(d, f), readMetadata } });
      const { folder } = await synced();
      clock.tick();

      await use(b, folder);
      expect(readMetadata).not.toHaveBeenCalled();
      expect((await b.registry.temporaryBricks()).map(({ functionId }) => functionId)).toEqual(['_private/double', '_private/fit']);

      folder.put('workspace/double.py', 'def handle(x):\n    syntax error\n');
      clock.tick();
      expect(await b.driver.sync()).toMatchObject({ imported: [], skipped: ['workspace/double.py'] });
      expect((await b.registry.temporaryBricks()).find(({ functionId }) => functionId === '_private/double')?.info.code).toBe(DOUBLE);
      await expect(b.driver.status()).resolves.toMatchObject({ skipped: 1 });

      folder.put('workspace/double.py', 'def handle(x):\n    return 3 * x\n');
      clock.tick();
      expect(await b.driver.sync()).toMatchObject({ imported: ['workspace/double.py'], skipped: [] });
      expect(readMetadata).toHaveBeenCalledTimes(2);
    });

    it('pick up the data files added by hand, by listing the folders, and leave the rest alone', async () => {
      const { a, folder } = await synced();
      folder.put('data/more/new.csv', 'a\n');
      folder.put('README.txt', 'not part of the workspace');
      folder.put('dagboards/notes.txt', 'nor this');

      expect(await a.driver.sync()).toMatchObject({ imported: ['data/more/new.csv'], written: [], skipped: [] });
      expect(await a.store.dataPaths()).toEqual(['more/new.csv', 'prices.csv']);
      expect(folder.text('README.txt')).toBe('not part of the workspace');
      expect(folder.text('dagboards/notes.txt')).toBe('nor this');
    });

    it('copy the older of two changes to conflicts/<time>/<path>, whichever side it is on, and count the copies in the folder', async () => {
      const { a, folder } = await synced();
      // The folder's change, then the browser's
      editInFolder(folder, 'D1', 'Folder');
      const folderD1 = folder.text('dagboards/D1.dgb');
      clock.tick();
      await editInBrowser(a, 'D1', 'Browser');
      // The browser's change, then the folder's
      clock.tick();
      await editInBrowser(a, 'D2', 'Browser');
      clock.tick();
      editInFolder(folder, 'D2', 'Folder');
      clock.tick();

      const report = await a.driver.sync();

      expect(report?.conflicts).toEqual([`conflicts/${stamp()}/dagboards/D1.dgb`, `conflicts/${stamp()}/dagboards/D2.dgb`]);
      expect(folder.text(`conflicts/${stamp()}/dagboards/D1.dgb`)).toBe(folderD1);
      expect((folder.json(`conflicts/${stamp()}/dagboards/D2.dgb`) as { dagboard: { tabs: unknown } }).dagboard.tabs).toEqual([{ name: 'Browser' }]);
      expect(await tabsOf(a, 'D1')).toEqual(['Browser']);
      expect(await tabsOf(a, 'D2')).toEqual(['Folder']);
      expect(tabsIn(folder, 'D1')).toEqual(['Browser']);
      await expect(a.driver.status()).resolves.toMatchObject({ conflicts: 2 });
      // The conflict copies aren't part of the export
      expect(Buffer.compare(bundleOf(folder), await a.bundles.export())).toBe(0);

      folder.remove('conflicts');
      clock.tick();
      await a.driver.sync();
      await expect(a.driver.status()).resolves.toMatchObject({ conflicts: 0 });
    });

    it('take the same change made on both sides as no conflict, however the file is laid out', async () => {
      const { a, folder } = await synced();
      await editInBrowser(a, 'D1', 'Same');
      folder.put('dagboards/D1.dgb', JSON.stringify({
        title: 'D1', format: 'dgb/1', description: 'D1', icon: 'tabler:layout-dashboard', dagboard: { ...dagboardUsing('workspace/double'), '@type': undefined, tabs: [{ name: 'Same' }] },
      }));
      clock.tick();
      const report = await a.driver.sync();
      expect(report).toMatchObject({ conflicts: [], imported: [] });
      expect(report?.written).not.toContain('dagboards/D1.dgb');
    });

    it("delete both ways, and a dagboard's snapshot follows it", async () => {
      const { a, folder } = await synced();
      await deleteDagboard(a, 'D2');
      await a.registry.deleteTemporary('_private/fit');
      folder.remove('dagboards/D1.dgb');
      folder.remove('.dagboard/snapshots/D1.json');
      folder.remove('workspace/double.py');
      clock.tick();

      expect(await confirmed(a, ['dagboards/D1.dgb', 'workspace/double.py'])).toMatchObject({
        removed: ['dagboards/D2.dgb', 'workspace/fit.py', '.dagboard/bricks/double.json', '.dagboard/bricks/fit.json'],
        deleted: ['.dagboard/snapshots/D1.json', 'dagboards/D1.dgb', 'workspace/double.py'],
        written: ['.dagboard/lock.json'],
      });
      expect(await a.store.list(DAGBOARD)).toEqual([]);
      expect(await a.store.list(SNAPSHOT)).toEqual([]);
      expect(await a.store.list(FUNCTION_INFO)).toEqual([]);
      expect(folder.paths().filter((path) => /^(dagboards|workspace|\.dagboard\/(snapshots|bricks))\//.test(path))).toEqual(['workspace/__init__.py']);
    });

    it('keep a change made on one side to what the other deleted', async () => {
      const { a, folder } = await synced();
      await deleteDagboard(a, 'D1');
      editInFolder(folder, 'D1', 'Kept');
      folder.remove('dagboards/D2.dgb');
      clock.tick();
      await editInBrowser(a, 'D2', 'Kept');
      clock.tick();

      // D1's snapshot in the folder is of the DAG before the folder's change, so it goes
      expect(await a.driver.sync()).toMatchObject({
        imported: ['dagboards/D1.dgb'], written: ['dagboards/D2.dgb'], removed: expect.arrayContaining(['.dagboard/snapshots/D1.json']), conflicts: [],
      });
      expect(await a.store.list(SNAPSHOT)).toEqual([]);
      expect(await tabsOf(a, 'D1')).toEqual(['Kept']);
      expect(tabsIn(folder, 'D2')).toEqual(['Kept']);
    });

    it("make a snapshot follow its dagboard, so that it matches the DAG it's shown with", async () => {
      const { a, folder } = await synced();
      // The browser computed D1 again, and another device saved D1, which deleted its snapshot
      await a.store.save({ type: SNAPSHOT, id: 'D1', object: snapshot(5) });
      clock.tick();
      editInFolder(folder, 'D1', 'Elsewhere');
      folder.remove('.dagboard/snapshots/D1.json');
      clock.tick();

      expect(await a.driver.sync()).toMatchObject({ imported: ['dagboards/D1.dgb'], deleted: ['.dagboard/snapshots/D1.json'], conflicts: [], written: [] });
      expect(await a.store.list(SNAPSHOT)).toEqual([]);
    });

    it("drop a dagboard's snapshot when the folder changes the dagboard and leaves its snapshot, as a git pull or the account's tools do", async () => {
      const { a, folder } = await synced();
      editInFolder(folder, 'D1', 'Elsewhere');
      clock.tick();

      expect(await a.driver.sync()).toMatchObject({ imported: ['dagboards/D1.dgb'], deleted: ['.dagboard/snapshots/D1.json'], removed: ['.dagboard/snapshots/D1.json'], conflicts: [] });
      expect(await tabsOf(a, 'D1')).toEqual(['Elsewhere']);
      expect(await a.store.list(SNAPSHOT)).toEqual([]);
      expect(folder.paths()).not.toContain('.dagboard/snapshots/D1.json');
      expect(await a.driver.sync()).toMatchObject({ imported: [], deleted: [], written: [], removed: [] });
    });

    it("drop a dagboard's snapshot when the folder removes the dagboard and leaves its snapshot, so a later dagboard of its name doesn't open with it", async () => {
      const { a, folder } = await synced();
      folder.remove('dagboards/D1.dgb');
      clock.tick();

      expect(await confirmed(a, ['dagboards/D1.dgb'])).toMatchObject({ deleted: expect.arrayContaining(['dagboards/D1.dgb', '.dagboard/snapshots/D1.json']), removed: ['.dagboard/snapshots/D1.json'] });
      expect((await a.store.list(DAGBOARD)).map(({ id }) => id)).toEqual(['D2']);
      expect(await a.store.list(SNAPSHOT)).toEqual([]);
      expect(folder.paths()).not.toContain('.dagboard/snapshots/D1.json');
    });

    it('write back a data file removed from the folder, since the workspace keeps its data files', async () => {
      const { a, folder } = await synced();
      folder.remove('data/prices.csv');
      clock.tick();
      expect(await a.driver.sync()).toMatchObject({ written: ['data/prices.csv'], deleted: [] });
      expect(folder.text('data/prices.csv')).toBe('close\n1\n');
      expect(await a.store.dataPaths()).toEqual(['prices.csv']);
    });

    it("leave the files it can't read where they are, count them, and take each once it can be read", async () => {
      const { a, folder } = await synced();
      const before = await a.bundles.export();
      folder.put('dagboards/broken.dgb', '{"title": "broken", ');
      folder.put('dagboards/Wrong.dgb', JSON.stringify({ format: 'dgb/1', title: 'D1', dagboard: {} }));
      folder.put('dagboards/Next.dgb', JSON.stringify({ format: 'dgb/2', title: 'Next', dagboard: {} }));
      folder.edit('.dagboard/settings/user.json', (file) => {
        file.id = 'someone.else';
      });
      clock.tick();

      const report = await a.driver.sync();

      expect(report?.skipped.sort()).toEqual(['.dagboard/settings/user.json', 'dagboards/Next.dgb', 'dagboards/Wrong.dgb', 'dagboards/broken.dgb']);
      expect(report).toMatchObject({ imported: [], deleted: [], removed: [], written: [] });
      await expect(a.driver.status()).resolves.toMatchObject({ skipped: 4 });
      expect(Buffer.compare(await a.bundles.export(), before)).toBe(0);
      expect(folder.text('dagboards/broken.dgb')).toBe('{"title": "broken", ');

      folder.put('dagboards/broken.dgb', JSON.stringify({ format: 'dgb/1', title: 'broken', dagboard: { tabs: [{ name: 'Fixed' }] } }));
      clock.tick();
      expect(await a.driver.sync()).toMatchObject({ imported: ['dagboards/broken.dgb'] });
      await expect(a.driver.status()).resolves.toMatchObject({ skipped: 3 });
    });

    it("keep the browser's own device settings, both ways, and take only the workspace's from the folder", async () => {
      const { a, folder } = await synced();
      // A file as an earlier release wrote it, with another device's theme, search and reminder,
      // and another favourite
      folder.edit('.dagboard/settings/user.json', (file) => {
        (file.userSettings as JsonObject).favourites = ['dagboard:D1', 'dagboard:D2'];
        (file.userSettings as JsonObject).siteAppearance = { colorScheme: 'light', styles: { spotlightResults: 'global', exportReminder: { off: true } } };
      });
      clock.tick();
      expect(await a.driver.sync()).toMatchObject({ imported: ['.dagboard/settings/user.json'] });
      expect((await a.store.get(USER_SETTINGS, SETTINGS_ID)).object).toMatchObject({
        favourites: ['dashboard:_root._private.D1', 'dashboard:_root._private.D2'],
        siteAppearance: { colorScheme: 'dark', styles: { spotlightResults: 'contextual', exportReminder: REMINDER } },
      });
      // A change to the device's settings alone writes nothing
      await saveSettings(a, { userSettings: { ...USER, favourites: ['dashboard:_root._private.D1', 'dashboard:_root._private.D2'], siteAppearance: { colorScheme: 'light', styles: { tipsOff: true } } } });
      clock.tick();
      expect(await a.driver.sync()).toEqual(NOTHING);
      // and what the browser writes holds none of them
      await saveSettings(a, { userSettings: { ...USER, siteAppearance: { colorScheme: 'light', styles: { exportReminder: { off: false, lastExport: 'now' } } } } });
      clock.tick();
      expect(await a.driver.sync()).toMatchObject({ written: ['.dagboard/settings/user.json'] });
      expect(folder.json('.dagboard/settings/user.json')).toEqual({ id: SETTINGS_ID, userSettings: { favourites: ['dagboard:D1'] } });
    });

    it("keep each device's own settings, such as its theme and tips, when two devices keep the same folder, and share the workspace's", async () => {
      const { a, folder } = await synced();
      const b = tab(device(), clock);
      await use(b, folder);
      const own = async (t: Tab) => (await t.store.get(USER_SETTINGS, SETTINGS_ID)).object as JsonObject;
      // B takes the workspace's favourite, and none of A's theme or search
      expect(await own(b)).toMatchObject({ favourites: ['dashboard:_root._private.D1'], siteAppearance: null });

      await saveSettings(b, { userSettings: { favourites: ['dashboard:_root._private.D1'], siteAppearance: { colorScheme: 'light', styles: { tipsOff: true, seenTips: ['home'] } } } });
      clock.tick();
      expect(await b.driver.sync()).toEqual(NOTHING);
      // A stars D2 and keeps D2's results with it, B names the repo the workspace is pushed to
      await saveSettings(a, { userSettings: { ...withStyles({ exportReminder: REMINDER, committedResults: ['D2'] }), favourites: ['dashboard:_root._private.D1', 'dashboard:_root._private.D2'] } });
      clock.tick();
      expect(await a.driver.sync()).toMatchObject({ written: ['.dagboard/settings/user.json'] });
      clock.tick();
      expect(await b.driver.sync()).toMatchObject({ imported: ['.dagboard/settings/user.json'] });
      await saveSettings(b, { userSettings: {
        favourites: ['dashboard:_root._private.D1', 'dashboard:_root._private.D2'],
        siteAppearance: { colorScheme: 'light', styles: { tipsOff: true, seenTips: ['home'], committedResults: ['D2'], gitRemote: 'https://github.com/ada/dagboards' } },
      } });
      clock.tick();
      expect((await b.driver.sync())?.written).toEqual(['.dagboard/settings/user.json', 'README.md']);
      clock.tick();
      expect(await a.driver.sync()).toMatchObject({ imported: ['.dagboard/settings/user.json'] });

      // Each has the workspace's settings, and its own theme, search, tips and reminder
      const shared = { favourites: ['dashboard:_root._private.D1', 'dashboard:_root._private.D2'] };
      const sharedStyles = { committedResults: ['D2'], gitRemote: 'https://github.com/ada/dagboards' };
      expect(await own(a)).toMatchObject({ ...shared, siteAppearance: { colorScheme: 'dark', styles: { spotlightResults: 'contextual', exportReminder: REMINDER, ...sharedStyles } } });
      expect(await own(b)).toMatchObject({ ...shared, siteAppearance: { colorScheme: 'light', styles: { tipsOff: true, seenTips: ['home'], ...sharedStyles } } });
      expect((await own(b)).siteAppearance as JsonObject).not.toHaveProperty('styles.spotlightResults');
      expect(folder.json('.dagboard/settings/user.json')).toEqual({ id: SETTINGS_ID, userSettings: { favourites: ['dagboard:D1', 'dagboard:D2'], siteAppearance: { styles: sharedStyles } } });
    });

    it("give a browser new to the folder the device settings an earlier release wrote there as its starting values, but its export reminder, and leave the file as it is", async () => {
      const { folder } = await synced();
      folder.edit('.dagboard/settings/user.json', (file) => {
        (file.userSettings as JsonObject).siteAppearance = { colorScheme: 'light', styles: { tipsOff: true, exportReminder: { off: true } } };
      });
      const written = folder.text('.dagboard/settings/user.json');
      clock.tick();
      const b = tab(device(), clock);
      await use(b, folder);
      const { object } = await b.store.get(USER_SETTINGS, SETTINGS_ID);
      expect(object).toMatchObject({ favourites: ['dashboard:_root._private.D1'], siteAppearance: { colorScheme: 'light', styles: { tipsOff: true } } });
      expect((object as { siteAppearance: JsonObject }).siteAppearance).not.toHaveProperty('styles.exportReminder');
      expect(folder.text('.dagboard/settings/user.json')).toBe(written);
    });

    it("sync nothing without access, say so, and catch up once it's back", async () => {
      const { a, folder } = await synced();
      folder.permission = 'prompt';
      await editInBrowser(a, 'D1', 'Browser');
      editInFolder(folder, 'D2', 'Folder');
      folder.take();
      clock.tick();

      expect(await a.driver.sync()).toBeUndefined();
      expect(folder.take()).toEqual([]);
      await expect(a.driver.status()).resolves.toMatchObject({ access: 'prompt' });

      folder.permission = 'granted';
      expect(await a.driver.sync()).toMatchObject({ written: ['dagboards/D1.dgb', '.dagboard/lock.json'], imported: ['dagboards/D2.dgb'] });
      await expect(a.driver.status()).resolves.toMatchObject({ access: 'granted', lastSync: clock.now().toISOString() });
    });

    it('go back to the browser alone, leaving the folder its files', async () => {
      const { a, folder } = await synced();
      await a.driver.useBrowser();
      await expect(a.driver.status()).resolves.toEqual({ location: 'browser' });
      await saveDagboard(a, 'D3', 'third');
      expect(await a.driver.sync()).toBeUndefined();
      expect(folder.paths()).toContain('dagboards/D1.dgb');
      expect(folder.paths()).not.toContain('dagboards/D3.dgb');
    });

    it('never empty the folder for an empty working copy, which it fills again', async () => {
      const { on, a, folder } = await synced();
      const before = await a.bundles.export();
      // The device keeps what it synced, and the workspace's database is gone
      const fresh = tab({ ...on, indexedDB: new (await import('fake-indexeddb')).IDBFactory() }, clock);
      const paths = folder.paths();
      expect(await fresh.driver.sync()).toMatchObject({ removed: [], deleted: [] });
      expect(folder.paths()).toEqual(paths);
      expect(Buffer.compare(await fresh.bundles.export(), before)).toBe(0);
    });

    it("keep a dagboard's results with it, in dagboards/, once the user's settings say so, and elsewhere again once they don't", async () => {
      const { a, folder } = await synced();
      const results = folder.text('.dagboard/snapshots/D1.json');
      await saveSettings(a, { userSettings: withStyles({ exportReminder: REMINDER, committedResults: ['D1'] }) });

      expect(await a.driver.sync()).toMatchObject({ written: ['.dagboard/settings/user.json', 'dagboards/D1.results.json'], removed: ['.dagboard/snapshots/D1.json'] });
      expect(folder.text('dagboards/D1.results.json')).toBe(results);
      expect(Buffer.compare(bundleOf(folder), await a.bundles.export())).toBe(0);
      clock.tick();
      expect(await a.driver.sync()).toEqual(NOTHING);

      // Results brought by a git pull, with the settings that keep them, stay where they are
      const b = tab(device(), clock);
      await use(b, folder);
      expect(folder.paths()).toContain('dagboards/D1.results.json');
      expect(await b.store.list(SNAPSHOT)).toHaveLength(1);

      await saveSettings(a, { userSettings: withStyles({ exportReminder: REMINDER }) });
      clock.tick();
      expect(await a.driver.sync()).toMatchObject({ written: ['.dagboard/settings/user.json', '.dagboard/snapshots/D1.json'], removed: ['dagboards/D1.results.json'] });
      expect(folder.text('.dagboard/snapshots/D1.json')).toBe(results);
    });
  });

  describe("the workspace's library", () => {
    it("renamed in the app, moves the package's files to their new folder, and leaves the dagboards' files, whose references are relative", async () => {
      const { a, folder } = await synced();
      folder.put('workspace/helpers.py', 'def twice(x):\n    return 2 * x\n');
      clock.tick();
      await a.driver.sync();
      await saveSettings(a, { userSettings: withStyles({ exportReminder: REMINDER, workspaceLibrary: 'mylib' }) });
      clock.tick();

      const report = await a.driver.sync();

      expect(report).toMatchObject({ imported: [], deleted: [], conflicts: [], skipped: [] });
      expect(folder.paths().filter((path) => path.endsWith('.py'))).toEqual(['mylib/__init__.py', 'mylib/double.py', 'mylib/fit.py', 'mylib/helpers.py']);
      expect(folder.text('pyproject.toml')).toBe('[project]\nname = "mylib"\nversion = "0.1.0"\n\n[tool.bricks]\nname = "mylib"\nbrowser-exclude = []\n');
      expect(folder.text('dagboards/D1.dgb')).toContain('"functionId": "double"');
      // The user's settings keep the name, which the repo keeps in pyproject.toml alone
      expect(folder.text('.dagboard/settings/user.json')).not.toContain('workspaceLibrary');
      folder.remove('mylib/helpers.py');
      expect(Buffer.compare(bundleOf(folder), await a.bundles.export())).toBe(0);
      clock.tick();
      expect(await a.driver.sync()).toEqual(NOTHING);
    });

    it("renamed in the folder, is the app's too, and leaves the dagboards' files, whose references are relative", async () => {
      const { a, folder } = await synced();
      // A rename by hand: pyproject.toml, and the package's folder
      folder.put('pyproject.toml', '# Mine\n[project]\nname = "workspace"\nversion = "0.1.0"\n\n[tool.bricks]\nname = "tools"\nbrowser-exclude = []\n');
      for (const name of ['__init__', 'double', 'fit']) {
        folder.put(`tools/${name}.py`, folder.text(`workspace/${name}.py`)!);
      }
      folder.remove('workspace');
      clock.tick();

      const report = await a.driver.sync();

      // The README, which names the library, too
      expect(report).toMatchObject({ imported: [], deleted: [], conflicts: [], skipped: [], written: ['README.md'] });
      expect((await a.store.get(USER_SETTINGS, SETTINGS_ID)).object).toMatchObject({ siteAppearance: { styles: { workspaceLibrary: 'tools', exportReminder: REMINDER } } });
      expect((await a.registry.temporaryBricks()).map(({ functionId }) => functionId)).toEqual(['_private/double', '_private/fit']);
      expect(folder.text('dagboards/D1.dgb')).toContain('"functionId": "double"');
      expect(folder.text('pyproject.toml')).toBe('# Mine\n[project]\nname = "workspace"\nversion = "0.1.0"\n\n[tool.bricks]\nname = "tools"\nbrowser-exclude = []\n');
      clock.tick();
      expect(await a.driver.sync()).toEqual(NOTHING);
    });

    it("is the folder's own at a first sync, where the app had the default", async () => {
      const { folder } = await synced();
      folder.put('pyproject.toml', '[tool.bricks]\nname = "tools"\n');
      for (const name of ['__init__', 'double', 'fit']) {
        folder.put(`tools/${name}.py`, folder.text(`workspace/${name}.py`)!);
      }
      folder.remove('workspace');
      for (const id of ['D1', 'D2']) {
        folder.put(`dagboards/${id}.dgb`, folder.text(`dagboards/${id}.dgb`)!.replaceAll('"workspace/', '"tools/'));
      }
      const b = tab(device(), clock);

      expect(await use(b, folder)).toMatchObject({ written: [], removed: [], conflicts: [], skipped: [] });

      expect((await b.store.get(USER_SETTINGS, SETTINGS_ID)).object).toMatchObject({ siteAppearance: { styles: { workspaceLibrary: 'tools' } } });
      expect((await b.registry.temporaryBricks()).map(({ functionId }) => functionId)).toEqual(['_private/double', '_private/fit']);
      expect(((await b.store.get(DAGBOARD, 'D1')).object as { dag: { nodes: Record<string, { function: { functionId: string } }> } }).dag.nodes['1'].function.functionId)
        .toBe('_private/double');
    });
  });

  describe('the README', () => {
    const GIT_REMOTE = 'git@github.com:ada/dagboards.git';
    const LINK = '(https://dagboard.ai/open?src=git:github.com/ada/dagboards)';
    // In a drive, the folder's link too
    const inDrive = (folder: Folder) => (folder instanceof FakeDriveFolder ? { drive: folder.ref } : {});

    it("is written at a first sync, and kept in step while it's the sync's, with its link once the user's settings name the repo, but not for a dagboard", async () => {
      const { a, folder } = await synced();
      expect(folder.text('README.md')).toBe(readmeText({ library: 'workspace', ...inDrive(folder) }));
      if (folder instanceof FakeDriveFolder) {
        expect(folder.text('README.md')).toContain(`[Open in dagboard.ai](https://dagboard.ai/open?src=drive:${linkProvider(folder.ref.drive)}/${encodeURIComponent(folder.ref.id)})`);
      }
      await saveSettings(a, { userSettings: withStyles({ exportReminder: REMINDER, gitRemote: GIT_REMOTE }) });
      clock.tick();

      expect(await a.driver.sync()).toMatchObject({ written: ['.dagboard/settings/user.json', 'README.md'] });
      expect(folder.text('README.md')).toBe(readmeText({ library: 'workspace', repo: { host: 'github.com', path: 'ada/dagboards' }, ...inDrive(folder) }));
      expect(folder.text('README.md')).toContain(LINK);
      // The URL is kept in .dagboard/, with the user's settings
      expect(folder.json('.dagboard/settings/user.json')).toMatchObject({ userSettings: { siteAppearance: { styles: { gitRemote: GIT_REMOTE } } } });
      expect(Buffer.compare(bundleOf(folder), await a.bundles.export())).toBe(0);
      clock.tick();
      expect(await a.driver.sync()).toEqual(NOTHING);

      // It names no dagboard, so a new one leaves it as it is
      const readme = folder.text('README.md');
      await saveDagboard(a, 'D3', 'third', '_private/double');
      clock.tick();
      expect(await a.driver.sync()).toMatchObject({ written: ['dagboards/D3.dgb'] });
      expect(folder.text('README.md')).toBe(readme);
    });

    it("is the user's once they change or remove it", async () => {
      const { a, folder } = await synced();
      folder.put('README.md', '# Ours\n');
      await saveSettings(a, { userSettings: withStyles({ exportReminder: REMINDER, gitRemote: GIT_REMOTE }) });
      clock.tick();
      expect(await a.driver.sync()).toMatchObject({ written: ['.dagboard/settings/user.json'] });
      expect(folder.text('README.md')).toBe('# Ours\n');

      folder.remove('README.md');
      await saveSettings(a, { userSettings: withStyles({ exportReminder: REMINDER, gitRemote: 'https://gitlab.com/team/dagboards' }) });
      clock.tick();
      expect(await a.driver.sync()).toMatchObject({ written: ['.dagboard/settings/user.json'] });
      expect(folder.paths()).not.toContain('README.md');
    });

    it("is the sync's on another device too when it's the one that device would write, as in a clone of the repo", async () => {
      const { folder } = await synced();
      const b = tab(device(), clock);
      await use(b, folder);
      clock.tick();
      await b.driver.sync();
      await saveSettings(b, { userSettings: withStyles({ gitRemote: GIT_REMOTE }) });
      clock.tick();

      expect(await b.driver.sync()).toMatchObject({ written: ['.dagboard/settings/user.json', 'README.md'] });
      expect(folder.text('README.md')).toContain(LINK);
    });
  });

  describe("a folder in format 1's layout", () => {
    // The sample, as the earlier releases kept it in a folder
    async function format1(): Promise<{ folder: Folder; files: Map<string, Uint8Array> }> {
      const ws = workspace({ now: clock.now });
      await sample(ws);
      const contents = await ws.bundles.contents();
      const files = unzip(writeBundle({
        build: 'earlier', runtimes: contents.lock.runtimes,
        dagboards: contents.dagboards.map(({ id, dagboard, searchMetadata: metadata, snapshot: results }) => ({ id, dagboard, searchMetadata: metadata, snapshot: results })),
        functions: (await ws.registry.temporaryBricks()).map(({ functionId, info }) => ({ id: functionId, info })),
        data: contents.data, settings: contents.settings,
      }));
      const folder = folderOf();
      files.forEach((bytes, path) => folder.put(path, bytes));
      return { folder, files };
    }

    it("waits for the user's word, then copies its files to conflicts/<time>/, brings them in and keeps the workspace in the repo layout", async () => {
      const { folder, files } = await format1();
      const a = tab(device(), clock);
      await saveDagboard(a, 'D3', 'third');

      expect(await use(a, folder)).toEqual({ ...NOTHING, upgrade: true });
      await expect(a.driver.status()).resolves.toMatchObject({ upgrade: true });
      expect(await a.driver.sync()).toEqual({ ...NOTHING, upgrade: true });
      expect(folder.take()).toEqual([]);
      expect(await a.store.list(DAGBOARD)).toHaveLength(1);

      clock.tick();
      const report = await a.driver.sync({ upgrade: true });

      const copied = [...files.keys()].filter((path) => !path.startsWith('data/'));
      expect([...(report?.conflicts ?? [])].sort()).toEqual(copied.map((path) => `conflicts/${stamp()}/${path}`).sort());
      for (const path of copied) {
        expect(folder.files().get(`conflicts/${stamp()}/${path}`)).toEqual(files.get(path));
      }
      expect(folder.paths().filter((path) => !path.startsWith('conflicts/'))).toEqual([...SAMPLE, 'dagboards/D3.dgb'].sort());
      expect((await a.store.list(DAGBOARD)).map(({ id }) => id)).toEqual(['D1', 'D2', 'D3']);
      expect(Buffer.compare(bundleOf(folder), await a.bundles.export())).toBe(0);
      await expect(a.driver.status()).resolves.not.toHaveProperty('upgrade');
      clock.tick();
      expect(await a.driver.sync()).toEqual(NOTHING);
    });

    it("brings in what the folder changed, and keeps the working copy's own changes, with the folder's in the copy", async () => {
      const { folder } = await format1();
      const a = tab(device(), clock);
      await editInBrowser(a, 'D1', 'Browser');
      clock.tick();
      await use(a, folder);
      clock.tick();

      const report = await a.driver.sync({ upgrade: true });

      expect(report?.imported).toEqual(expect.arrayContaining(['dagboards/D2.json', 'functions/_private%2Ffit.json']));
      expect(report?.imported).not.toContain('dagboards/D1.json');
      expect(await tabsOf(a, 'D1')).toEqual(['Browser']);
      expect(await tabsOf(a, 'D2')).toEqual(['Main']);
      expect(folder.json(`conflicts/${stamp()}/dagboards/D1.json`)).toMatchObject({ id: 'D1', dagboard: { tabs: [{ name: 'Main' }] } });
      expect(tabsIn(folder, 'D1')).toEqual(['Browser']);
    });
  });

  describe("a folder that isn't as the last sync left it", () => {
    it('gets the workspace back once emptied, and nothing is deleted in the browser', async () => {
      const { a, folder } = await synced();
      const before = await a.bundles.export();
      for (const path of new Set(folder.paths().map((path) => path.split('/')[0]))) {
        folder.remove(path);
      }
      clock.tick();

      expect(await a.driver.sync()).toMatchObject({ removed: [], imported: [], deleted: [], conflicts: [], skipped: [] });
      expect(folder.paths()).toEqual(SAMPLE);
      expect(Buffer.compare(await a.bundles.export(), before)).toBe(0);
      expect(Buffer.compare(bundleOf(folder), before)).toBe(0);
    });

    it('without its pyproject.toml, is merged as at a first sync, so what it lacks comes back', async () => {
      const { a, folder } = await synced();
      folder.remove('pyproject.toml');
      folder.remove('dagboards/D2.dgb');
      editInFolder(folder, 'D1', 'Folder');
      clock.tick();

      expect(await a.driver.sync()).toMatchObject({
        written: ['dagboards/D2.dgb', 'pyproject.toml'], imported: ['dagboards/D1.dgb'], deleted: [], conflicts: [`conflicts/${stamp()}/dagboards/D1.dgb`],
      });
      expect((await a.store.list(DAGBOARD)).map(({ id }) => id)).toEqual(['D1', 'D2']);
      expect(await tabsOf(a, 'D1')).toEqual(['Folder']);
    });

    it("with a lock it can't read, still syncs its deletes, and writes the lock again", async () => {
      const { a, folder } = await synced();
      folder.put('.dagboard/lock.json', '{"format": ');
      folder.remove('dagboards/D2.dgb');
      clock.tick();

      expect(await confirmed(a, ['dagboards/D2.dgb'])).toMatchObject({ deleted: ['dagboards/D2.dgb'], written: ['.dagboard/lock.json'], skipped: [] });
      expect((await a.store.list(DAGBOARD)).map(({ id }) => id)).toEqual(['D1']);
      expect(folder.json('.dagboard/lock.json')).toMatchObject({ format: 3 });
    });

    it('as format 2 keeps it, its runtimes and favourites by their stored ids, is the same workspace, whose lock is written in format 3', async () => {
      const { a, folder } = await synced();
      const before = await a.bundles.export();
      const stored: Record<string, JsonObject> = { 'microquant/pyodide': PYODIDE_ID, 'microquant/r': R_ID };
      folder.edit(LOCK, (lock) => {
        lock.format = 2;
        lock.runtimes = (lock.runtimes as JsonObject[]).map((runtime) => ({ ...runtime, id: stored[runtime.id as string] }));
      });
      folder.edit('.dagboard/bricks/fit.json', (brick) => {
        (brick.metadata as JsonObject).runtimeEnvId = R_ID;
      });
      folder.edit('.dagboard/settings/user.json', (user) => {
        (user.userSettings as JsonObject).favourites = ['dashboard:_root._private.D1'];
      });
      clock.tick();

      // The sync's own files are written again; the settings, whose favourites read the same, are
      // left as the folder has them, as any file whose contents are the workspace's
      expect(await a.driver.sync()).toMatchObject({ written: [LOCK, '.dagboard/bricks/fit.json'], imported: [], conflicts: [], skipped: [] });
      expect(folder.json(LOCK)).toMatchObject({ format: 3, runtimes: [{ id: 'microquant/pyodide' }, { id: 'microquant/r' }] });
      expect(folder.json('.dagboard/bricks/fit.json')).toMatchObject({ metadata: { runtimeEnvId: 'microquant/r' } });
      expect(folder.json('.dagboard/settings/user.json')).toMatchObject({ userSettings: { favourites: ['dashboard:_root._private.D1'] } });
      expect(Buffer.compare(await a.bundles.export(), before)).toBe(0);
      clock.tick();
      expect(await a.driver.sync()).toEqual(NOTHING);
    });

    it('stops the sync with NOT_FOUND once the folder itself is moved or deleted, says so in the status, and the browser keeps the workspace', async () => {
      const { on, a, folder } = await synced();
      await editInBrowser(a, 'D1', 'Browser');
      const files = await on.store.files();
      const status = await a.driver.status();
      const told = vi.fn();
      a.driver.onStatus(told);
      folder.detach();
      clock.tick();

      const err = await rejection(a.driver.sync());

      expect(told).toHaveBeenCalledOnce();
      expect(err.code).toBe(Code.NOT_FOUND);
      expect(err.message).toBe("The folder workspace isn't there anymore: it was moved or deleted");
      expect((await a.store.list(DAGBOARD)).map(({ id }) => id)).toEqual(['D1', 'D2']);
      expect(await tabsOf(a, 'D1')).toEqual(['Browser']);
      expect(await a.store.dataPaths()).toEqual(['prices.csv']);
      expect(await on.store.files()).toEqual(files);
      await expect(a.driver.status()).resolves.toEqual({ ...status, missing: true });
      // A scheduled sync tells onError, and use() refuses the folder, choosing nothing
      const onError = vi.fn();
      const b = tab(on, clock, { onError });
      b.timers.advance(0);
      await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
      expect((onError.mock.calls[0][0] as RpcError).code).toBe(Code.NOT_FOUND);
      const c = tab(device(), clock);
      expect((await rejection(use(c, folder))).code).toBe(Code.NOT_FOUND);
      await expect(c.driver.status()).resolves.toEqual({ location: 'browser' });
      // Moved back, the next sync finds it, and the status no longer says it's gone
      folder.attach();
      clock.tick();
      await a.driver.sync();
      expect(await a.driver.status()).toEqual({ ...status, lastSync: clock.now().toISOString() });
      expect(told).toHaveBeenCalledTimes(2);
    });

    it('no longer says the folder is gone once it is back, when the sync that finds it stops for the review', async () => {
      const { a, folder } = await synced();
      folder.detach();
      clock.tick();
      expect((await rejection(a.driver.sync())).code).toBe(Code.NOT_FOUND);
      folder.remove('dagboards/D2.dgb');
      folder.attach();
      clock.tick();

      expect((await a.driver.sync())?.review?.deleted.map(({ name }) => name)).toEqual(['D2']);
      const status = await a.driver.status();
      expect(status).toMatchObject({ review: { deleted: [{ name: 'D2' }] } });
      expect(status).not.toHaveProperty('missing');
    });
  });

  describe('a sync stopped half-way', () => {
    // A folder and a browser that both changed, and what syncing them gives
    async function changes() {
      const { on, a, folder } = await synced();
      await editInBrowser(a, 'D1', 'Browser');
      await saveDagboard(a, 'D3', 'third', '_private/double');
      editInFolder(folder, 'D2', 'Folder');
      folder.put('data/new.csv', 'x\n');
      folder.put('workspace/fit.py', 'def handle(y, z):\n    return y\n');
      clock.tick();
      return { on, a, folder };
    }

    for (const [where, stop] of [
      ['at its second write to the folder', ({ folder }: { folder: Folder }) => {
        let writes = 0;
        folder.before = (change) => {
          if (change === 'write' && ++writes === 2) {
            throw new DOMException('the tab closed', 'AbortError');
          }
        };
      }],
      ['after bringing in the changes, before recording them', ({ on }: { on: Device }) => {
        on.store.failRecord = 1;
      }],
      ['before writing the lock', ({ folder }: { folder: Folder }) => {
        folder.before = (_change, path) => {
          if (path === '.dagboard/lock.json') {
            throw new Error('the tab closed');
          }
        };
      }],
    ] as const) {
      it(`${where} finishes at the next one, with no conflict copy and nothing lost`, async () => {
        const { on, a, folder } = await changes();
        stop({ on, folder });
        const first = await a.driver.sync().then(() => undefined, (err: unknown) => err);
        folder.before = undefined;
        on.store.failRecord = 0;
        clock.tick();

        const report = await a.driver.sync();

        expect(report?.conflicts).toEqual([]);
        expect(folder.paths().filter((path) => path.startsWith('conflicts/'))).toEqual([]);
        expect(await tabsOf(a, 'D1')).toEqual(['Browser']);
        expect(await tabsOf(a, 'D2')).toEqual(['Folder']);
        expect(await a.store.dataPaths()).toEqual(['new.csv', 'prices.csv']);
        expect((await a.registry.temporaryBricks()).find(({ functionId }) => functionId === '_private/fit')?.info.metadata?.inputs).toHaveLength(2);
        expect(Buffer.compare(bundleOf(folder), await a.bundles.export())).toBe(0);
        expect(await a.driver.sync()).toMatchObject({ written: [], imported: [] });
        expect(first === undefined || first instanceof Error).toBe(true);
      });
    }
  });

  describe('widgets', () => {
    // A package whose widget is of this type
    const widgetPackage = (name: string, version: string, subType: string): WidgetPackage => ({
      manifest: {
        manifestVersion: 1,
        name,
        version,
        license: 'MIT',
        repository: `https://github.com/${name.slice(1)}`,
        script: 'widget.js',
        widget: {
          kind: 'visualization', subType, icon: 'tabler:chart-candle', inputs: [{ name: '', type: 'float', container: 'series' }], outputs: [], settings: [],
          layout: { col: 0, row: 0, w: 6, h: 4 },
        },
      },
      script: `draw('${version}')`,
    });
    const CANDLESTICK = widgetPackage('@acme/candlestick', '1.2.0', 'Candlestick');
    const SYMBOL = widgetPackage('@acme/symbol', '1.0.0', 'Symbol');
    const CANDLESTICK_FOLDER = 'widgets/Candlestick/';
    const SYMBOL_FOLDER = 'widgets/Symbol/';

    // A widget's files in its folder, and the folder's widgets' files and package files, sorted
    const filesOf = (pkg: WidgetPackage) => [...widgetFolderFiles(pkg).keys()];
    const widgetPaths = (folder: Folder) => folder.paths().filter((path) => path.startsWith('widgets/') || path.startsWith('.dagboard/widgets/')).sort();
    // Writes a widget's files in the folder by hand, as a git pull does
    const putWidget = (folder: Folder, pkg: WidgetPackage) => widgetFolderFiles(pkg).forEach((bytes, path) => folder.put(path, bytes));

    const widgetsOf = (ws: Workspace) => new InstalledWidgets({ store: ws.store, now: clock.now });
    // Installs a package as the user does, from its own file
    const install = async (ws: Workspace, pkg: WidgetPackage) => widgetsOf(ws).install(await writePackageFile(pkg), packageFileName(pkg.manifest));
    const installed = async (ws: Workspace) => (await widgetsOf(ws).list()).map(({ record, problem }) => [record.name, record.version, record.source, problem]);
    const pinned = (folder: Folder) => readLock(folder.files().get(LOCK)!).widgets?.map(({ name, version }) => `${name} ${version}`);

    it("keeps each in its folder, widgets/<type>/, as readable files, so the folder zipped is still the workspace's export", async () => {
      const a = tab(device(), clock);
      await sample(a);
      await install(a, CANDLESTICK);
      await install(a, SYMBOL);
      const folder = folderOf();

      const report = await use(a, folder);

      expect(report?.written).toEqual(expect.arrayContaining([...filesOf(CANDLESTICK), ...filesOf(SYMBOL)]));
      expect(widgetPaths(folder)).toEqual([...filesOf(CANDLESTICK), ...filesOf(SYMBOL)].sort());
      expect(folder.text(`${CANDLESTICK_FOLDER}widget.js`)).toBe("draw('1.2.0')");
      expect(folder.json(`${CANDLESTICK_FOLDER}widget.json`)).toEqual(CANDLESTICK.manifest);
      // Neither came from a source, so the lock pins neither
      expect(pinned(folder)).toBeUndefined();
      expect(Buffer.compare(bundleOf(folder), await a.bundles.export())).toBe(0);
    });

    it('leaves out the sources the user lets packages come from, which each workspace chooses', async () => {
      const a = tab(device(), clock);
      await sample(a);
      await install(a, CANDLESTICK);
      await new PackageSources({ store: a.store, now: clock.now }).add({ kind: 'npm', url: NPM_REGISTRY });
      const folder = folderOf();

      const report = await use(a, folder);

      expect(report?.skipped).toEqual([]);
      expect(widgetPaths(folder)).toEqual(filesOf(CANDLESTICK).sort());
      expect(Buffer.compare(bundleOf(folder), await a.bundles.export())).toBe(0);
      clock.tick();
      expect(await a.driver.sync()).toMatchObject({ written: [], imported: [], deleted: [], skipped: [] });

      const b = tab(device(), clock);
      await use(b, folder);
      expect(await new PackageSources({ store: b.store }).list()).toEqual([]);
    });

    it('installs those the folder has on another device, and brings in a new version or a removal made in the folder', async () => {
      const a = tab(device(), clock);
      await sample(a);
      await install(a, CANDLESTICK);
      await install(a, SYMBOL);
      const folder = folderOf();
      await use(a, folder);
      clock.tick();

      const b = tab(device(), clock);
      await use(b, folder);
      expect(await installed(b)).toEqual([
        ['@acme/candlestick', '1.2.0', `workspace/${CANDLESTICK_FOLDER}`, undefined],
        ['@acme/symbol', '1.0.0', `workspace/${SYMBOL_FOLDER}`, undefined],
      ]);
      expect(Buffer.compare(await b.bundles.export(), await a.bundles.export())).toBe(0);

      // A git pull, say
      putWidget(folder, widgetPackage('@acme/candlestick', '1.3.0', 'Candlestick'));
      filesOf(SYMBOL).forEach((path) => folder.remove(path));
      clock.tick();
      expect(await confirmed(a, [SYMBOL_FOLDER])).toMatchObject({ imported: [CANDLESTICK_FOLDER], deleted: [SYMBOL_FOLDER], written: [] });
      expect(await installed(a)).toEqual([['@acme/candlestick', '1.3.0', `workspace/${CANDLESTICK_FOLDER}`, undefined]]);
      clock.tick();
      expect(await a.driver.sync()).toEqual(NOTHING);
    });

    it('takes an edit of a widget\'s script in its folder, and leaves its widget.json as the author laid it out and its other files alone', async () => {
      const { a, folder } = await synced();
      await install(a, CANDLESTICK);
      await a.driver.sync();
      clock.tick();
      folder.put(`${CANDLESTICK_FOLDER}widget.json`, JSON.stringify(CANDLESTICK.manifest));
      folder.put(`${CANDLESTICK_FOLDER}src/index.ts`, "draw('1.2.0');\n");
      folder.put(`${CANDLESTICK_FOLDER}README.md`, 'Candles.\n');
      expect(await a.driver.sync()).toEqual(NOTHING);

      clock.tick();
      folder.put(`${CANDLESTICK_FOLDER}widget.js`, "draw('edited')");
      expect(await a.driver.sync()).toMatchObject({ imported: [CANDLESTICK_FOLDER], written: [], removed: [] });
      expect((await widgetsOf(a).get('Candlestick')).pkg?.script).toBe("draw('edited')");
      expect(folder.text(`${CANDLESTICK_FOLDER}widget.json`)).toBe(JSON.stringify(CANDLESTICK.manifest));
      expect(widgetPaths(folder)).toEqual([...filesOf(CANDLESTICK), `${CANDLESTICK_FOLDER}README.md`, `${CANDLESTICK_FOLDER}src/index.ts`].sort());

      // Removed in the app, its widget's files go, and the folder's own stay
      clock.tick();
      await widgetsOf(a).remove('@acme/candlestick');
      expect((await a.driver.sync())?.removed.sort()).toEqual(filesOf(CANDLESTICK).sort());
      expect(widgetPaths(folder)).toEqual([`${CANDLESTICK_FOLDER}README.md`, `${CANDLESTICK_FOLDER}src/index.ts`]);
    });

    it("takes another package in a widget's folder in place of the one installed there", async () => {
      const { a, folder } = await synced();
      await install(a, CANDLESTICK);
      await a.driver.sync();
      clock.tick();
      putWidget(folder, widgetPackage('@other/candle', '2.0.0', 'Candlestick'));

      expect(await a.driver.sync()).toMatchObject({ imported: [CANDLESTICK_FOLDER], skipped: [] });
      expect(await installed(a)).toEqual([['@other/candle', '2.0.0', `workspace/${CANDLESTICK_FOLDER}`, undefined]]);
      clock.tick();
      expect(await a.driver.sync()).toEqual(NOTHING);
    });

    it('pins one from a source by its files, with its reference there, which another device and a pull install it with', async () => {
      const a = tab(device(), clock);
      await sample(a);
      const file = await writePackageFile(CANDLESTICK);
      const provenance = { repository: 'https://github.com/acme/candlestick', commit: 'a'.repeat(40) };
      const from = { name: '@acme/candlestick', version: '1.2.0', ref: 'npm:@acme/candlestick@1.2.0', registry: NPM_REGISTRY, provenance };
      await widgetsOf(a).install(file, 'registry.npmjs.org/@acme/candlestick', from);
      await install(a, SYMBOL);
      const folder = folderOf();
      await use(a, folder);
      expect(readLock(folder.files().get(LOCK)!).widgets).toEqual([
        { name: '@acme/candlestick', version: '1.2.0', sha256: await widgetFilesSha256(CANDLESTICK), ref: 'npm:@acme/candlestick@1.2.0' },
      ]);
      expect(Buffer.compare(bundleOf(folder), await a.bundles.export())).toBe(0);
      clock.tick();

      // Without the registry and provenance, which only a check on the device gives
      const b = tab(device(), clock);
      await use(b, folder);
      const records = (await widgetsOf(b).list()).map(({ record }) => record);
      expect(records).toEqual([
        expect.objectContaining({ name: '@acme/candlestick', source: `workspace/${CANDLESTICK_FOLDER}`, ref: 'npm:@acme/candlestick@1.2.0' }),
        expect.objectContaining({ name: '@acme/symbol' }),
      ]);
      expect([records[0], records[1]].map((record) => ['registry', 'provenance', 'ref'].filter((key) => key in record!))).toEqual([['ref'], []]);
      expect(Buffer.compare(await b.bundles.export(), await a.bundles.export())).toBe(0);

      // A git pull of a new version, with the lock that pins it, and then one whose lock pins other files
      const pull = async (version: string, lock: boolean) => {
        const pkg = widgetPackage('@acme/candlestick', version, 'Candlestick');
        putWidget(folder, pkg);
        if (lock) {
          const { edition, libraries, runtimes, widgets = [] } = readLock(folder.files().get(LOCK)!);
          const pin = { name: '@acme/candlestick', version, sha256: await widgetFilesSha256(pkg), ref: `npm:@acme/candlestick@${version}` };
          folder.put(LOCK, lockFile({ libraries, runtimes, widgets: [pin, ...widgets.filter(({ name }) => name !== pin.name)] }, edition));
        }
        clock.tick();
        return a.driver.sync();
      };
      expect(await pull('1.3.0', true)).toMatchObject({ imported: [CANDLESTICK_FOLDER], written: [] });
      expect((await widgetsOf(a).get('Candlestick')).record).toMatchObject({ version: '1.3.0', ref: 'npm:@acme/candlestick@1.3.0' });
      expect((await widgetsOf(a).get('Candlestick')).record).not.toHaveProperty('provenance');
      expect(await pull('1.4.0', false)).toMatchObject({ imported: [CANDLESTICK_FOLDER], written: ['.dagboard/lock.json'] });
      expect((await widgetsOf(a).get('Candlestick')).record).not.toHaveProperty('ref');
      expect(pinned(folder)).toBeUndefined();
    });

    it('writes one the user installs or replaces, with the files it names, and removes one the user removes', async () => {
      const { a, folder } = await synced();
      await install(a, CANDLESTICK);
      expect(await a.driver.sync()).toMatchObject({ written: filesOf(CANDLESTICK), removed: [] });

      clock.tick();
      await install(a, widgetPackage('@acme/candlestick', '1.3.0', 'Candlestick'));
      expect(await a.driver.sync()).toMatchObject({ written: filesOf(CANDLESTICK), removed: [] });
      expect(folder.text(`${CANDLESTICK_FOLDER}widget.js`)).toBe("draw('1.3.0')");

      // A version whose script is another file
      clock.tick();
      const moved = widgetPackage('@acme/candlestick', '1.4.0', 'Candlestick');
      moved.manifest.script = 'dist/candlestick.js';
      await install(a, moved);
      expect(await a.driver.sync()).toMatchObject({ written: filesOf(moved), removed: [`${CANDLESTICK_FOLDER}widget.js`] });
      expect(widgetPaths(folder)).toEqual(filesOf(moved).sort());
      expect(Buffer.compare(bundleOf(folder), await a.bundles.export())).toBe(0);

      clock.tick();
      await widgetsOf(a).remove('@acme/candlestick');
      const report = await a.driver.sync();
      expect(report).toMatchObject({ written: [] });
      expect(report?.removed.sort()).toEqual(filesOf(moved).sort());
      expect(widgetPaths(folder)).toEqual([]);
      if (folder instanceof MemoryFolder) {
        // Its folder goes too, not just its files
        const widgets = await folder.getDirectoryHandle('widgets').catch(() => undefined);
        expect(widgets === undefined ? [] : await namesIn(widgets)).toEqual([]);
      }
    });

    it("keeps the workspace's own widgets in their folders too, which another device installs as its own", async () => {
      const a = tab(device(), clock);
      await sample(a);
      const draft: WidgetDraft = {
        kind: 'visualization', type: 'Sales Bars', description: 'Bars.', inputs: [], outputs: [], settings: [], script: 'connect(() => {});',
      };
      await widgetsOf(a).create(draft);
      const own = (await widgetsOf(a).get('Sales Bars')).pkg!;
      const folder = folderOf();
      await use(a, folder);
      expect(widgetPaths(folder)).toEqual(filesOf(own).sort());
      clock.tick();

      const b = tab(device(), clock);
      await use(b, folder);
      expect((await widgetsOf(b).list()).map(({ record }) => [record.name, record.own])).toEqual([['@workspace/sales-bars', true]]);
      // So the assistant changes it there in place, and the next sync brings the change back
      await widgetsOf(b).create({ ...draft, description: 'Taller bars.' });
      expect(await b.driver.sync()).toMatchObject({ written: ['widgets/Sales Bars/widget.json'] });
      clock.tick();
      expect(await a.driver.sync()).toMatchObject({ imported: ['widgets/Sales Bars/'] });
      expect((await widgetsOf(a).get('Sales Bars')).record).toMatchObject({ version: '1.0.1', own: true });
    });

    it("leaves in the folder, skipped, a widget it can't read, and one whose type or package another widget has, until it's free", async () => {
      const { a, folder } = await synced();
      await install(a, CANDLESTICK);
      await a.driver.sync();
      clock.tick();
      folder.put('widgets/Broken/widget.json', 'not json');
      // In the folder of another type
      folder.put('widgets/Other/widget.json', JSON.stringify(SYMBOL.manifest));
      folder.put('widgets/Other/widget.js', SYMBOL.script);
      putWidget(folder, widgetPackage('@acme/lines', '1.0.0', 'Line Chart'));
      putWidget(folder, widgetPackage('@acme/candlestick', '2.0.0', 'Bars'));
      // Not a widget's folder: the folder's own
      folder.put('widgets/NOTES.md', 'mine');
      folder.put('widgets/Drafts/sketch.js', 'draw()');

      const report = await a.driver.sync();

      expect(report?.skipped.sort()).toEqual(['widgets/Bars/', 'widgets/Broken/', 'widgets/Line Chart/', 'widgets/Other/']);
      expect(report).toMatchObject({ imported: [], removed: [] });
      expect(await installed(a)).toEqual([['@acme/candlestick', '1.2.0', 'acme-candlestick-1.2.0.tgz', undefined]]);
      expect(folder.text('widgets/Broken/widget.json')).toBe('not json');

      // Once the user removes the package of its name, the folder's comes in
      clock.tick();
      await widgetsOf(a).remove('@acme/candlestick');
      expect(await a.driver.sync()).toMatchObject({ imported: ['widgets/Bars/'] });
      expect(await installed(a)).toEqual([['@acme/candlestick', '2.0.0', 'workspace/widgets/Bars/', undefined]]);
      expect(folder.paths()).toEqual(expect.arrayContaining(['widgets/NOTES.md', 'widgets/Drafts/sketch.js']));
    });

    it('moves the package files an earlier release kept in .dagboard/widgets/ to their folders, with the reference its lock gives them', async () => {
      const { a, folder } = await synced();
      const old = '.dagboard/widgets/@acme/candlestick.tgz';
      const file = await writePackageFile(CANDLESTICK);
      folder.put(old, file);
      const { edition, libraries, runtimes } = readLock(folder.files().get(LOCK)!);
      const pin = { name: '@acme/candlestick', version: '1.2.0', sha256: await sha256Hex(file), ref: 'npm:@acme/candlestick@1.2.0' };
      folder.put(LOCK, lockFile({ libraries, runtimes, widgets: [pin] }, edition));
      clock.tick();

      const report = await a.driver.sync();

      expect(report).toMatchObject({ imported: [old], removed: [old], skipped: [] });
      expect(report?.written).toEqual([...filesOf(CANDLESTICK), LOCK]);
      expect(widgetPaths(folder)).toEqual(filesOf(CANDLESTICK).sort());
      expect((await widgetsOf(a).get('Candlestick')).record).toMatchObject({ source: `workspace/${CANDLESTICK_FOLDER}`, ref: pin.ref });
      expect(readLock(folder.files().get(LOCK)!).widgets).toEqual([{ ...pin, sha256: await widgetFilesSha256(CANDLESTICK) }]);
      expect(Buffer.compare(bundleOf(folder), await a.bundles.export())).toBe(0);
      clock.tick();
      expect(await a.driver.sync()).toEqual(NOTHING);
    });

    it('moves them as the last sync left them, so a change on either side since counts', async () => {
      const { on, a, folder } = await synced();
      await install(a, CANDLESTICK);
      await install(a, SYMBOL);
      await a.driver.sync();
      // The folder and this device's record of it as an earlier release left them, each package as its file
      for (const pkg of [CANDLESTICK, SYMBOL]) {
        const old = `.dagboard/widgets/${pkg.manifest.name}.tgz`;
        const file = await writePackageFile(pkg);
        filesOf(pkg).forEach((path) => folder.remove(path));
        folder.put(old, file);
        const last = on.store.synced.get(widgetFolder(pkg.manifest.widget.subType))!;
        on.store.synced.delete(last.path);
        on.store.synced.set(old, { path: old, hash: 'its file as it was', object: last.object, lastModified: folder.time(old)!, size: file.length });
      }
      // Since: the user removed one in the app, and the folder has a new version of the other
      clock.tick();
      await widgetsOf(a).remove('@acme/candlestick');
      const symbol = widgetPackage('@acme/symbol', '1.1.0', 'Symbol');
      folder.put('.dagboard/widgets/@acme/symbol.tgz', await writePackageFile(symbol));
      clock.tick();

      const report = await a.driver.sync();

      expect(report).toMatchObject({ imported: ['.dagboard/widgets/@acme/symbol.tgz'], conflicts: [], skipped: [] });
      expect(report?.removed.sort()).toEqual(['.dagboard/widgets/@acme/candlestick.tgz', '.dagboard/widgets/@acme/symbol.tgz']);
      expect(await installed(a)).toEqual([['@acme/symbol', '1.1.0', `workspace/${SYMBOL_FOLDER}`, undefined]]);
      expect(widgetPaths(folder)).toEqual(filesOf(symbol).sort());
      expect([...on.store.synced.keys()].filter((path) => path.includes('widgets/'))).toEqual([SYMBOL_FOLDER]);
      clock.tick();
      expect(await a.driver.sync()).toEqual(NOTHING);
    });

    it('takes a package file that only has a new time since, as a copy or a checkout gives it, as unchanged', async () => {
      const { on, a, folder } = await synced();
      await install(a, CANDLESTICK);
      await a.driver.sync();
      // The folder and this device's record of it as an earlier release left them, with the file's SHA-256
      const old = `.dagboard/widgets/${CANDLESTICK.manifest.name}.tgz`;
      const file = await writePackageFile(CANDLESTICK);
      filesOf(CANDLESTICK).forEach((path) => folder.remove(path));
      folder.put(old, file);
      const last = on.store.synced.get(CANDLESTICK_FOLDER)!;
      on.store.synced.delete(last.path);
      on.store.synced.set(old, { path: old, hash: await sha256(file), object: last.object, lastModified: folder.time(old)!, size: file.length });
      // Since: the same file at another time, and the user removed the widget in the app
      clock.tick();
      folder.put(old, file);
      await widgetsOf(a).remove('@acme/candlestick');
      clock.tick();

      const report = await a.driver.sync();

      expect(report).toMatchObject({ imported: [], removed: [old], conflicts: [], skipped: [] });
      expect(await installed(a)).toEqual([]);
      expect(widgetPaths(folder)).toEqual([]);
      clock.tick();
      expect(await a.driver.sync()).toEqual(NOTHING);
    });
  });

  describe('tabs', () => {
    it('sync one at a time, under the lock, and a second sync finds nothing to do', async () => {
      const { on, a, folder } = await synced();
      const b = tab(on, clock);
      await editInBrowser(a, 'D1', 'Browser');
      editInFolder(folder, 'D2', 'Folder');
      clock.tick();
      on.lock.most = 0;

      const [first, second] = await Promise.all([a.driver.sync(), b.driver.sync()]);

      expect(on.lock.most).toBe(1);
      expect(first).toMatchObject({ written: ['dagboards/D1.dgb', '.dagboard/lock.json'], imported: ['dagboards/D2.dgb'] });
      expect(second).toEqual(NOTHING);
      expect(await tabsOf(b, 'D2')).toEqual(['Folder']);
    });

    it('leave a change for the next sync when another tab changed it meanwhile, and the next sync finds both', async () => {
      const on = device();
      const other = tab(on, clock);
      // The other tab saves D2 just as this one's sync is about to bring the folder's D2 in
      let race = false;
      const copy = new IndexedDBDriver({ indexedDB: on.indexedDB, name: on.name });
      const racing: StorageDriver = Object.assign(Object.create(copy) as IndexedDBDriver, {
        get: async (type: string, id: string) => {
          if (race && type === DAGBOARD && id === 'D2') {
            race = false;
            clock.tick();
            await editInBrowser(other, 'D2', 'Meanwhile');
          }
          return copy.get(type, id);
        },
      });
      const a = tab(on, clock, { workingCopy: racing });
      await sample(a);
      const folder = folderOf();
      await use(a, folder);
      clock.tick();
      editInFolder(folder, 'D2', 'Folder');
      clock.tick();
      race = true;

      expect(await a.driver.sync()).toMatchObject({ deferred: true, imported: [], written: [] });
      expect(await tabsOf(a, 'D2')).toEqual(['Meanwhile']);
      // The next sync, which the deferral schedules a second later
      clock.tick();
      expect(await a.driver.sync()).toMatchObject({ conflicts: [`conflicts/${stamp()}/dagboards/D2.dgb`], written: ['dagboards/D2.dgb'] });
      expect(tabsIn(folder, 'D2')).toEqual(['Meanwhile']);
    });
  });

  describe('awkward ids', () => {
    const IDS = ['a b', 'x/y', '100%', '.hidden', '\u{1F600} face', 'ｚend', 'A', 'a'];

    async function awkward(ws: Workspace): Promise<void> {
      for (const id of IDS) {
        await saveDagboard(ws, id, id);
      }
      // A brick with a name that saves now refuse, saved before they checked names
      await saveOldBrick(ws, 'my brick', 'def handle():\n    return 1\n');
      await ws.store.write({ data: [{ path: 'b c.csv', bytes: new Uint8Array([1]) }, { path: '%.bin', bytes: new Uint8Array([2]) }, { path: 'dir/ｚ.bin', bytes: new Uint8Array([3]) }] });
    }

    // Ids that differ only in case are skipped on any folder, since a folder can move to a disk that ignores case. A drive compares names as it does.
    for (const caseless of kind === 'device' ? [false, true] : [CASELESS[kind]]) {
      it(`go to the folder${caseless ? ' that ignores case' : ''} and to another device as they are, skipping one of two that differ only in case`, async () => {
        const a = tab(device(), clock);
        await awkward(a);
        const folder = folderOf({ caseless });

        const report = await use(a, folder);

        expect(report.skipped).toEqual(['dagboards/a.dgb']);
        expect(folder.paths().filter((path) => path.startsWith('dagboards/'))).toEqual([
          'dagboards/%2Ehidden.dgb', 'dagboards/%EF%BD%9Aend.dgb', 'dagboards/%F0%9F%98%80 face.dgb', 'dagboards/100%25.dgb', 'dagboards/A.dgb', 'dagboards/a b.dgb',
          'dagboards/x%2Fy.dgb',
        ]);
        expect(dgbOf(folder, 'A').title).toBe('A');
        clock.tick();
        const b = tab(device(), clock);
        await use(b, folder);
        expect((await b.store.list(DAGBOARD)).map(({ id }) => id)).toEqual(IDS.filter((id) => id !== 'a').sort());
        expect(await b.store.dataPaths()).toEqual(['%.bin', 'b c.csv', 'dir/ｚ.bin']);
        expect((await b.registry.temporaryBricks()).map(({ functionId }) => functionId)).toContain('_private/my brick');
        await deleteDagboard(a, 'a');
        clock.tick();
        expect(Buffer.compare(await b.bundles.export(), await a.bundles.export())).toBe(0);
        // A keeps its own, and loses nothing at the next sync
        await saveDagboard(a, 'a', 'a');
        expect(await a.driver.sync()).toMatchObject({ deleted: [], removed: [], skipped: ['dagboards/a.dgb'] });
        expect((await a.store.list(DAGBOARD)).map(({ id }) => id)).toEqual([...IDS].sort());
      });
    }

    // Bricks and data files whose folders differ only in case: one would land in the other's folder on a disk that ignores case
    for (const caseless of kind === 'device' ? [false, true] : [CASELESS[kind]]) {
      it(`skip a brick or data file whose folder differs only in case from one the folder has${caseless ? ', on a folder that ignores case' : ''}, renaming nothing`, async () => {
        const a = tab(device(), clock);
        await saveBrick(a, '_private/Txt.upper', DOUBLE);
        await saveBrick(a, '_private/txt.lower', DOUBLE);
        await a.store.write({ data: [{ path: 'dir/a.csv', bytes: new Uint8Array([1]) }, { path: 'Dir/b.csv', bytes: new Uint8Array([2]) }] });
        const folder = folderOf({ caseless });
        const bricks = async () => (await a.registry.temporaryBricks()).map(({ functionId }) => functionId).sort();

        expect((await use(a, folder)).skipped).toEqual(['data/dir/a.csv', 'workspace/txt/lower.py']);
        expect(folder.paths().filter((path) => path.startsWith('data/') || path.startsWith('workspace/'))).toEqual([
          'data/Dir/b.csv', 'workspace/Txt/__init__.py', 'workspace/Txt/upper.py', 'workspace/__init__.py',
        ]);
        clock.tick();
        expect(await a.driver.sync()).toEqual({ ...NOTHING, skipped: ['data/dir/a.csv', 'workspace/txt/lower.py'] });
        expect(await bricks()).toEqual(['_private/Txt.upper', '_private/txt.lower']);
        expect(await a.store.dataPaths()).toEqual(['Dir/b.csv', 'dir/a.csv']);

        // Txt/ goes once its brick goes, with the __init__.py no brick needs, and txt.lower, which
        // waited meanwhile, is written in a txt/ of its own at the next sync
        await a.registry.deleteTemporary('_private/Txt.upper');
        clock.tick();
        expect(await a.driver.sync()).toMatchObject({
          removed: ['workspace/Txt/upper.py', 'workspace/Txt/__init__.py', '.dagboard/bricks/Txt/upper.json'], deleted: [], skipped: ['data/dir/a.csv', 'workspace/txt/lower.py'],
        });
        clock.tick();
        expect(await a.driver.sync()).toMatchObject({ written: ['workspace/txt/lower.py', '.dagboard/lock.json', 'workspace/txt/__init__.py', '.dagboard/bricks/txt/lower.json'], deleted: [], skipped: ['data/dir/a.csv'] });
        expect(folder.paths().filter((path) => path.startsWith('workspace/'))).toEqual(['workspace/__init__.py', 'workspace/txt/__init__.py', 'workspace/txt/lower.py']);
        clock.tick();
        expect(await a.driver.sync()).toEqual({ ...NOTHING, skipped: ['data/dir/a.csv'] });
        expect(await bricks()).toEqual(['_private/txt.lower']);
      });
    }

    it.skipIf(kind !== 'device' && !CASELESS[kind])('on a folder that ignores case, rename a dagboard whose name changes only in case', async () => {
      const a = tab(device(), clock);
      await saveDagboard(a, 'Board', 'board');
      const folder = folderOf({ caseless: true });
      await use(a, folder);
      await deleteDagboard(a, 'Board');
      await saveDagboard(a, 'board', 'board');
      clock.tick();

      expect(await a.driver.sync()).toMatchObject({ removed: ['dagboards/Board.dgb'], written: ['dagboards/board.dgb'], skipped: [] });
      expect(folder.paths()).toContain('dagboards/board.dgb');
      expect(dgbOf(folder, 'board').title).toBe('board');
      clock.tick();
      expect(await a.driver.sync()).toMatchObject({ deleted: [], removed: [], written: [] });
      expect((await a.store.list(DAGBOARD)).map(({ id }) => id)).toEqual(['board']);
    });
  });
});
