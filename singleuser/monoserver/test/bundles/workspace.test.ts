// The workspace's bundles over an in-memory IndexedDB: round trips of mq-init's and the lossless
// dagboards with byte-identical second exports, over each storage driver, from the repo layout,
// format 3, and from format 2's and format 1's bundles, with no stored id in any file a backup
// writes, exporting chosen dagboards with the data files their
// bricks name, the brick ids the dagboards' files name, where snapshots go, the bricks' metadata cache, previewing, importing with conflicts
// both ways, each refusal writing nothing, and another tab hearing an import. Also the user's
// settings and the appearance, which only the whole workspace takes, the workspace's part of the
// user's settings alone, with the device's kept by each browser, and a bundle from outside: its untrusted import, which writes nothing,
// and where its dagboards came from, which the import the user trusts records.

import { IDBFactory } from 'fake-indexeddb';
import { create, fromJson, toJson, type JsonObject } from '@bufbuild/protobuf';
import type { BundleConflicts } from '@microquant/contracts/bundles';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { FunctionInfoSchema } from '@microquant/contracts/shared/faasd';
import { UserSettingsSchema } from '@microquant/contracts/shared/settings';
import { describe, expect, it, vi } from 'vitest';
import { writeBundle } from '../../src/bundles/index.ts';
import { sha256, unzip, zip } from '../../src/bundles/files.ts';
import { fromTopFolder, LOCK, pyprojectText, readLock, readPyproject, readRepo, sharedSettings, type Repo } from '../../src/bundles/repo.ts';
import { mapBricks } from '../../src/sources/index.ts';
import { previewKey, type ObjectChange } from '../../src/store/index.ts';
import { DRIVERS } from '../store/drivers.ts';
import {
  APPEARANCE, DAGBOARD, dagboardUsing, FUNCTION_INFO, losslessDagboards, mqInitDagboards, PYODIDE_ID, R_ID, saveBrick, saveOldBrick,
  saveSettings, searchMetadata, SETTINGS_ID, SNAPSHOT, snapshot, USER_SETTINGS, workspace, type Workspace, type WorkspaceOptions,
} from './fixtures.ts';

// Where the dagboards from outside came from
const SOURCES = 'google.protobuf.Struct';

const encode = (value: string) => new TextEncoder().encode(value);
const decode = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);
const json = (bytes: Uint8Array | undefined): unknown => JSON.parse(decode(bytes));
const text = (value: unknown) => encode(JSON.stringify(value));

async function rejection(promise: Promise<unknown>): Promise<RpcError> {
  const err = await promise.then(() => undefined, (e: unknown) => e);
  expect(err).toBeInstanceOf(RpcError);
  return err as RpcError;
}

// An export's files, by path, in the zip's order
const filesOf = (bytes: Uint8Array): Map<string, Uint8Array> => unzip(bytes);

// An export's paths that start with `prefix`
const pathsOf = (bytes: Uint8Array, prefix = ''): string[] => [...filesOf(bytes).keys()].filter((path) => path.startsWith(prefix));

// An export read as a repo, by an app with the sample library
const readExport = (bytes: Uint8Array): Promise<Repo> => readRepo(fromTopFolder(unzip(bytes)), ['examples']);

// A bundle's files, changed by `edit`, zipped again
function edited(bytes: Uint8Array, edit: (files: Map<string, Uint8Array>) => void): Uint8Array {
  const files = filesOf(bytes);
  edit(files);
  return zip(files);
}

// The brick each of a dagboard's function nodes names, in node order
const functionIds = (dagboard: unknown): string[] =>
  Object.values((dagboard as { dag: { nodes: Record<string, { function: { functionId: string } }> } }).dag.nodes).map((node) => node.function.functionId);

// The bricks a dagboard's file names
const dgbFunctionIds = (bytes: Uint8Array | undefined): string[] => functionIds((json(bytes) as { dagboard: unknown }).dagboard);

// The workspace's part of the user's settings that a stored object holds, which its bundles carry:
// each browser keeps the rest, the device's
function workspacePart(object: JsonObject | null): JsonObject | null {
  if (object === null) {
    return null;
  }
  const { '@type': type, ...settings } = object;
  return { '@type': type!, ...(toJson(UserSettingsSchema, sharedSettings(fromJson(UserSettingsSchema, settings))) as JsonObject) };
}

// Everything a workspace holds, to compare: each object with its search metadata, and the data,
// and the workspace's part of the user's settings
async function contents(ws: Workspace) {
  const objects = async (type: string, part = (object: JsonObject | null) => object) =>
    Object.fromEntries((await ws.store.list(type)).map(({ id, object, metadata }) => [id, { object: part(object), searchMetadata: metadata.searchMetadata }]));
  return {
    dagboards: await objects(DAGBOARD),
    functions: await objects(FUNCTION_INFO),
    snapshots: await objects(SNAPSHOT),
    data: (await ws.store.dataFiles()).map(({ path, bytes }) => [path, [...bytes]]),
    userSettings: await objects(USER_SETTINGS, workspacePart),
    appearance: await objects(APPEARANCE),
    sources: await objects(SOURCES),
  };
}

type Held = Awaited<ReturnType<typeof contents>>;

// What a workspace holds, as a dagboard's file keeps it: a description, an icon and tags only
// when they have a value, so an empty description or tag list is read back as none, and a brick id
// with no /, such as multi-user's older test.akeo.utils.ticker_splitter, which the file names as it
// is, read back as a relative reference, a workspace brick's
function keptByDgb(held: Held): Held {
  type Metadata = Held['dagboards'][string]['searchMetadata'];
  const kept = (metadata: Metadata): Metadata => {
    if (metadata === null) {
      return null;
    }
    const { description, icon } = metadata.singleValue;
    const tags = metadata.multiValue.tags?.items ?? [];
    return description || icon || tags.length > 0
      ? { singleValue: { ...(description && { description }), ...(icon && { icon }) }, multiValue: tags.length > 0 ? { tags: { items: tags } } : {} }
      : null;
  };
  return {
    ...held,
    dagboards: Object.fromEntries(Object.entries(held.dagboards).map(([id, dagboard]) => [id, {
      ...dagboard,
      object: dagboard.object && mapBricks(dagboard.object, (brick) => (brick.includes('/') ? brick : `_private/${brick}`)),
      searchMetadata: kept(dagboard.searchMetadata),
    }])),
  };
}

// Exports `ws`, imports that into an empty workspace that `open` gives, exports again, and checks
// both the bytes and what the second workspace holds
async function roundTrip(ws: Workspace, open: (options: WorkspaceOptions) => Workspace): Promise<Uint8Array> {
  const first = await ws.bundles.export();
  const empty = open({ now: () => new Date('2030-01-01T00:00:00Z') });
  await empty.bundles.import(first, 'skip');
  const second = await empty.bundles.export();
  expect(Buffer.compare(second, first)).toBe(0);
  expect(keptByDgb(await contents(empty))).toEqual(keptByDgb(await contents(ws)));
  return first;
}

// The format 1 bundle an older export wrote, of everything `ws` holds
async function formatOne(ws: Workspace): Promise<Uint8Array> {
  const { lock, dagboards, bricks, data, settings } = await ws.bundles.contents();
  return writeBundle({
    build: 'test', runtimes: lock.runtimes, data, settings,
    dagboards: dagboards.map(({ id, dagboard, searchMetadata, snapshot }) => ({ id, dagboard, searchMetadata, ...(snapshot !== undefined && { snapshot }) })),
    functions: bricks.map(({ id, code, metadata }) => ({ id, info: create(FunctionInfoSchema, { code, metadata }) })),
  });
}

// Imports the format 1 bundle of `ws` into an empty workspace, which then holds what `ws` holds
// and exports, in the repo layout, what `ws` exports, and round trips that export
async function roundTripFromOne(ws: Workspace, open: (options: WorkspaceOptions) => Workspace): Promise<Uint8Array> {
  const imported = open({});
  await imported.bundles.import(await formatOne(ws), 'skip');
  expect(await contents(imported)).toEqual(await contents(ws));
  const first = await roundTrip(imported, open);
  expect(Buffer.compare(first, await ws.bundles.export())).toBe(0);
  return first;
}

// A backup as format 2 wrote it, from one `ws` wrote: its runtimes by their stored ids, in its
// lock and its bricks' metadata, and the user's own favourite dagboards as ui-core keeps them
async function formatTwo(ws: Workspace): Promise<Uint8Array> {
  const stored: Record<string, JsonObject> = { 'microquant/pyodide': PYODIDE_ID, 'microquant/r': R_ID };
  return edited(await ws.bundles.export(), (files) => {
    for (const [path, bytes] of files) {
      if (path === LOCK) {
        const lock = json(bytes) as { runtimes: { id: string }[] };
        files.set(path, text({ ...lock, format: 2, runtimes: lock.runtimes.map((runtime) => ({ ...runtime, id: stored[runtime.id] })) }));
      } else if (path.startsWith('.dagboard/bricks/')) {
        const brick = json(bytes) as { metadata: { runtimeEnvId: string } };
        files.set(path, text({ ...brick, metadata: { ...brick.metadata, runtimeEnvId: stored[brick.metadata.runtimeEnvId] } }));
      } else if (path === '.dagboard/settings/user.json') {
        const user = json(bytes) as { userSettings: { favourites: string[] } };
        const favourites = user.userSettings.favourites.map((favourite) => favourite.replace(/^dagboard:/, 'dashboard:_root._private.'));
        files.set(path, text({ ...user, userSettings: { ...user.userSettings, favourites } }));
      }
    }
  });
}

// The user's settings, as ui-core saves them, and the appearance
const USER = {
  favourites: ['dashboard:_root._private.D1'],
  siteAppearance: { colorScheme: 'dark', displayKeyboardShortcuts: true, styles: { spotlightResults: 'contextual', functionPage: { runOnSave: true } } },
};
// and as a backup writes them: the workspace's part alone, a favourite of the user's own by its
// title, without the device's, such as the theme, which stay with each browser
const USER_FILE = { favourites: ['dagboard:D1'] };
const LOOK = { primaryColor: 'teal', customCss: '.title { font-weight: 600; }', styles: { radius: 'md' } };
const reminder = (lastExport: string) => ({ off: false, lastExport });
// The user's settings with these styles too
const userWith = (styles: JsonObject) => ({ ...USER, siteAppearance: { ...USER.siteAppearance, styles: { ...USER.siteAppearance.styles, ...styles } } });

// Bricks, each a module that defines handle(), as bridge-core finds them
const DOUBLE = 'def handle(x):\n    return 2 * x\n';
const FIT = 'def handle(y):\n    return y\n';
const UNUSED = 'def handle():\n    return 1\n';

// D1 uses a temporary brick, a library brick and an enterprise one; D2 another temporary brick,
// in a runtime the catalogue doesn't have. D1 has a snapshot, and the workspace a data file, the
// user's settings and the appearance.
async function sample(ws = workspace()): Promise<Workspace> {
  await saveBrick(ws, '_private/double', DOUBLE);
  await saveBrick(ws, '_private/fit', FIT, R_ID);
  await saveBrick(ws, '_private/unused', UNUSED);
  await ws.store.save({ type: DAGBOARD, id: 'D1', object: dagboardUsing('_private/double', '_root.lib/examples/math.sqrt', 'test.shared/examples/upper'), searchMetadata: searchMetadata('first', 'demo') });
  await ws.store.save({ type: DAGBOARD, id: 'D2', object: dagboardUsing('_private/fit'), searchMetadata: searchMetadata('second') });
  await ws.store.save({ type: SNAPSHOT, id: 'D1', object: snapshot(1) });
  await ws.store.write({ data: [{ path: 'prices.csv', bytes: encode('close\n1\n') }] });
  await saveSettings(ws, { userSettings: USER, appearance: LOOK });
  return ws;
}

describe.each(DRIVERS)('round trips over the $name driver give a byte-identical second export', ({ storage }) => {
  // An empty workspace on new storage
  const open = (options: WorkspaceOptions = {}) => workspace({ driver: storage()(), ...options });
  const nine = () => mqInitDagboards().filter(({ n }) => Number(n) >= 45 && Number(n) <= 53);

  it("of mq-init's nine saved dagboards", async () => {
    const fixtures = nine();
    expect(fixtures.map(({ n }) => n)).toEqual(['45', '46', '47', '48', '49', '50', '51', '52', '53']);
    const ws = open();
    for (const { request } of fixtures) {
      await ws.objects.putObject(request);
    }
    const repo = await readExport(await roundTrip(ws, open));
    expect(repo.dagboards.map(({ id }) => id)).toEqual([
      'Correlation Analysis', 'Custom Examples', 'Heatmap Example', 'Histogram Example', 'LineChart Example', 'Market Movers',
      'Performance vs Benchmark', 'StockChart Example', 'Technical Analysis',
    ]);
    // Its file leaves out the empty description
    expect(repo.dagboards.find(({ id }) => id === 'Heatmap Example')?.searchMetadata).toEqual({
      singleValue: { icon: 'tabler:layout-dashboard' }, multiValue: { tags: { items: ['example'] } },
    });
    // Their bricks are the multi-user library's, which this app doesn't have
    expect(repo.bricks).toEqual([]);
    expect(repo.lock).toEqual({ libraries: [], runtimes: [] });
  });

  it('of every dagboard mq-init saves', async () => {
    const ws = open();
    for (const { request } of mqInitDagboards()) {
      await ws.objects.putObject(request);
    }
    expect((await readExport(await roundTrip(ws, open))).dagboards.length).toBeGreaterThan(9);
  });

  it("of the lossless dagboards", async () => {
    const fixtures = losslessDagboards();
    expect(fixtures.map(({ name }) => name)).toEqual(['kept-parts', 'settings-and-layouts', 'unknown-widgets']);
    const ws = open();
    for (const { name, dagboard } of fixtures) {
      await ws.store.save({ type: DAGBOARD, id: name, object: { '@type': DAGBOARD, ...dagboard }, searchMetadata: searchMetadata(name) });
    }
    const repo = await readExport(await roundTrip(ws, open));
    expect(repo.dagboards.map(({ dagboard }) => [dagboard.modals.length > 0, Object.keys(dagboard.dag?.nodes ?? {}).length > 0]))
      .toEqual([[true, true], [false, true], [false, true]]);
  });

  it('of a workspace with temporary bricks, library bricks, snapshots, data and settings', async () => {
    const repo = await readExport(await roundTrip(await sample(open()), open));
    expect(repo.dagboards.map(({ id, snapshot: s }) => [id, s !== undefined])).toEqual([['D1', true], ['D2', false]]);
    expect(repo.bricks.map(({ id }) => id)).toEqual(['_private/double', '_private/fit', '_private/unused']);
    expect(repo.data.map(({ path }) => path)).toEqual(['prices.csv']);
    expect(repo.settings.user).toMatchObject({ id: SETTINGS_ID, userSettings: { favourites: USER.favourites } });
    expect(repo.settings.user?.userSettings.siteAppearance).toBeUndefined();
    expect(repo.settings.appearance).toMatchObject({ id: SETTINGS_ID, appearance: LOOK });
  });

  it("of a workspace that names its library, and keeps a dagboard's results with it", async () => {
    const ws = await sample(open());
    await ws.store.save({ type: SNAPSHOT, id: 'D2', object: snapshot(2) });
    await saveSettings(ws, { userSettings: userWith({ workspaceLibrary: 'mine', committedResults: ['D2'] }) });
    const repo = await readExport(await roundTrip(ws, open));
    expect(repo.library).toBe('mine');
    expect(repo.dagboards.map(({ id, results }) => [id, results])).toEqual([['D1', false], ['D2', true]]);
  });

  it('of a workspace whose settings have only the export reminder', async () => {
    const ws = open();
    await saveSettings(ws, { userSettings: { siteAppearance: { styles: { exportReminder: reminder('2026-01-01T00:00:00.000Z') } } } });
    const first = await ws.bundles.export();
    const empty = open();
    await empty.bundles.import(first, 'skip');
    expect(Buffer.compare(await empty.bundles.export(), first)).toBe(0);
    expect((await readExport(first)).settings.user?.userSettings.siteAppearance).toBeUndefined();
  });

  it('of a format 1 bundle, whose import exports in the repo layout what the workspace it came from does', async () => {
    const ws = await sample(open());
    for (const { request } of nine()) {
      await ws.objects.putObject(request);
    }
    const repo = await readExport(await roundTripFromOne(ws, open));
    expect([repo.formatVersion, repo.library, repo.dagboards.length, repo.bricks.length]).toEqual([3, 'workspace', 11, 3]);
  });

  // What a backup writes names the user's own bricks by their path, the app's by their library,
  // runtimes as microquant/…, and others' bricks by their public refs, never by a stored id
  it('of a backup with the user\'s own, built-in and published bricks, runtimes and favourites, none of whose files has a stored id', async () => {
    const files = filesOf(await roundTrip(await sample(open()), open));
    expect(json(files.get('.dagboard/settings/user.json'))).toMatchObject({ userSettings: { favourites: ['dagboard:D1'] } });
    expect(dgbFunctionIds(files.get('dagboards/D1.dgb'))).toEqual(['double', 'examples/math.sqrt', 'test.shared/examples/upper']);
    for (const [path, bytes] of files) {
      expect(decode(bytes), path).not.toMatch(/_private|_root/);
    }
  });

  it('of a format 2 backup, whose import holds and exports what the workspace it came from does', async () => {
    const ws = await sample(open());
    const imported = open({});
    await imported.bundles.import(await formatTwo(ws), 'skip');
    expect(keptByDgb(await contents(imported))).toEqual(keptByDgb(await contents(ws)));
    expect(Buffer.compare(await roundTrip(imported, open), await ws.bundles.export())).toBe(0);
  });
});

describe('export', () => {
  it('exports chosen dagboards with the temporary bricks and snapshots they use, and the libraries and runtimes those use', async () => {
    const ws = await sample();
    const files = filesOf(await ws.bundles.export(['D1']));
    expect([...files.keys()]).toEqual([
      '.dagboard/bricks/double.json', '.dagboard/lock.json', '.dagboard/snapshots/D1.json', '.gitignore', 'README.md', 'dagboards/D1.dgb',
      'pyproject.toml', 'workspace/__init__.py', 'workspace/double.py',
    ]);
    expect(json(files.get('.dagboard/lock.json'))).toEqual({
      edition: 'single-user',
      format: 3,
      // The sample library, whose math.sqrt D1 uses
      libraries: [{ name: 'examples' }],
      // Pyodide's Python, for _private/double and the library's math.sqrt, by its ref
      runtimes: [{
        dependencies: [{ name: 'examples', version: '0.1.0' }, { name: 'pandas', version: '2.2.3' }],
        id: 'microquant/pyodide', language: 'python', languageVersion: '3.14.2',
      }],
    });
    expect(json(files.get('dagboards/D1.dgb'))).toMatchObject({ format: 'dgb/1', title: 'D1', description: 'first', icon: 'tabler:layout-dashboard', tags: ['demo'] });
    expect(decode(files.get('workspace/double.py'))).toBe(DOUBLE);
    expect(json(files.get('.dagboard/bricks/double.json'))).toMatchObject({
      code: await sha256(encode(DOUBLE)), metadata: { doc: DOUBLE, inputs: [{ name: 'x' }], runtimeEnvId: 'microquant/pyodide' },
    });
    expect(json(files.get('.dagboard/snapshots/D1.json'))).toMatchObject({ title: 'D1', dagResults: { computationUuid: 'run-1' } });
    expect(decode(files.get('pyproject.toml'))).toBe(pyprojectText('workspace'));
    expect(decode(files.get('.gitignore'))).toBe('.dagboard/snapshots/\nconflicts/\n');
    expect(files.get('workspace/__init__.py')).toEqual(new Uint8Array());
  });

  it("exports chosen dagboards with the data files their bricks name, in their code or defaults, or the dagboards' values name", async () => {
    const ws = workspace();
    const paths = ['sales/Orders.csv', 'sales/Returns.csv', 'prices.csv', 'rates.csv', 'unused.csv', 'other.csv'];
    await ws.store.write({ data: paths.map((path, i) => ({ path, bytes: new Uint8Array([i]) })) });
    await saveBrick(ws, '_private/orders', "def handle(x):\n    return len(os.listdir('data/sales/'))\n");
    await saveBrick(ws, '_private/unused', 'def handle():\n    return open("data/unused.csv").read()\n');
    await ws.store.save({
      type: FUNCTION_INFO, id: 'rates', object: {
        '@type': FUNCTION_INFO, code: 'def handle(path):\n    return path\n',
        metadata: { inputs: [{ name: 'path', spec: { defaultValue: { scalar: { string: 'data/rates.csv' } } } }], runtimeEnvId: PYODIDE_ID },
      },
    });
    const dagboard = dagboardUsing('_private/orders', '_private/rates', '_root.lib/examples/math.sqrt') as { dag: { nodes: Record<string, { function: JsonObject }> } };
    dagboard.dag.nodes['3'].function.inputs = [{ name: 'x', spec: { fixture: { scalar: { string: './data/prices.csv' } } } }];
    await ws.store.save({ type: DAGBOARD, id: 'Sales', object: dagboard as JsonObject });

    const repo = await readExport(await ws.bundles.export(['Sales']));
    expect(repo.data.map(({ path, bytes }) => [path, [...bytes]])).toEqual([['prices.csv', [2]], ['rates.csv', [3]], ['sales/Orders.csv', [0]], ['sales/Returns.csv', [1]]]);
    expect((await readExport(await ws.bundles.export(['Sales', 'Sales']))).data).toHaveLength(4);
  });

  it("exports a chosen dagboard with the data file its value names as a brick reads it, with spaces at its ends or Windows' separator", async () => {
    const ws = workspace();
    await ws.store.write({ data: ['prices.csv', 'sales/Orders.csv', 'rates.csv', 'other.csv'].map((path, i) => ({ path, bytes: new Uint8Array([i]) })) });
    const dagboard = dagboardUsing('_root.lib/examples/math.sqrt', '_root.lib/examples/math.sqrt', '_root.lib/examples/math.sqrt') as { dag: { nodes: Record<string, { function: JsonObject }> } };
    dagboard.dag.nodes['1'].function.inputs = [{ name: 'x', spec: { fixture: { scalar: { string: 'data\\prices.csv' } } } }];
    dagboard.dag.nodes['2'].function.inputs = [{ name: 'x', spec: { fixture: { scalar: { string: ' data/sales/Orders.csv ' } } } }];
    dagboard.dag.nodes['3'].function.inputs = [{ name: 'x', spec: { fixture: { scalar: { string: '.\\data\\rates.csv\n' } } } }];
    await ws.store.save({ type: DAGBOARD, id: 'Sales', object: dagboard as JsonObject });

    const repo = await readExport(await ws.bundles.export(['Sales']));
    expect(repo.data.map(({ path }) => path)).toEqual(['prices.csv', 'rates.csv', 'sales/Orders.csv']);
  });

  it("names the workspace's bricks by their module path, relative, and the library's <library>/<module.path> in the dagboards' files, and imports them as their ids", async () => {
    const ws = workspace();
    const UPPER = 'def handle(text):\n    return text.upper()\n';
    await saveBrick(ws, '_private/txt.upper', UPPER);
    const ids = ['_private/txt.upper', '_root.lib/examples/math.sqrt', '_root.lib/gone/x', 'test.shared/examples/upper'];
    await ws.store.save({ type: DAGBOARD, id: 'Text', object: dagboardUsing(...ids) });
    const bytes = await ws.bundles.export();
    // A library the app doesn't have, and an enterprise brick, keep their ids
    expect(dgbFunctionIds(filesOf(bytes).get('dagboards/Text.dgb'))).toEqual(['txt.upper', 'examples/math.sqrt', '_root.lib/gone/x', 'test.shared/examples/upper']);
    expect(pathsOf(bytes, 'workspace/')).toEqual(['workspace/__init__.py', 'workspace/txt/__init__.py', 'workspace/txt/upper.py']);
    expect(pathsOf(bytes, '.dagboard/bricks/')).toEqual(['.dagboard/bricks/txt/upper.json']);

    const target = workspace();
    await target.bundles.import(bytes, 'skip');
    expect(functionIds((await target.store.get(DAGBOARD, 'Text')).object)).toEqual(ids);
    expect((await target.registry.get('_private/txt.upper')).code).toBe(UPPER);
  });

  it("names the workspace's bricks after the library the user's settings name, which pyproject.toml keeps and an import takes", async () => {
    const ws = await sample();
    await saveSettings(ws, { userSettings: userWith({ workspaceLibrary: 'mine' }) });
    const bytes = await ws.bundles.export();
    const files = filesOf(bytes);
    expect(decode(files.get('pyproject.toml'))).toBe('[project]\nname = "mine"\nversion = "0.1.0"\n\n[tool.bricks]\nname = "mine"\nbrowser-exclude = []\n');
    expect(pathsOf(bytes).filter((path) => path.endsWith('.py'))).toEqual(['mine/__init__.py', 'mine/double.py', 'mine/fit.py', 'mine/unused.py']);
    expect(dgbFunctionIds(files.get('dagboards/D1.dgb'))).toEqual(['double', 'examples/math.sqrt', 'test.shared/examples/upper']);
    // The user's settings leave the library to pyproject.toml
    expect(json(files.get('.dagboard/settings/user.json'))).toEqual({ id: SETTINGS_ID, userSettings: USER_FILE });

    const target = workspace();
    await target.bundles.import(bytes, 'skip');
    expect(functionIds((await target.store.get(DAGBOARD, 'D1')).object)).toEqual(['_private/double', '_root.lib/examples/math.sqrt', 'test.shared/examples/upper']);
    expect((await target.store.get(USER_SETTINGS, SETTINGS_ID)).object).toMatchObject({ siteAppearance: { styles: { workspaceLibrary: 'mine' } } });
    expect(Buffer.compare(await target.bundles.export(), bytes)).toBe(0);
  });

  it("keeps workspace as the library when the user's settings name one of the app's libraries, or no Python identifier", async () => {
    for (const name of ['examples', 'my-lib', 3]) {
      const ws = workspace();
      await saveSettings(ws, { userSettings: { siteAppearance: { styles: { workspaceLibrary: name } } } });
      expect(readPyproject(decode(filesOf(await ws.bundles.export()).get('pyproject.toml'))).name, String(name)).toBe('workspace');
    }
  });

  it("keeps the results of the dagboards the user's settings name with them, in dagboards/, and the others' in .dagboard/snapshots/, which git ignores", async () => {
    const ws = await sample();
    await ws.store.save({ type: SNAPSHOT, id: 'D2', object: snapshot(2) });
    await saveSettings(ws, { userSettings: userWith({ committedResults: ['D2', 'none'] }) });
    const bytes = await ws.bundles.export();
    expect(pathsOf(bytes).filter((path) => path.startsWith('dagboards/') || path.startsWith('.dagboard/snapshots/'))).toEqual([
      '.dagboard/snapshots/D1.json', 'dagboards/D1.dgb', 'dagboards/D2.dgb', 'dagboards/D2.results.json',
    ]);
    expect(json(filesOf(bytes).get('dagboards/D2.results.json'))).toMatchObject({ title: 'D2', dagResults: { computationUuid: 'run-2' } });
    // A dagboard's own bundle keeps them as the workspace's does
    expect(pathsOf(await ws.bundles.export(['D1', 'D2']), 'dagboards/')).toEqual(['dagboards/D1.dgb', 'dagboards/D2.dgb', 'dagboards/D2.results.json']);

    // Both are the dagboards' snapshots once imported
    const target = workspace();
    await target.bundles.import(bytes, 'skip');
    const held = await contents(target);
    expect(Object.keys(held.snapshots)).toEqual(['D1', 'D2']);
    expect(held.snapshots).toEqual((await contents(ws)).snapshots);
  });

  it("adds the user's settings, the appearance and the data files to the whole workspace only", async () => {
    const ws = await sample();
    const whole = await ws.bundles.export();
    expect(pathsOf(whole, '.dagboard/settings/')).toEqual(['.dagboard/settings/appearance.json', '.dagboard/settings/user.json']);
    expect(json(filesOf(whole).get('.dagboard/settings/appearance.json'))).toEqual({ appearance: LOOK, id: SETTINGS_ID });
    expect(json(filesOf(whole).get('.dagboard/settings/user.json'))).toEqual({ id: SETTINGS_ID, userSettings: USER_FILE });
    expect(pathsOf(whole, 'data/')).toEqual(['data/prices.csv']);
    expect(decode(filesOf(whole).get('data/prices.csv'))).toBe('close\n1\n');
    // A dagboard's bundle has none, so whoever opens it keeps their look
    const one = await ws.bundles.export(['D1']);
    expect([...pathsOf(one, '.dagboard/settings/'), ...pathsOf(one, 'data/')]).toEqual([]);
  });

  it('leaves out settings the workspace doesn\'t have', async () => {
    const ws = workspace();
    await saveSettings(ws, { appearance: LOOK });
    expect((await readExport(await ws.bundles.export())).settings).toEqual({ appearance: expect.objectContaining({ id: SETTINGS_ID }) });
    expect(pathsOf(await workspace().bundles.export(), '.dagboard/settings/')).toEqual([]);
  });

  it('leaves the export reminder\'s state out of the user\'s settings', async () => {
    const ws = workspace();
    await saveSettings(ws, { userSettings: userWith({ exportReminder: reminder('2026-01-01T00:00:00.000Z') }) });
    expect(json(filesOf(await ws.bundles.export()).get('.dagboard/settings/user.json'))).toEqual({ id: SETTINGS_ID, userSettings: USER_FILE });
  });

  it('locks a runtime the catalogue lacks by its id alone', async () => {
    const repo = await readExport(await (await sample()).bundles.export(['D2']));
    expect(repo.lock.runtimes.map(({ id, language }) => [id?.name, language])).toEqual([['r', '']]);
    // D2 uses no library brick
    expect(repo.lock.libraries).toEqual([]);
  });

  it('gives the same bytes each time, whatever order and time things were saved in', async () => {
    const ws = await sample();
    expect(Buffer.compare(await ws.bundles.export(), await ws.bundles.export())).toBe(0);

    const a = workspace({ now: () => new Date('2026-01-01T00:00:00Z') });
    const b = workspace({ now: () => new Date('2027-06-01T12:00:00Z') });
    const object = (order: string[]) => ({
      ...dagboardUsing('_private/f'),
      defaultValues: Object.fromEntries(order.map((n) => [n, { items: [{ name: 'x', value: { scalar: { float: Number(n) } } }] }])),
    });
    await saveBrick(a, '_private/b', FIT);
    await saveBrick(a, '_private/a', DOUBLE);
    await a.store.save({ type: DAGBOARD, id: 'one', object: object(['1', '-1']) });
    await a.store.save({ type: DAGBOARD, id: 'two', object: dagboardUsing() });
    await b.store.save({ type: DAGBOARD, id: 'two', object: dagboardUsing() });
    await b.store.save({ type: DAGBOARD, id: 'one', object: object(['-1', '1']) });
    await saveBrick(b, '_private/a', DOUBLE);
    await saveBrick(b, '_private/b', FIT);
    expect(Buffer.compare(await a.bundles.export(), await b.bundles.export())).toBe(0);
  });

  it('answers NOT_FOUND for a dagboard that isn\'t there', async () => {
    const err = await rejection((await sample()).bundles.export(['D1', 'none']));
    expect(err).toMatchObject({ code: Code.NOT_FOUND, message: 'No id `none`' });
  });
});

describe('a repo to share', () => {
  it("is the workspace's export without the snapshots git ignores, under its library's folder, and imports as the export does", async () => {
    const ws = await sample();
    await ws.store.save({ type: SNAPSHOT, id: 'D2', object: snapshot(2) });
    await saveSettings(ws, { userSettings: userWith({ committedResults: ['D2'] }) });
    const whole = filesOf(await ws.bundles.export());
    const shared = filesOf(await ws.bundles.exportRepo());
    // Only D2's results, which it keeps with it
    expect([...shared.keys()]).toEqual([...whole.keys()].filter((path) => !path.startsWith('.dagboard/snapshots/')).map((path) => `workspace/${path}`));
    expect([...whole.keys()]).toContain('.dagboard/snapshots/D1.json');
    expect([...shared.keys()]).toContain('workspace/dagboards/D2.results.json');
    for (const [path, bytes] of shared) {
      if (path === `workspace/${LOCK}`) continue;
      expect(Buffer.compare(bytes, whole.get(path.slice('workspace/'.length))!), path).toBe(0);
    }
    // It's for other people, so it isn't a backup, which another app would open as it is
    expect(readLock(shared.get(`workspace/${LOCK}`)!)).toEqual({ ...readLock(whole.get(LOCK)!), backup: false });
    expect(readLock(whole.get(LOCK)!).backup).toBe(true);

    const target = workspace();
    await expect(target.bundles.preview(await ws.bundles.exportRepo())).resolves.toMatchObject({
      formatVersion: 3, readable: true, backup: false, dagboards: [{ id: 'D1', snapshot: false }, { id: 'D2', snapshot: true }],
    });
    await target.bundles.import(await ws.bundles.exportRepo(), 'skip');
    expect(Object.keys((await contents(target)).snapshots)).toEqual(['D2']);
  });

  it("is under the folder of the library the user's settings name, with a README that links to the repo the settings name", async () => {
    const ws = await sample();
    await saveSettings(ws, { userSettings: userWith({ workspaceLibrary: 'mine', gitRemote: 'https://github.com/ada/dagboards.git' }) });
    const shared = filesOf(await ws.bundles.exportRepo());
    expect([...shared.keys()].every((path) => path.startsWith('mine/'))).toBe(true);
    expect([...shared.keys()]).toContain('mine/mine/double.py');
    const readme = decode(shared.get('mine/README.md'));
    expect(readme.startsWith('# mine\n')).toBe(true);
    expect(readme).toContain('[Open in dagboard.ai](https://dagboard.ai/open?src=git:github.com/ada/dagboards)');
    // The URL is kept in .dagboard/, with the user's settings
    expect(json(shared.get('mine/.dagboard/settings/user.json'))).toMatchObject({ userSettings: { siteAppearance: { styles: { gitRemote: 'https://github.com/ada/dagboards.git' } } } });
    // The backup's README has the same link
    expect(decode(filesOf(await ws.bundles.export()).get('README.md'))).toBe(readme);
  });
});

describe('preview', () => {
  it('says what the bundle holds, which ids exist and what the app lacks, writing nothing', async () => {
    const bytes = await (await sample()).bundles.export();
    const target = workspace({ library: [] });
    await target.store.save({ type: DAGBOARD, id: 'D2', object: dagboardUsing() });
    await target.store.write({ data: [{ path: 'prices.csv', bytes: new Uint8Array([1]) }] });
    await saveSettings(target, { appearance: { primaryColor: 'red' } });
    const before = await contents(target);
    const read = vi.spyOn(target.registry, 'readMetadata');
    expect(await target.bundles.preview(bytes)).toEqual({
      formatVersion: 3,
      readable: true,
      edition: 'single-user',
      build: '',
      // A whole workspace's export
      backup: true,
      runtimes: [
        {
          id: PYODIDE_ID, language: 'python', languageVersion: '3.14.2',
          dependencies: [{ name: 'examples', version: '0.1.0' }, { name: 'pandas', version: '2.2.3' }],
        },
        { id: R_ID },
      ],
      dagboards: [
        { id: 'D1', searchMetadata: searchMetadata('first', 'demo'), snapshot: true, exists: false },
        // Its file leaves out the empty tags
        { id: 'D2', searchMetadata: { singleValue: searchMetadata('second').singleValue, multiValue: {} }, snapshot: false, exists: true },
      ],
      functions: [{ id: '_private/double', exists: false }, { id: '_private/fit', exists: false }, { id: '_private/unused', exists: false }],
      data: [{ path: 'prices.csv', exists: true }],
      settings: [{ type: APPEARANCE, id: SETTINGS_ID, exists: true }, { type: USER_SETTINGS, id: SETTINGS_ID, exists: false }],
      missingRuntimes: [R_ID],
      // This app has no examples library, whose reference the dagboard keeps, and no app has the multi-user library's bricks
      missingBricks: ['examples/math.sqrt', 'test.shared/examples/upper'],
    });
    expect(await contents(target)).toEqual(before);
    // The bricks' metadata is in the bundle, and a preview asks no runtime for any
    expect(read).not.toHaveBeenCalled();
  });

  it('reads a format 1 bundle', async () => {
    const bytes = await formatOne(await sample());
    expect(await workspace().bundles.preview(bytes)).toMatchObject({
      formatVersion: 1, readable: true, edition: 'single-user', build: 'test',
      dagboards: [
        { id: 'D1', searchMetadata: searchMetadata('first', 'demo'), snapshot: true, exists: false },
        { id: 'D2', searchMetadata: searchMetadata('second'), snapshot: false, exists: false },
      ],
      functions: [{ id: '_private/double', exists: false }, { id: '_private/fit', exists: false }, { id: '_private/unused', exists: false }],
      missingRuntimes: [R_ID],
      missingBricks: ['test.shared/examples/upper'],
    });
  });

  it("refuses a zip that holds no backup at its top, saying what a backup has, such as a workbook or a backup's folder zipped in another", async () => {
    const backup = await (await sample()).bundles.export();
    const zips = [
      zip(new Map([['[Content_Types].xml', encode('<Types/>')], ['xl/workbook.xml', encode('<workbook/>')]])),
      zip(new Map()),
      zip(new Map([...filesOf(backup)].map(([path, file]) => [`outer/inner/${path}`, file]))),
    ];
    for (const bytes of zips) {
      const err = await rejection(workspace().bundles.preview(bytes));
      expect({ code: err.code, message: err.message }).toEqual({
        code: Code.INVALID_ARGUMENT,
        message: "the zip has no pyproject.toml at its top, as a backup that Export workspace writes has, nor a workspace's settings.json, nor the manifest.json of an older bundle",
      });
    }
  });

  it('reads a repo zipped under one top folder, as archivers zip a folder', async () => {
    const bytes = await (await sample()).bundles.export(['D1']);
    const folder = zip(new Map([...filesOf(bytes)].map(([path, file]) => [`My Workspace/${path}`, file])));
    const target = workspace();
    expect(await target.bundles.preview(folder)).toEqual(await target.bundles.preview(bytes));
    await target.bundles.import(folder, 'skip');
    expect(Buffer.compare(await target.bundles.export(['D1']), bytes)).toBe(0);
  });

  it("reads a backup whose entries' names use backslashes, as Windows PowerShell's Compress-Archive writes them", async () => {
    const bytes = await (await sample()).bundles.export();
    const backslashed = zip(new Map([...filesOf(bytes)].map(([path, file]) => [`My Workspace\\${path.replaceAll('/', '\\')}`, file])));
    const target = workspace();
    const preview = await target.bundles.preview(backslashed);
    expect(preview.backup).toBe(true);
    expect(preview).toEqual(await target.bundles.preview(bytes));
    await target.bundles.import(backslashed, 'skip');
    expect(Buffer.compare(await target.bundles.export(), bytes)).toBe(0);
  });

  it('reads a newer format version, of either format, as one it can\'t import', async () => {
    const unread = { backup: false, runtimes: [], dagboards: [], functions: [], data: [], settings: [], missingRuntimes: [], missingBricks: [] };
    const newer = zip(new Map([['manifest.json', text({ formatVersion: 2, edition: 'single-user', build: 'next' })]]));
    expect(await workspace().bundles.preview(newer)).toEqual({ formatVersion: 2, readable: false, edition: 'single-user', build: 'next', ...unread });
    const newerRepo = edited(await (await sample()).bundles.export(), (files) => files.set('.dagboard/lock.json', text({ format: 5, edition: 'single-user' })));
    expect(await workspace().bundles.preview(newerRepo)).toEqual({ formatVersion: 5, readable: false, edition: 'single-user', build: '', ...unread });
    // A dagboard's file in a newer format than dgb/1, in a repo of this one
    const newerDgb = edited(await (await sample()).bundles.export(), (files) => {
      const dgb = json(files.get('dagboards/D1.dgb')!) as JsonObject;
      files.set('dagboards/D1.dgb', text({ ...dgb, format: 'dgb/2' }));
    });
    expect(await workspace().bundles.preview(newerDgb)).toEqual({ formatVersion: 3, readable: false, edition: 'single-user', build: '', ...unread });
  });
});

describe('import', () => {
  // A workspace with its own D1, _private/double, D2's snapshot, data file and user's settings,
  // under the same ids, and no appearance
  async function conflicting(): Promise<Workspace> {
    const ws = workspace();
    await saveBrick(ws, '_private/double', 'def handle(mine):\n    return mine\n');
    await ws.store.save({ type: DAGBOARD, id: 'D1', object: dagboardUsing('_private/mine'), searchMetadata: searchMetadata('mine') });
    await ws.store.save({ type: DAGBOARD, id: 'D2', object: dagboardUsing('_private/mine') });
    await ws.store.save({ type: SNAPSHOT, id: 'D2', object: snapshot(7) });
    await ws.store.write({ data: [{ path: 'prices.csv', bytes: new Uint8Array([7]) }] });
    await saveSettings(ws, { userSettings: { siteAppearance: { colorScheme: 'light' } } });
    return ws;
  }

  it('replaces the ids that exist, when asked, giving each dagboard the bundle\'s snapshot or none', async () => {
    const source = await sample();
    const target = await conflicting();
    const answer = await target.bundles.import(await source.bundles.export(), 'replace');
    expect(answer).toEqual({
      imported: {
        dagboards: ['D1', 'D2'], functions: ['_private/double', '_private/fit', '_private/unused'], data: ['prices.csv'],
        settings: [APPEARANCE, USER_SETTINGS],
      },
      skipped: { dagboards: [], functions: [], data: [], settings: [] },
      missingRuntimes: [R_ID],
      missingBricks: ['test.shared/examples/upper'],
    });
    expect(keptByDgb(await contents(target))).toEqual(keptByDgb(await contents(source)));
    // D2 had a snapshot here, and has none in the bundle
    expect(Object.keys((await contents(target)).snapshots)).toEqual(['D1']);
  });

  it("deletes the pictures of the dagboards it writes, and keeps the others'", async () => {
    const target = await conflicting();
    for (const id of ['D1', 'D2', 'D9']) {
      await target.store.save({ ...previewKey(id), object: { '@type': 'google.protobuf.Struct', svg: '<svg/>' } });
    }
    await target.bundles.import(await (await sample()).bundles.export(['D1']), 'replace');
    expect((await target.store.list('google.protobuf.Struct', '^preview/')).map(({ id }) => id)).toEqual(['preview/D2', 'preview/D9']);
  });

  it('keeps the ids that exist, when asked to skip them', async () => {
    const source = await sample();
    const target = await conflicting();
    const before = await contents(target);
    const answer = await target.bundles.import(await source.bundles.export(), 'skip');
    expect(answer).toMatchObject({
      imported: { dagboards: [], functions: ['_private/fit', '_private/unused'], data: [], settings: [APPEARANCE] },
      skipped: { dagboards: ['D1', 'D2'], functions: ['_private/double'], data: ['prices.csv'], settings: [USER_SETTINGS] },
    });
    const after = await contents(target);
    expect(after.dagboards).toEqual(before.dagboards);
    expect(after.snapshots).toEqual(before.snapshots);
    expect(after.data).toEqual(before.data);
    expect(after.userSettings).toEqual(before.userSettings);
    // The workspace had no appearance, so it takes the bundle's
    expect(after.appearance).toEqual((await contents(source)).appearance);
    expect(after.functions['double']).toEqual(before.functions['double']);
    expect(Object.keys(after.functions)).toEqual(['double', 'fit', 'unused']);
  });

  it('imports a format 1 bundle as it did', async () => {
    const source = await sample();
    const target = await conflicting();
    await expect(target.bundles.import(await formatOne(source), 'replace')).resolves.toMatchObject({
      imported: { dagboards: ['D1', 'D2'], functions: ['_private/double', '_private/fit', '_private/unused'] }, missingRuntimes: [R_ID],
    });
    expect(await contents(target)).toEqual(await contents(source));
  });

  it("names the workspace's library after a repo's, and keeps the workspace's for a format 1 bundle, which names none", async () => {
    const named = workspace();
    await saveSettings(named, { userSettings: userWith({ workspaceLibrary: 'mine' }) });
    const libraryAfter = async (bundle: Uint8Array) => {
      await named.bundles.import(bundle, 'replace');
      return readPyproject(decode(filesOf(await named.bundles.export()).get('pyproject.toml'))).name;
    };
    expect(await libraryAfter(await formatOne(await sample()))).toBe('mine');
    expect(await libraryAfter(await (await sample()).bundles.export())).toBe('workspace');
  });

  it("keeps the browser's own device settings, takes the bundle's as starting values for those it has none of, and never its export reminder", async () => {
    const mine = reminder('2026-03-01T00:00:00.000Z');
    const theirs = reminder('2025-01-01T00:00:00.000Z');
    const source = workspace();
    await saveSettings(source, { userSettings: USER });
    // A bundle whose settings hold the device's too, as one an earlier release wrote, with a reminder
    const bundle = edited(await source.bundles.export(), (files) => {
      const user = json(files.get('.dagboard/settings/user.json')) as { userSettings: typeof USER };
      files.set('.dagboard/settings/user.json', text({ ...user, userSettings: { ...USER, siteAppearance: { ...USER.siteAppearance, styles: { ...USER.siteAppearance.styles, exportReminder: theirs } } } }));
    });
    const settingsAfter = async (target: Workspace, conflicts: BundleConflicts) => {
      await target.bundles.import(bundle, conflicts);
      const [{ object }] = await target.store.list(USER_SETTINGS);
      return object as { siteAppearance: { styles: JsonObject } };
    };

    // A workspace without settings takes the bundle's, with no reminder
    const fresh = await settingsAfter(workspace(), 'skip');
    expect(fresh).toMatchObject({ favourites: USER.favourites, siteAppearance: { colorScheme: 'dark', displayKeyboardShortcuts: true, styles: USER.siteAppearance.styles } });
    expect(fresh.siteAppearance.styles).not.toHaveProperty('exportReminder');
    // Replacing the workspace's settings takes the bundle's favourites, and keeps this browser's theme and reminder
    const target = workspace();
    await saveSettings(target, { userSettings: { siteAppearance: { colorScheme: 'light', styles: { exportReminder: mine } } } });
    expect(await settingsAfter(target, 'replace')).toMatchObject({
      favourites: USER.favourites, siteAppearance: { colorScheme: 'light', displayKeyboardShortcuts: true, styles: { ...USER.siteAppearance.styles, exportReminder: mine } },
    });
  });

  it('imports bricks whose runtime the app doesn\'t have, which the answer lists', async () => {
    const target = workspace();
    const answer = await target.bundles.import(await (await sample()).bundles.export(['D2']), 'skip');
    expect(answer).toMatchObject({ imported: { dagboards: ['D2'], functions: ['_private/fit'] }, missingRuntimes: [R_ID], missingBricks: [] });
    expect((await target.registry.get('_private/fit')).metadata?.runtimeEnvId).toMatchObject(R_ID);
  });

  it("takes a brick's metadata from .dagboard/bricks/ when it's of the brick's code, and has its runtime read it otherwise", async () => {
    const FIT_NOW = 'def handle(y, z):\n    return y + z\n';
    const bundle = edited(await (await sample()).bundles.export(), (files) => {
      // double's metadata, as the cache keeps it for its code
      const cached = json(files.get('.dagboard/bricks/double.json')) as { code: string; metadata: JsonObject };
      files.set('.dagboard/bricks/double.json', text({ ...cached, metadata: { ...cached.metadata, doc: 'From the cache.' } }));
      // fit's code, changed since its metadata was read, and unused's metadata, gone
      files.set('workspace/fit.py', encode(FIT_NOW));
      files.delete('.dagboard/bricks/unused.json');
    });
    const target = workspace();
    const read = vi.spyOn(target.registry, 'readMetadata');
    await target.bundles.import(bundle, 'skip');
    expect(read.mock.calls.map(([, code]) => code)).toEqual([FIT_NOW, UNUSED]);
    expect((await target.registry.get('_private/double')).metadata).toMatchObject({ doc: 'From the cache.', runtimeEnvId: PYODIDE_ID });
    // The catalogue's Python reads the others, in place of the runtime the cache named
    expect((await target.registry.get('_private/fit')).metadata).toMatchObject({ doc: FIT_NOW, inputs: [{ name: 'y' }, { name: 'z' }], runtimeEnvId: PYODIDE_ID });
    expect((await target.registry.get('_private/unused')).metadata).toMatchObject({ doc: UNUSED, runtimeEnvId: PYODIDE_ID });
    // What the runtime read is cached again
    const again = filesOf(await target.bundles.export());
    expect(json(again.get('.dagboard/bricks/fit.json'))).toMatchObject({ code: await sha256(encode(FIT_NOW)), metadata: { doc: FIT_NOW } });
  });

  it('imports a folder written by hand, without the app\'s files, its bricks read by their runtime', async () => {
    const dgb = { format: 'dgb/1', title: 'Doubling', dagboard: { dag: { nodes: { 1: { function: { functionId: 'mine/double' } } } }, tabs: [{ name: 'Main' }] } };
    const bytes = zip(new Map([
      ['pyproject.toml', encode('[project]\nname = "my-bricks"\n\n[tool.bricks]\nname = "mine"\n')],
      ['mine/__init__.py', new Uint8Array()],
      ['mine/double.py', encode(DOUBLE)],
      ['mine/helpers.py', encode('def helper(x):\n    return x\n')],
      ['dagboards/Doubling.dgb', text(dgb)],
    ]));
    const target = workspace();
    expect(await target.bundles.import(bytes, 'skip')).toEqual({
      imported: { dagboards: ['Doubling'], functions: ['_private/double'], data: [], settings: [] },
      skipped: { dagboards: [], functions: [], data: [], settings: [] },
      missingRuntimes: [],
      missingBricks: [],
    });
    expect(functionIds((await target.store.get(DAGBOARD, 'Doubling')).object)).toEqual(['_private/double']);
    expect((await target.registry.get('_private/double')).metadata).toMatchObject({ doc: DOUBLE, runtimeEnvId: PYODIDE_ID });
  });

  it("refuses a brick its runtime can't read, naming its file, writing nothing", async () => {
    const source = await sample();
    await saveSettings(source, { userSettings: userWith({ workspaceLibrary: 'mine' }) });
    const bytes = edited(await source.bundles.export(), (files) => files.delete('.dagboard/bricks/fit.json'));
    for (const reason of [new RpcError(Code.INVALID_ARGUMENT, 'handle() has no annotations'), new Error('the runtime stopped')]) {
      const target = await conflicting();
      const before = await contents(target);
      vi.spyOn(target.registry, 'readMetadata').mockRejectedValue(reason);
      expect(await rejection(target.bundles.import(bytes, 'replace'))).toMatchObject({
        code: Code.INVALID_ARGUMENT, message: `mine/fit.py can't be read as a brick: ${reason.message}`,
      });
      expect(await contents(target)).toEqual(before);
    }
  });

  it('refuses a newer format version, a malformed bundle and a brick outside _private/ and _root.lib/, writing nothing', async () => {
    const good = await (await sample()).bundles.export();
    const change = (edit: (files: Map<string, Uint8Array>) => void) => edited(good, edit);
    const one = await formatOne(await sample());
    const manifest = json(filesOf(one).get('manifest.json')) as { functions: { id: string }[] } & JsonObject;
    const withManifest = (fields: object) => edited(one, (files) => files.set('manifest.json', text({ ...manifest, ...fields })));
    const dgb = json(filesOf(good).get('dagboards/D1.dgb')) as JsonObject;
    const cases: [string, Uint8Array, number, BundleConflicts?][] = [
      ['a newer format version', change((files) => files.set('.dagboard/lock.json', text({ format: 5, edition: 'single-user' }))), Code.FAILED_PRECONDITION],
      ['a dagboard in a newer format', change((files) => files.set('dagboards/D1.dgb', text({ ...dgb, format: 'dgb/2' }))), Code.FAILED_PRECONDITION],
      ['bytes that aren\'t a zip', encode('PK not really'), Code.INVALID_ARGUMENT],
      ['a pyproject.toml without the library\'s name', change((files) => files.set('pyproject.toml', encode('[project]\nname = "x"\n'))), Code.INVALID_ARGUMENT],
      ['an app\'s library as the workspace\'s', change((files) => files.set('pyproject.toml', encode(pyprojectText('examples')))), Code.INVALID_ARGUMENT],
      ['a malformed lock', change((files) => files.set('.dagboard/lock.json', text({ format: 2, runtimes: 'pyodide' }))), Code.INVALID_ARGUMENT],
      ['a malformed dagboard', change((files) => files.set('dagboards/D1.dgb', encode('{'))), Code.INVALID_ARGUMENT],
      ['a dagboard at another title\'s name', change((files) => {
        files.set('dagboards/D3.dgb', files.get('dagboards/D1.dgb')!);
        files.delete('dagboards/D1.dgb');
      }), Code.INVALID_ARGUMENT],
      ['malformed results', change((files) => files.set('.dagboard/snapshots/D1.json', text({ title: 'D1', dagResults: { results: 'x' } }))), Code.INVALID_ARGUMENT],
      ['a brick that isn\'t UTF-8', change((files) => files.set('workspace/fit.py', new Uint8Array([0xff]))), Code.INVALID_ARGUMENT],
      ['a malformed setting', change((files) => files.set('.dagboard/settings/user.json', text({ id: SETTINGS_ID, userSettings: { favourites: 'D1' } }))), Code.INVALID_ARGUMENT],
      ['a data file outside data/', change((files) => files.set('data/../prices.csv', encode(''))), Code.INVALID_ARGUMENT],
      // Format 1
      ['a newer format 1 version', withManifest({ formatVersion: 2 }), Code.FAILED_PRECONDITION],
      ['no manifest', edited(one, (files) => files.delete('manifest.json')), Code.INVALID_ARGUMENT],
      ['a malformed manifest', withManifest({ dagboards: 'D1' }), Code.INVALID_ARGUMENT],
      ['a missing file', edited(one, (files) => files.delete('functions/_private%2Ffit.json')), Code.INVALID_ARGUMENT],
      ['a malformed format 1 setting', edited(one, (files) => files.set('settings/user.json', text({ id: SETTINGS_ID, userSettings: { favourites: 'D1' } }))), Code.INVALID_ARGUMENT],
      ['a brick outside _private/ and _root.lib/', withManifest({
        functions: manifest.functions.map((f) => (f.id === '_private/fit' ? { ...f, id: 'test.shared/fit' } : f)),
      }), Code.INVALID_ARGUMENT],
      ['an unknown way to resolve conflicts', good, Code.INVALID_ARGUMENT, 'merge' as BundleConflicts],
    ];
    for (const [what, bytes, code, conflicts = 'replace'] of cases) {
      const target = await conflicting();
      const before = await contents(target);
      expect({ what, code: (await rejection(target.bundles.import(bytes, conflicts))).code }).toEqual({ what, code });
      expect(await contents(target), what).toEqual(before);
    }
  });

  it('takes the brick names that saves take, and refuses others, writing nothing', async () => {
    // Bricks saved with any name before names were checked, which still export when a file can hold them
    const source = workspace();
    const save = async (name: string) => {
      await saveOldBrick(source, name, 'def handle(x):\n    return x\n');
      await source.store.save({ type: DAGBOARD, id: `uses ${name}`, object: dagboardUsing(`_private/${name}`) });
      return source.bundles.export([`uses ${name}`]);
    };
    for (const name of ['math.square', '_helper']) {
      const answer = await workspace().bundles.import(await save(name), 'replace');
      expect(answer.imported, name).toMatchObject({ dagboards: [`uses ${name}`], functions: [`_private/${name}`] });
    }
    // Names with an empty part, which no module's path gives
    for (const name of ['a..b', 'a.']) {
      expect(await rejection(save(name)), name).toMatchObject({ code: Code.INVALID_ARGUMENT, message: expect.stringContaining("can't be kept as a file") });
    }
    for (const name of ['a.1b', 'a.class', 'my brick']) {
      const bundle = await save(name);
      const target = await conflicting();
      const before = await contents(target);
      expect(await rejection(target.bundles.import(bundle, 'replace')), name).toMatchObject({
        code: Code.INVALID_ARGUMENT, message: expect.stringContaining(`${JSON.stringify(name)} isn't a brick name`),
      });
      expect(await contents(target), name).toEqual(before);
    }
  });

  it('is heard by another tab, for each object it writes', async () => {
    const indexedDB = new IDBFactory();
    const tab = workspace({ indexedDB });
    const other = workspace({ indexedDB });
    const bundle = await (await sample()).bundles.export(['D1']);
    const heard: ObjectChange[] = [];
    other.store.onChange((change) => heard.push(change));
    await tab.bundles.import(bundle, 'skip');
    await vi.waitFor(() => expect(heard).toHaveLength(3));
    expect(heard).toEqual([
      { event: 'update', type: DAGBOARD, id: 'D1' },
      { event: 'update', type: SNAPSHOT, id: 'D1' },
      { event: 'update', type: FUNCTION_INFO, id: 'double' },
    ]);
    expect(Object.keys((await contents(other)).dagboards)).toEqual(['D1']);
  });
});

describe('a bundle from outside', () => {
  const NOW = new Date('2026-10-20T08:00:00.000Z');
  const LATER = new Date('2026-10-21T09:30:00.000Z');
  const ZERO = 'def handle(x):\n    return 0\n';
  const hash = (code: string) => sha256(encode(code));

  // A workspace with one dagboard, which uses _private/double with this code, to export
  async function author(id: string, code: string): Promise<Workspace> {
    const ws = workspace();
    await saveBrick(ws, '_private/double', code);
    await ws.store.save({ type: DAGBOARD, id, object: dagboardUsing('_private/double') });
    return ws;
  }

  it('imported untrusted, writes nothing and runs none of its code, and answers what trusting it would do, with what its preview shows', async () => {
    const bytes = await (await sample()).bundles.export(['D1']);
    const target = workspace();
    await target.store.save({ type: DAGBOARD, id: 'D1', object: dagboardUsing('_private/mine') });
    const before = await contents(target);
    const read = vi.spyOn(target.registry, 'readMetadata');
    const answer = await target.bundles.import(bytes, 'skip', { untrusted: true });
    expect(await contents(target)).toEqual(before);
    expect(read).not.toHaveBeenCalled();
    expect(answer).toMatchObject({
      imported: { dagboards: [], functions: ['_private/double'] }, skipped: { dagboards: ['D1'] }, missingBricks: ['test.shared/examples/upper'],
    });
    const { dagboards, files, libraryBricks } = answer.untrusted!;
    expect(dagboards).toEqual([{ id: 'D1', dagboard: expect.any(Object), searchMetadata: searchMetadata('first', 'demo'), snapshot: expect.objectContaining({ computationUuid: 'run-1' }) }]);
    expect(functionIds(dagboards[0]!.dagboard)).toEqual(['_private/double', '_root.lib/examples/math.sqrt', 'test.shared/examples/upper']);
    // The repo's own files, in path order
    expect(files).toEqual([
      { path: 'dagboards/D1.dgb', kind: 'dagboard', id: 'D1', text: decode(filesOf(bytes).get('dagboards/D1.dgb')) },
      { path: 'workspace/double.py', kind: 'brick', id: '_private/double', text: DOUBLE },
    ]);
    expect(libraryBricks).toEqual(['_root.lib/examples/math.sqrt']);
    // A trusting import has no untrusted answer
    expect(await target.bundles.import(bytes, 'skip', { source: 'shared.zip' })).not.toHaveProperty('untrusted');
  });

  it("brings none of the user settings or the appearance of whoever exported it, trusted or not, and a backup restores them", async () => {
    // A whole workspace, as Share via git pushes it, with its author's settings: the repo they push to, the dagboards whose results they commit, and the app's look
    const shared = await author('D1', DOUBLE);
    await saveSettings(shared, { userSettings: userWith({ gitRemote: 'https://github.com/someone/work', committedResults: ['D1', 'Prices'] }), appearance: LOOK });
    const bytes = await shared.bundles.export();
    const none = { dagboards: [], functions: [], data: [], settings: [] };

    // A new workspace keeps the app's defaults
    const fresh = workspace();
    expect((await fresh.bundles.import(bytes, 'skip', { untrusted: true })).imported).toEqual({ ...none, dagboards: ['D1'], functions: ['_private/double'] });
    expect(await fresh.bundles.import(bytes, 'skip', { source: 'shared.zip' })).toMatchObject({ imported: { ...none, dagboards: ['D1'], functions: ['_private/double'] }, skipped: none });
    expect((await contents(fresh)).userSettings).toEqual({});
    expect((await contents(fresh)).appearance).toEqual({});

    // A user's own stay, even when they replace what the bundle has too
    const own = workspace();
    await saveSettings(own, { userSettings: { language: 'de' }, appearance: { primaryColor: 'grape' } });
    const before = await contents(own);
    const origin = { kind: 'git', repo: { host: 'github.com', path: 'someone/work' }, ref: 'main', commit: 'a'.repeat(40) } as const;
    expect(await own.bundles.import(bytes, 'replace', { source: origin })).toMatchObject({ imported: { settings: [] }, skipped: { settings: [] } });
    expect((await contents(own)).userSettings).toEqual(before.userSettings);
    expect((await contents(own)).appearance).toEqual(before.appearance);

    // A backup, imported as it is, restores them
    const restored = workspace();
    expect((await restored.bundles.import(bytes, 'skip')).imported.settings).toEqual([APPEARANCE, USER_SETTINGS]);
    expect(Object.keys((await contents(restored)).userSettings)).toEqual([SETTINGS_ID]);
  });

  it("imported untrusted, names a default source's library's bricks in its preview as the app does, and writes nothing", async () => {
    const bytes = await (await sample()).bundles.export(['D1']);
    const target = workspace({ shortLibraries: ['examples'] });
    const before = await contents(target);
    const { untrusted } = await target.bundles.import(bytes, 'skip', { untrusted: true });
    expect(await contents(target)).toEqual(before);
    expect(functionIds(untrusted!.dagboards[0]!.dagboard)).toEqual(['_private/double', 'examples/math.sqrt', 'test.shared/examples/upper']);
    expect(untrusted!.libraryBricks).toEqual(['examples/math.sqrt']);
    // The files are the bundle's, as the repo layout writes them
    expect(untrusted!.files.find(({ kind }) => kind === 'dagboard')!.text).toBe(decode(filesOf(bytes).get('dagboards/D1.dgb')));
  });

  it("imported untrusted from format 1, shows each dagboard's file as the repo layout writes it, and runs no brick that lacks its metadata", async () => {
    const one = await formatOne(await sample());
    const target = workspace();
    const read = vi.spyOn(target.registry, 'readMetadata');
    const { untrusted } = await target.bundles.import(one, 'replace', { untrusted: true });
    expect(untrusted!.files.map(({ path }) => path)).toEqual([
      'dagboards/D1.dgb', 'dagboards/D2.dgb', 'workspace/double.py', 'workspace/fit.py', 'workspace/unused.py',
    ]);
    expect(dgbFunctionIds(encode(untrusted!.files[0]!.text))).toEqual(['double', 'examples/math.sqrt', 'test.shared/examples/upper']);
    expect(untrusted!.dagboards.map(({ id, snapshot }) => [id, snapshot !== null])).toEqual([['D1', true], ['D2', false]]);
    // A repo written by hand, whose brick has no metadata, which its runtime would read from its code
    const hand = zip(new Map([
      ['pyproject.toml', encode(pyprojectText('mine'))],
      ['mine/double.py', encode(DOUBLE)],
      ['dagboards/Doubling.dgb', text({ format: 'dgb/1', title: 'Doubling', dagboard: { dag: { nodes: { 1: { function: { functionId: 'mine/double' } } } } } })],
    ]));
    expect((await target.bundles.import(hand, 'replace', { untrusted: true })).untrusted!.files.map(({ path }) => path))
      .toEqual(['dagboards/Doubling.dgb', 'mine/double.py']);
    expect(read).not.toHaveBeenCalled();
    expect((await contents(target)).dagboards).toEqual({});
  });

  it('imported trusted, records where each dagboard written came from, with the code of the bricks it uses once imported', async () => {
    const bytes = await (await sample()).bundles.export(['D1']);
    const target = workspace({ now: () => NOW });
    await target.bundles.import(bytes, 'replace', { source: 'shared.zip' });
    expect(await target.bundles.source('D1')).toEqual({
      dagboard: 'D1', file: 'shared.zip', trusted: NOW.toISOString(), bricks: { '_private/double': await hash(DOUBLE) }, changed: [],
    });
    expect(await target.bundles.source('D2')).toBeNull();
    // Skipping a brick the workspace has, the dagboard uses the workspace's
    const skipping = workspace({ now: () => NOW });
    await saveBrick(skipping, '_private/double', ZERO);
    await skipping.bundles.import(bytes, 'skip', { source: 'shared.zip' });
    expect(await skipping.bundles.source('D1')).toMatchObject({ bricks: { '_private/double': await hash(ZERO) } });
    for (const source of ['', 1]) {
      expect((await rejection(target.bundles.import(bytes, 'replace', { source: source as string }))).code).toBe(Code.INVALID_ARGUMENT);
    }
  });

  it("opens a dagboard untrusted again once another import changes a brick it uses, and never for the user's own edits", async () => {
    let now = NOW;
    const target = workspace({ now: () => now });
    await target.bundles.import(await (await author('Mine', DOUBLE)).bundles.export(['Mine']), 'replace', { source: 'mine.zip' });
    // The user's own edit
    await saveBrick(target, '_private/double', FIT);
    expect(await target.bundles.source('Mine')).toMatchObject({ file: 'mine.zip', changed: [] });
    // Another bundle's code for the same brick
    await target.bundles.import(await (await author('Theirs', ZERO)).bundles.export(['Theirs']), 'replace', { source: 'theirs.zip' });
    expect(await target.bundles.source('Mine')).toMatchObject({ bricks: { '_private/double': await hash(DOUBLE) }, changed: ['_private/double'] });
    expect(await target.bundles.source('Theirs')).toMatchObject({ changed: [] });
    // Trusted again, as it is
    now = LATER;
    const trusted = { dagboard: 'Mine', file: 'mine.zip', trusted: LATER.toISOString(), bricks: { '_private/double': await hash(ZERO) }, changed: [] };
    expect(await target.bundles.trust('Mine')).toEqual(trusted);
    expect(await target.bundles.source('Mine')).toEqual(trusted);
    // A sample, which the app trusts, records nothing, and the dagboards it writes come from no file
    await target.bundles.import(await (await author('Mine', DOUBLE)).bundles.export(['Mine']), 'replace');
    expect(await target.bundles.source('Mine')).toBeNull();
    expect(await target.bundles.source('Theirs')).toMatchObject({ changed: [] });
  });

  it('never opens a dagboard untrusted for a brick the user swapped in, even one another import brought', async () => {
    const target = workspace({ now: () => NOW });
    await target.bundles.import(await (await author('Mine', DOUBLE)).bundles.export(['Mine']), 'replace', { source: 'mine.zip' });
    const theirs = workspace();
    await saveBrick(theirs, '_private/zero', ZERO);
    await theirs.store.save({ type: DAGBOARD, id: 'Theirs', object: dagboardUsing('_private/zero') });
    await target.bundles.import(await theirs.bundles.export(['Theirs']), 'replace', { source: 'theirs.zip' });
    // Replace brick… puts theirs in double's place, and the user saves
    await target.store.save({ type: DAGBOARD, id: 'Mine', object: dagboardUsing('_private/zero') });
    expect(await target.bundles.source('Mine')).toMatchObject({ file: 'mine.zip', changed: [] });
  });

  it("travels with a backup of the whole workspace, which imports as it is, and with no other export, nor a repo to share", async () => {
    const target = workspace({ now: () => NOW });
    await target.bundles.import(await (await author('Mine', DOUBLE)).bundles.export(['Mine']), 'replace', { source: 'mine.zip' });
    const backup = await target.bundles.export();
    expect(json(filesOf(backup).get('.dagboard/sources.json'))).toEqual({
      dagboards: { Mine: { bricks: { double: await hash(DOUBLE) }, file: 'mine.zip', trusted: NOW.toISOString() } },
    });
    expect(pathsOf(await target.bundles.export(['Mine']), '.dagboard/sources.json')).toEqual([]);
    expect(pathsOf(await target.bundles.exportRepo(), 'workspace/.dagboard/sources.json')).toEqual([]);
    const restored = workspace();
    await restored.bundles.import(backup, 'skip');
    expect(await restored.bundles.source('Mine')).toEqual(await target.bundles.source('Mine'));
    expect(Buffer.compare(await restored.bundles.export(), backup)).toBe(0);
    // Another repo's sources are its author's, which aren't the workspace's
    const shared = edited(await (await author('Mine', DOUBLE)).bundles.export(['Mine']), (files) => files.set('.dagboard/sources.json', filesOf(backup).get('.dagboard/sources.json')!));
    const other = workspace();
    await other.bundles.import(shared, 'skip');
    expect(await other.bundles.source('Mine')).toBeNull();
  });

  it("is trusted again only for a dagboard that came from outside, and forgotten once the dagboard's deleted", async () => {
    const target = workspace({ now: () => NOW });
    await target.store.save({ type: DAGBOARD, id: 'Own', object: dagboardUsing() });
    expect(await rejection(target.bundles.trust('Own'))).toMatchObject({ code: Code.NOT_FOUND });
    expect(await target.bundles.source('Own')).toBeNull();
    await target.bundles.import(await (await author('Mine', DOUBLE)).bundles.export(['Mine']), 'replace', { source: 'mine.zip' });
    await target.bundles.import(await (await author('Theirs', ZERO)).bundles.export(['Theirs']), 'skip', { source: 'theirs.zip' });
    await target.objects.deleteObject({ bucket: { org: '_root', name: '_private', objectType: DAGBOARD }, ref: { objectId: 'Mine' } });
    expect(await target.bundles.source('Mine')).toBeNull();
    expect(await target.bundles.source('Theirs')).not.toBeNull();
    await target.objects.deleteObject({ bucket: { org: '_root', name: '_private', objectType: DAGBOARD }, ref: { objectId: 'Theirs' } });
    // With none left, the workspace keeps none
    expect((await contents(target)).sources).toEqual({});
  });
});
