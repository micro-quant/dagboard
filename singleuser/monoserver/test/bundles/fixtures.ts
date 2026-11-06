// Workspaces for the bundle tests: a store over an in-memory IndexedDB, or the driver given, with
// its registry, a catalogue with Pyodide's Python and a sample library, and the dagboards to
// round-trip, read by path: the nine mq-init's fixtures 45 to 53 save, and the lossless fixtures
// in @microquant/model.

import 'fake-indexeddb/auto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { IDBFactory } from 'fake-indexeddb';
import { create, fromJson, type JsonObject } from '@bufbuild/protobuf';
import { DEFAULT_FIXTURES, loadFixture, PUT_OBJECT, requestFiles } from '@microquant/conformance';
import { FunctionCodeSchema, FunctionInfoSchema, FunctionMetadataSchema, type ExtractTmpFnMetadataRequest } from '@microquant/contracts/shared/faasd';
import { RuntimeDescriptorSchema, type RuntimeEnvironmentId, type RuntimeEnvironmentIdJson } from '@microquant/contracts/shared/runtime';
import { afterEach } from 'vitest';
import { WorkspaceBundles } from '../../src/bundles/index.ts';
import type { GitHostsOptions } from '../../src/bundles/git-hosts.ts';
import { FunctionRegistry, type LibraryBrick, type MetadataExtractor } from '../../src/registry/index.ts';
import { RuntimeCatalogue } from '../../src/runtimes.ts';
import { ObjectStore, ObjectStoreService, type StorageDriver } from '../../src/store/index.ts';

export const DAGBOARD = 'mq.dagboard.Dagboard';
export const FUNCTION_INFO = 'mq.faasd.FunctionInfo';
export const SNAPSHOT = 'mq.dag.DagResults';
export const USER_SETTINGS = 'mq.settings.UserSettings';
export const APPEARANCE = 'mq.settings.Appearance';
/** The id ui-core keeps both settings under. */
export const SETTINGS_ID = 'studio.settings';

export const PYODIDE_ID = { org: '_root', bucket: 'lib', name: 'pyodide' };
/** A runtime the catalogue doesn't have. */
export const R_ID = { org: '_root', bucket: 'lib', name: 'r' };

export const PYODIDE = create(RuntimeDescriptorSchema, {
  id: PYODIDE_ID, language: 'python', languageVersion: '3.14.2',
  dependencies: [{ name: 'examples', version: '0.1.0' }, { name: 'pandas', version: '2.2.3' }],
});

const float = [{ name: '', dataType: { scalar: 'FLOAT' } }];

export const LIBRARY: LibraryBrick[] = [{
  library: 'examples', package: 'examples', path: 'math.sqrt',
  info: fromJson(FunctionInfoSchema, {
    metadata: { inputs: [{ name: 'x', spec: { dataType: { scalar: 'FLOAT' } } }], outputs: float, runtimeEnvId: PYODIDE_ID }, code: 'sqrt',
  }),
}];

// Reads `def handle(<names>)`, as a runtime host would
const HOST: MetadataExtractor = {
  extractMetadata: async (_runtime: RuntimeEnvironmentId, { code }: ExtractTmpFnMetadataRequest) => {
    const args = /^def handle\(([^)]*)\)/.exec(code)?.[1] ?? '';
    return fromJson(FunctionMetadataSchema, {
      inputs: args.split(',').filter(Boolean).map((name) => ({ name: name.trim(), spec: { dataType: { scalar: 'FLOAT' } } })), outputs: float, doc: code,
    });
  },
};

export interface Workspace {
  store: ObjectStore;
  objects: ObjectStoreService;
  registry: FunctionRegistry;
  bundles: WorkspaceBundles;
}

const stores: ObjectStore[] = [];
afterEach(() => stores.splice(0).forEach((store) => store.close()));

export interface WorkspaceOptions {
  indexedDB?: IDBFactory;
  /** Where the store keeps the workspace. Default: IndexedDB's driver, on `indexedDB`. */
  driver?: StorageDriver;
  /** The library's bricks. Default: LIBRARY. */
  library?: LibraryBrick[];
  /** The store's clock, and the bundles' for when the user trusted a dagboard. Default: the clock's time. */
  now?: () => Date;
  /** How the bundles push to the git hosts. Default: the global fetch. */
  git?: GitHostsOptions;
  /** The libraries whose bricks the app names `<library>/<module.path>`, as a default source's. Default: none. */
  shortLibraries?: string[];
}

/** An empty workspace, or another tab's on the same database. */
export function workspace({ indexedDB = new IDBFactory(), driver, library = LIBRARY, now, git, shortLibraries }: WorkspaceOptions = {}): Workspace {
  const store = new ObjectStore({ driver, indexedDB, name: 'bundles', persist: async () => true, now });
  stores.push(store);
  const registry = new FunctionRegistry({ store, extractor: HOST, library, shortLibraries });
  return {
    store, objects: new ObjectStoreService(store), registry,
    bundles: new WorkspaceBundles({ store, registry, runtimes: new RuntimeCatalogue([PYODIDE]), now, git }),
  };
}

/** A dagboard whose function nodes run these bricks, one node each. */
export const dagboardUsing = (...functionIds: string[]): JsonObject => ({
  '@type': DAGBOARD,
  dag: { nodes: Object.fromEntries(functionIds.map((functionId, i) => [String(i + 1), { function: { functionId, outputs: [{ name: '', spec: { dataType: { scalar: 'FLOAT' } } }] } }])) },
  tabs: [{ name: 'Main' }],
});

export const searchMetadata = (description: string, ...tags: string[]) => ({
  singleValue: { description, icon: 'tabler:layout-dashboard' }, multiValue: { tags: { items: tags } },
});

/** A snapshot: the results of node 1. */
export const snapshot = (value: number): JsonObject => ({
  '@type': SNAPSHOT,
  results: [{ id: 1, results: { items: [{ name: '', value: { scalar: { float: value } } }] } }],
  computationUuid: `run-${value}`,
});

/** Saves the user's settings and the appearance, as ui-core does through backend-worker. Either may be left out. */
export async function saveSettings(ws: Workspace, { userSettings, appearance }: { userSettings?: JsonObject; appearance?: JsonObject }) {
  if (userSettings !== undefined) {
    await ws.store.save({ type: USER_SETTINGS, id: SETTINGS_ID, object: { '@type': USER_SETTINGS, ...userSettings } });
  }
  if (appearance !== undefined) {
    await ws.store.save({ type: APPEARANCE, id: SETTINGS_ID, object: { '@type': APPEARANCE, ...appearance } });
  }
}

/** Saves a temporary brick through the registry, as SaveTmpFunction does. */
export const saveBrick = (ws: Workspace, functionId: string, code: string, runtimeEnvId: RuntimeEnvironmentIdJson = PYODIDE_ID) =>
  ws.registry.saveTemporary(fromJson(FunctionCodeSchema, { functionId, code, runtimeEnvId }));

/** Saves a temporary brick, `_private/<name>`, straight to the store, as one saved before the registry checked names. */
export const saveOldBrick = (ws: Workspace, name: string, code: string) =>
  ws.store.save({ type: FUNCTION_INFO, id: name, object: { '@type': FUNCTION_INFO, code, metadata: { runtimeEnvId: PYODIDE_ID } } });

/** mq-init's saves of dagboards, in order: PutObject request bodies as studio sends them. 45 to 53 save the nine examples. */
export function mqInitDagboards(): { n: string; request: JsonObject }[] {
  return requestFiles(DEFAULT_FIXTURES).map((file) => loadFixture(DEFAULT_FIXTURES, file))
    .filter(({ method, request }) => {
      const bucket = (request as { bucket?: { object_type?: string; objectType?: string } }).bucket;
      return method === PUT_OBJECT && (bucket?.object_type ?? bucket?.objectType) === DAGBOARD;
    })
    .map(({ n, request }) => ({ n, request: request as JsonObject }));
}

const LOSSLESS = fileURLToPath(new URL('../../../../common/client/model/src/dashboards/utils/converters/dashboard-converter/mocks/lossless/', import.meta.url));

/** The lossless fixtures: dagboards with modals, passthrough nodes, custom CSS, layouts and descriptions, by file name. */
export function losslessDagboards(): { name: string; dagboard: JsonObject }[] {
  return readdirSync(LOSSLESS).filter((name) => name.endsWith('.json')).sort()
    .map((name) => ({ name: name.slice(0, -'.json'.length), dagboard: JSON.parse(readFileSync(`${LOSSLESS}${name}`, 'utf8')) as JsonObject }));
}
