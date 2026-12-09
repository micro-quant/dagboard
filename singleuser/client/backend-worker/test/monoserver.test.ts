// backend-worker on the monoserver's own port router, over a MessageChannel, with its object store
// in a fake IndexedDB: the storage's location is the driver's, what the single-user app stores,
// the monoserver keeps, a dagboard's snapshot lasts until the dagboard is saved, a bundle opened in
// a sandbox stays out of the workspace, the assistant answers and converts code with the key kept
// in the window, on the scripted engine, the widget packages installed from a fake npm registry,
// from an allowed publisher with a fake Sigstore's provenance, are kept, a
// sandbox listing its bundle's own, and an AI operation runs with no key, as an AI client calls it.
// 

// The store reads IDBKeyRange from the globals
import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { Code, statusOfRejection } from '@microquant/api-core';
import { SPECIALIST_TOOL } from '@microquant/contracts/ai';
import { serve } from '@microquant/contracts/rpc';
import type { Fetch } from '@microquant/contracts/npm-registry';
import { fakeSigstore, type FakeSigstore } from '@microquant/contracts/provenance-testing';
import { NPM_REGISTRY, writePackageFile } from '@microquant/contracts/widget-packages';
import type { WidgetPackage } from '@microquant/contracts/widgets';
import { calls, says, ScriptedEngine, type EngineFactory } from '@microquant/monoserver/assistant';
import { createRouter } from '@microquant/monoserver/router';
import { ObjectStore } from '@microquant/monoserver/store';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createWorkerBackend, type WorkerBackend } from '../src/index.ts';
import { Device } from './storage.ts';

const KEY = 'sk-ant-api03-backend-worker-test-key-0123456789';

let store: ObjectStore;
let engine: ScriptedEngine;
// The key of each engine the monoserver made
let keys: (string | undefined)[];
let backend: WorkerBackend;
let restart: () => void;
let close: () => void;

// The Sigstore the packages' provenance comes from, faked, whose trusted root the monoserver has
let sigstore: FakeSigstore;
beforeAll(async () => {
  sigstore = await fakeSigstore();
});

// The packages npm's registry has, faked, by name, each at 0.1.0, maintained by acme-bot, with the
// fake Sigstore's attestation
const npmPackages = new Map<string, Uint8Array>();
const npmFetch: Fetch = async (url) => {
  for (const [name, file] of npmPackages) {
    const tarball = `${NPM_REGISTRY}/${name}/-/${name}-0.1.0.tgz`;
    const attestations = `${NPM_REGISTRY}/-/npm/v1/attestations/${name}@0.1.0`;
    const sha512 = createHash('sha512').update(file).digest('base64');
    if (url === `${NPM_REGISTRY}/${name}/latest`) {
      const dist = { tarball, integrity: `sha512-${sha512}`, attestations: { url: attestations, provenance: { predicateType: 'https://slsa.dev/provenance/v1' } } };
      return new Response(JSON.stringify({ name, version: '0.1.0', maintainers: [{ name: 'acme-bot' }], dist }));
    }
    if (url === attestations) {
      return new Response(JSON.stringify(await sigstore.attest({ name, version: '0.1.0', sha512 })));
    }
    if (url === tarball) {
      return new Response(file as Uint8Array<ArrayBuffer>);
    }
  }
  return new Response('{"error":"Not found"}', { status: 404 });
};

beforeEach(() => {
  npmPackages.clear();
  store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
  engine = new ScriptedEngine();
  keys = [];
  const engines: EngineFactory = (credentials) => {
    keys.push('key' in credentials ? credentials.key : undefined);
    return engine.factory()(credentials);
  };
  const { port1, port2 } = new MessageChannel();
  // A new router on the same port, as when the monoserver's worker starts again: its threads are gone
  const start = () => serve(port2, createRouter({ store, engines, packageFetch: npmFetch, packageTrustedRoot: sigstore.trustedRoot }));
  let stop = start();
  restart = () => {
    stop();
    stop = start();
  };
  backend = createWorkerBackend(port1, { keyStorage: new Device().tab(), packageSources: true });
  close = () => {
    backend.close();
    stop();
    port2.close();
    store.close();
  };
});

afterEach(() => close());

describe('backend-worker on the monoserver', () => {
  it("says the workspace is kept where the object store's driver keeps it, in this browser", async () => {
    await expect(backend.storage.status()).resolves.toMatchObject({ location: 'browser' });
  });

  it("opens a bundle in a sandbox whose ports read it alone, and which the workspace never sees", async () => {
    const ref = { org: '_root', bucket: '_private', id: 'Theirs' };
    await backend.dagboardRepository.put(ref, { tabs: [{ name: 'Main' }] }, { singleValue: {}, multiValue: {} });
    const bundle = await backend.bundles.export(['Theirs']);
    await backend.dagboardRepository.delete(ref);
    await backend.dagboardRepository.put({ ...ref, id: 'Mine' }, { tabs: [{ name: 'Main' }] }, { singleValue: {}, multiValue: {} });

    const sandbox = await backend.bundles.openSandbox(bundle);

    expect((await sandbox.dagboardRepository.listSummaries('_root')).map(({ name }) => name)).toEqual(['Theirs']);
    expect((await sandbox.dagboardRepository.get(ref)).dagboard).toMatchObject({ tabs: [{ name: 'Main' }] });
    expect((await backend.dagboardRepository.listSummaries('_root')).map(({ name }) => name)).toEqual(['Mine']);
    expect((await store.list('mq.dagboard.Dagboard')).map(({ id }) => id)).toEqual(['Mine']);

    await sandbox.close();
    const reason = await sandbox.dagboardRepository.get(ref).then(
      () => expect.unreachable('the sandbox should be closed'),
      (e: unknown) => e,
    );
    expect((await statusOfRejection(reason))?.code).toBe(Code.NOT_FOUND);
  });

  it('has no user settings in a new workspace, until they are saved', async () => {
    const repository = backend.settingsRepository;
    await expect(repository.getUserSettings('_root', '_private')).resolves.toBeNull();

    await repository.saveUserSettings('_root', '_private', { favourites: ['_private/Doubling'] });
    await expect(repository.getUserSettings('_root', '_private')).resolves.toMatchObject({ favourites: ['_private/Doubling'] });
  });

  const APPEARANCE = 'mq.settings.Appearance';
  const appearance = { primaryColor: 'teal', styles: { name: 'Dagboard', graphColors: ['#111111', '#222222'] } };

  it('saves the appearance as an mq.settings.Appearance, loads it and deletes it', async () => {
    const repository = backend.settingsRepository;

    await repository.saveAppearance('_root', appearance);
    expect((await store.list(APPEARANCE)).map(({ id }) => id)).toEqual(['studio.settings']);
    await expect(repository.getAppearance('_root')).resolves.toMatchObject({ '@type': APPEARANCE, ...appearance });

    await repository.deleteAppearance('_root');
    expect(await store.list(APPEARANCE)).toEqual([]);
    const reason = await repository.getAppearance('_root').then(
      () => expect.unreachable('there should be no appearance'),
      (e: unknown) => e,
    );
    expect((await statusOfRejection(reason))?.code).toBe(Code.NOT_FOUND);
  });
});

describe('a dagboard and its snapshot on the monoserver', () => {
  const REF = { org: '_root', bucket: '_private', id: 'Doubling' };
  const SNAPSHOT = { results: [{ id: 1, results: { items: [{ value: { scalar: { float: 2 } } }] } }] };

  it('reads the snapshot, and has none once the dagboard is saved', async () => {
    await backend.dagboardRepository.put(REF, { tabs: [{ name: 'Main' }] }, {});
    await expect(backend.snapshots.get(REF)).resolves.toBeNull();
    await store.save({ type: 'mq.dag.DagResults', id: 'Doubling', object: { '@type': 'mq.dag.DagResults', ...SNAPSHOT } });
    await expect(backend.snapshots.get(REF)).resolves.toMatchObject(SNAPSHOT);

    await backend.dagboardRepository.put(REF, { tabs: [{ name: 'Edited' }] }, {});
    await expect(backend.snapshots.get(REF)).resolves.toBeNull();
  });
});

describe('the assistant on the monoserver', () => {
  it("answers with the window's key, and asks again with the history after the monoserver restarts", async () => {
    engine.add(says('Here is a brick that doubles.'), says('And one that triples.'));
    await backend.assistantKey.set({ key: KEY, model: 'claude-test' });
    const { thread } = await backend.assistant.createThread('');
    const first = await backend.assistant.ask(thread!.id!, 'Write a brick that doubles', '_root', []);
    expect(first).toMatchObject({ response: { role: 'assistant', content: 'Here is a brick that doubles.', operations: [] }, thread: { id: thread!.id } });

    restart();
    const history = [{ role: 'user', content: 'Write a brick that doubles' }, first.response!];
    const second = await backend.assistant.ask(thread!.id!, 'And one that triples?', '_root', history);
    expect(second.response).toMatchObject({ content: 'And one that triples.' });
    expect(second.thread?.id).not.toBe(thread!.id);
    expect(engine.requests[1].messages.map(({ role, parts }) => [role, parts])).toEqual([
      ['user', [{ type: 'text', text: 'Write a brick that doubles' }]],
      ['assistant', [{ type: 'text', text: 'Here is a brick that doubles.' }]],
      ['user', [{ type: 'text', text: 'And one that triples?' }]],
    ]);
    await expect(backend.assistant.history(second.thread!.id!)).resolves.toMatchObject({
      messages: [{ role: 'user' }, { role: 'assistant' }, { role: 'user', content: 'And one that triples?' }, { role: 'assistant', content: 'And one that triples.' }],
    });
  });

  it("asks for the key when there's none, or after it's cleared", async () => {
    const { thread } = await backend.assistant.createThread('');
    const missing = async (call: Promise<unknown>) => {
      const reason = await call.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e);
      return statusOfRejection(reason);
    };
    await expect(missing(backend.assistant.ask(thread!.id!, 'Hello', '_root', []))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION });
    await backend.assistantKey.set({ key: KEY });
    await backend.assistantKey.clear();
    await expect(missing(backend.assistant.suggestCode('double', { org: '_root', bucket: 'lib', name: 'pyodide' })))
      .resolves.toMatchObject({ code: Code.FAILED_PRECONDITION, details: [{ reason: 'AI_KEY_MISSING' }] });
    expect(engine.requests).toEqual([]);
  });
});

describe('the conversion of code on the monoserver', () => {
  const DAGBOARD = 'mq.dagboard.Dagboard/_root/_private/Report';
  const REPORT = { resource_id: DAGBOARD, summary: 'The report, with no brick.', map: [], checks: [], missing_packages: [] };
  const code = { name: 'report.py', data: new TextEncoder().encode('print("a report")\n') };

  it("converts with the window's key, and the dagboard reaches the workspace only when its bundle is imported", async () => {
    engine.add(
      calls([SPECIALIST_TOOL, { specialist: 'python', file: 'report.py', brief: '' }]),
      says('## Bricks\n- None: the module only prints.'),
      calls(['save_dagboard', { resource_id: DAGBOARD, dagboard_json: JSON.stringify({ dag: { nodes: {} }, tabs: [{ name: 'Report' }] }) }]),
      calls(['import_bundle', REPORT]),
    );
    await backend.assistantKey.set({ key: KEY, model: 'claude-test' });
    const operations: string[] = [];
    const result = await backend.codeImport.convert({ code, data: [], prompt: '' }, ({ agent, operation }) => operations.push(`${agent} ${operation}`));
    expect(operations).toEqual([`coordinator ${SPECIALIST_TOOL}`, 'coordinator save_dagboard', 'coordinator import_bundle']);
    expect(result.report).toMatchObject({ dagboard: 'Report', summary: 'The report, with no brick.' });
    expect(keys).toEqual([KEY]);
    expect(JSON.stringify(engine.requests)).not.toContain(KEY);

    expect(await backend.dagboardRepository.listSummaries('_root')).toEqual([]);
    await expect(backend.bundles.preview(result.bundle!)).resolves.toMatchObject({ dagboards: [{ id: 'Report', exists: false }] });
    await expect(backend.bundles.import(result.bundle!, 'skip')).resolves.toMatchObject({ imported: { dagboards: ['Report'] } });
    expect((await backend.dagboardRepository.listSummaries('_root')).map(({ name }) => name)).toEqual(['Report']);
  });

  it("estimates a conversion's cost with the window's key, asking the model nothing, and gives none without a key", async () => {
    await expect(backend.codeImport.estimate!({ code, data: [], prompt: '' })).resolves.toEqual({});
    await backend.assistantKey.set({ key: KEY, model: 'claude-sonnet-5-5' });
    const { low, high } = await backend.codeImport.estimate!({ code, data: [], prompt: '' });
    expect(low).toBeGreaterThan(0);
    expect(high).toBeGreaterThan(low!);
    expect(engine.requests).toEqual([]);
  });

  it('asks for the key, and asks the model nothing, without one', async () => {
    const reason = await backend.codeImport.convert({ code, data: [], prompt: '' }, () => {}).then(
      () => expect.unreachable('the conversion should have failed'),
      (e: unknown) => e,
    );
    await expect(statusOfRejection(reason)).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION, details: [{ reason: 'AI_KEY_MISSING' }] });
    expect(engine.requests).toEqual([]);
  });
});

describe('an AI operation on the monoserver, as an AI client calls it', () => {
  it('runs with no key and asks no vendor, and a failed operation answers its reason', async () => {
    // The client names the dagboard as people see it, and what it made keeps its stored id
    const id = 'mq.dagboard.Dagboard/_root/_private/Empty';
    const dagboard = JSON.stringify({ dag: { nodes: {} }, tabs: [{ name: 'Main' }] });
    await expect(backend.operations.run('save_dagboard', { resource_id: 'Empty', dagboard_json: dagboard })).resolves.toEqual({
      output: JSON.stringify({ status: 'saved', resource_id: 'Empty' }), isError: false, made: { type: 'save_dagboard', id },
    });
    await expect(backend.operations.run('list_dagboards', {})).resolves.toEqual({ output: JSON.stringify({ dagboards: ['Empty'] }), isError: false });
    await expect(backend.operations.run('get_dagboard', { resource_id: `${id}2` })).resolves.toEqual({
      output: 'get_dagboard failed: dagboard not found', isError: true,
    });
    expect((await backend.dagboardRepository.listSummaries('_root')).map(({ name }) => name)).toEqual(['Empty']);
    expect(keys).toEqual([]);
    expect(engine.requests).toEqual([]);
  });

  it("sends an import's files with the operations that read them", async () => {
    const files = [{ name: 'a.py', data: new TextEncoder().encode('x = 1\n') }];
    // This monoserver has no analyser, so it says so once it has the files
    await expect(backend.operations.run('analyze_code', { file: 'a.py' }, { files })).resolves.toEqual({
      output: "analyze_code failed: the analyser isn't available here, so the files can't be read", isError: true,
    });
    await expect(backend.operations.run('analyze_code', { file: 'a.py' })).resolves.toEqual({
      output: 'analyze_code failed: there are no files to import: call start_import first, which hands the app the files', isError: true,
    });
  });

  it("puts start_import's data files in the workspace's", async () => {
    const encoded = (text: string) => new TextEncoder().encode(text);
    const files = [{ name: 'sales.py', data: encoded('import pandas as pd\n') }, { name: 'prices.csv', data: encoded('n\n1\n') }];
    const started = await backend.operations.run('start_import', { files: null }, { files });
    expect(started.isError).toBe(false);
    expect(JSON.parse(started.output)).toMatchObject({ files: [{ name: 'sales.py', path: null }, { name: 'prices.csv', bytes: 4, path: 'sales/prices.csv' }], specialist: 'python' });
    await expect(backend.operations.run('compute_dag', { dagboard_json: '{"dag":{"nodes":{}}}' }, { withhold: true })).resolves.toMatchObject({ isError: false });
  });

  it("rejects as backend-http does for an operation that doesn't exist", async () => {
    const reason = await backend.operations.run('delete_everything', {}).then(
      () => expect.unreachable('the call should have failed'),
      (e: unknown) => e,
    );
    await expect(statusOfRejection(reason)).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
  });
});

describe('a source from outside on the monoserver', () => {
  it("previews a repo's bundle untrusted, imports it with its origin once trusted, and lists and updates it", async () => {
    await backend.dagboardRepository.put({ org: '_root', bucket: '_private', id: 'Doubling' }, { tabs: [{ name: 'Main' }] }, {});
    // The repo as ReadSource would read it, which needs a git host
    const read = {
      origin: { kind: 'git', repo: { host: 'github.com', path: 'ada/dagboards' }, ref: 'main', commit: 'a'.repeat(40) },
      bundle: await backend.bundles.exportRepo(),
    } as const;
    await backend.dagboardRepository.delete({ org: '_root', bucket: '_private', id: 'Doubling' });

    await expect(backend.bundles.import(read.bundle, 'skip', { untrusted: true })).resolves.toMatchObject({
      untrusted: { dagboards: [{ id: 'Doubling' }] },
    });
    await backend.bundles.import(read.bundle, 'skip', { source: read.origin });
    await expect(backend.bundles.source('Doubling')).resolves.toMatchObject({ file: 'github.com/ada/dagboards', origin: read.origin });

    // Listed, and updated from the same commit, which changes nothing
    await expect(backend.bundles.listSources()).resolves.toEqual([expect.objectContaining({ dagboard: 'Doubling', origin: read.origin })]);
    await expect(backend.bundles.update({ dagboards: ['Doubling'], origin: read.origin, bundle: read.bundle, untrusted: true })).resolves.toEqual({
      origin: read.origin, files: [], modules: [],
    });
  });
});

describe('installed widgets on the monoserver', () => {
  const GAUGE: WidgetPackage = {
    manifest: {
      manifestVersion: 1, name: 'gauge', version: '0.1.0', license: 'MIT', repository: 'https://github.com/acme/gauge', script: 'gauge.js',
      widget: { kind: 'visualization', subType: 'Outside Gauge', icon: 'tabler:gauge', inputs: [{ name: '', type: 'float', container: 'scalar' }], outputs: [], settings: [], layout: { col: 0, row: 0, w: 4, h: 4 } },
    },
    script: 'draw()',
  };

  /** Installs GAUGE from the fake npm registry, once it's a source and its maintainer is allowed. */
  async function installGauge() {
    npmPackages.set('gauge', await writePackageFile(GAUGE));
    await backend.widgets.sources!.add!('npm', NPM_REGISTRY);
    await backend.widgets.publishers!.add!('npm', 'acme-bot');
    return backend.widgets.sources!.install(NPM_REGISTRY, 'gauge');
  }

  it('installs a package from a source by its name, lists it checked, refuses a broken one with its status, and removes it', async () => {
    const installed = await installGauge();
    expect(installed).toMatchObject({
      record: { name: 'gauge', version: '0.1.0', source: 'registry.npmjs.org/gauge', ref: 'npm:gauge@0.1.0', provenance: { repository: 'https://github.com/acme/gauge' } },
      pkg: GAUGE,
    });
    await expect(backend.widgets.list()).resolves.toEqual([installed]);

    npmPackages.set('broken', new Uint8Array([1, 2, 3]));
    const reason = await backend.widgets.sources!.install(NPM_REGISTRY, 'broken').then(() => expect.unreachable('it should fail'), (e: unknown) => e);
    await expect(statusOfRejection(reason)).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });

    await backend.widgets.remove('gauge');
    await expect(backend.widgets.list()).resolves.toEqual([]);
  });

  it('has no install of a package file the user picks', () => {
    expect('install' in backend.widgets).toBe(false);
  });

  it("lists in a sandbox the packages its bundle carries, which the workspace doesn't have", async () => {
    await installGauge();
    const bundle = await backend.bundles.export();
    await backend.widgets.remove('gauge');

    const sandbox = await backend.bundles.openSandbox(bundle);

    expect((await sandbox.widgets!.list()).map(({ record }) => record.name)).toEqual(['gauge']);
    await expect(backend.widgets.list()).resolves.toEqual([]);
    await sandbox.close();
  });
});
