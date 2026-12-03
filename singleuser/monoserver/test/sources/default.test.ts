// The app's default sources, through the port router as backend-worker calls it, on a fake GitHub
// whose brickutils and samples repos are laid out as the libraries' repos are: a new workspace starts
// with both as git sources at the release tag the app names, read from the host and kept in its
// git objects, so they open again with no host; their libraries' bricks keep the ids
// `<library>/<module.path>`, described from the repo's own file of each Python library at that
// release, or from an R library's roxygen tags, and those the file doesn't list are left out with
// why, as are all of a library whose repo keeps no file of it; the user removes one, which takes its bricks away and isn't given back, adds it back,
// and takes a newer release after its review; a private repo with no token says what to give, and
// with one GitHub takes but shows no such repo offers to replace it, and
// nothing else breaks; one whose tree the build lists at its tag is read with no request to
// GitHub's API, and one that couldn't be read, as while GitHub takes no more requests, says why
// its bricks are missing; a workspace from before them gets them once; and an app with none lists no
// library of theirs, and keeps their records.

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { toJson, type JsonObject } from '@bufbuild/protobuf';
import { EXPORT_BUNDLE } from '@microquant/contracts/bundles';
import { defaultLibraryBrickIds, writeDgb } from '@microquant/contracts/dgb';
import { Client, Code, serve, type RpcError } from '@microquant/contracts/rpc';
import { FunctionInfoSchema } from '@microquant/contracts/shared/faasd';
import {
  BUILT_IN_SOURCE, READ_ONLY_SOURCE, SOURCES_ADD_DEFAULTS, SOURCES_APPLY_UPDATE, SOURCES_COPY_DAGBOARD, SOURCES_LIST, SOURCES_REMOVE, SOURCES_REVIEW_UPDATE,
  SOURCES_UPDATE, SOURCES_USAGE, type DefaultSourcePin, type ListSourcesResponse, type Source, type SourceUpdateReview, type SourceUsage,
} from '@microquant/contracts/sources';
import { afterEach, describe, expect, it } from 'vitest';
import { unzip } from '../../src/bundles/files.ts';
import type { LibraryFile } from '../../src/registry/index.ts';
import type { Fetch, ListedTree } from '../../src/bundles/git-hosts.ts';
import { createRouter, type RouterOptions } from '../../src/router.ts';
import { PYODIDE_PYTHON, WEBR_R } from '../../src/runtimes.ts';
import { GIVEN_DEFAULTS, GitSources, LibraryCode, pickDefaultFiles, readRecords, writeRecords, type ListedDefaultSource } from '../../src/sources/index.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { brickMeta, fn, t, v, vm } from '../engine/builders.ts';
import { FakeHost, libraryBrick } from '../hosts/fake-host.ts';
import { commitOf, fakeGitHub, GITHUB_ROOTS, type FakeRepo } from './fake-github.ts';

const DAGBOARD = 'mq.dagboard.Dagboard';
const BRICK = brickMeta({ x: t.float }, { '': t.float });
const encode = (text: string) => new TextEncoder().encode(text);

const UPPER = 'def handle(x: float) -> float:\n    return x\n';
const LOWER = 'def handle(x: float) -> float:\n    return -x\n';
const SQRT = 'def handle(x: float) -> float:\n    return x ** 0.5\n';
const MEDIAN = "#' The middle value\n#'\n#' The median of the numbers.\n#' @param x numeric The numbers\n#' @return numeric\nhandle <- function(x) middle(x)\n";

// The samples' dagboard of examples' math.sqrt, as their repo keeps it: `examples.math.sqrt`
const ROOTS = writeDgb({
  title: 'Roots',
  dagboard: { dag: { nodes: { 1: fn('_root.lib/examples/math.sqrt', { x: t.float }, { '': t.float }) } }, tabs: [{ name: 'Main' }] },
} as Parameters<typeof writeDgb>[0], defaultLibraryBrickIds(['examples', 'brickutils']));

const pyproject = (distribution: string, library: string, version: string) =>
  encode(`[project]\nname = "${distribution}"\nversion = "${version}"\n\n[tool.bricks]\nname = "${library}"\n`);

// A library's description, as its release script commits it, with each brick's code
const libraryFile = (name: string, version: string, bricks: Record<string, string>): LibraryFile => ({
  name, package: name, distribution: `microquant-${name}`, version,
  bricks: Object.entries(bricks).map(([path, code]) => ({ path, info: toJson(FunctionInfoSchema, libraryBrick(name, path, BRICK, undefined, code).info) })),
});
// The descriptions the repos keep of their Python libraries at v1.4.11
const DESCRIPTIONS: Record<string, LibraryFile> = {
  brickutils: libraryFile('brickutils', '1.4.11', { 'txt.upper': UPPER }),
  examples: libraryFile('examples', '1.4.11', { 'math.sqrt': SQRT }),
};

// brickutils' repo, its library at the top, and samples', its Python library in py/ and its R one in
// r/, each with its Python library's description
const brickutilsFiles = (version: string, extra: [string, string][] = [], description: LibraryFile | null = DESCRIPTIONS.brickutils) => new Map<string, Uint8Array>([
  ...(description === null ? [] : [['.dagboard/libraries/brickutils.json', encode(JSON.stringify(description))] as [string, Uint8Array]]),
  ['README.md', encode('# brickutils\n')], ['pyproject.toml', pyproject('microquant-brickutils', 'brickutils', version)], ['pyproject_test.py', encode('')],
  ['brickutils/__init__.py', encode('')], ['brickutils/txt/__init__.py', encode('')], ['brickutils/txt/upper.py', encode(UPPER)], ['brickutils/tests/test_upper.py', encode('def test_upper():\n    pass\n')],
  ...extra.map(([path, text]) => [path, encode(text)] as [string, Uint8Array]),
]);
const SAMPLES_FILES = new Map<string, Uint8Array>([
  ['README.md', encode('# samples\n')], ['py/pyproject.toml', pyproject('microquant-examples', 'examples', '1.4.11')], ['py/requirements.txt', encode('')],
  ['py/examples/__init__.py', encode('')], ['py/examples/math/__init__.py', encode('')], ['py/examples/math/sqrt.py', encode(SQRT)], ['py/examples/data/rates.csv', encode('a,b\n1,2\n')],
  ['r/DESCRIPTION', encode('Package: rexamples\nVersion: 1.4.11\nImports: stats\n')], ['r/NAMESPACE', encode('')],
  ['r/R/stats.R', encode('middle <- function(x) stats::median(x)\n')], ['r/inst/bricks/stats/median.R', encode(MEDIAN)], ['r/tests/testthat/test-median.R', encode('')],
  ['dagboards/index.json', encode(JSON.stringify({ samples: [{ id: 'Roots', line: 'Square roots.', tags: ['sample'] }, { id: 'Gone' }] }))],
  ['dagboards/Roots.dgb', encode(ROOTS)], ['answers/roots.json', encode('{}')], ['.dagboard/libraries/examples.json', encode(JSON.stringify(DESCRIPTIONS.examples))],
]);

const BRICKUTILS_AT = commitOf('brickutils v1.4.11');
const BRICKUTILS_NEXT = commitOf('brickutils v1.4.12');
const SAMPLES_AT = commitOf('samples v1.4.11');

const PINS: DefaultSourcePin[] = [
  { name: 'brickutils', title: 'brickutils', repo: 'github.com/micro-quant/brickutils', ref: 'v1.4.11', libraries: ['brickutils'] },
  { name: 'examples', title: 'Samples', repo: 'github.com/micro-quant/samples', ref: 'v1.4.11', libraries: ['examples', 'rexamples'] },
];

const repos = (): Record<string, FakeRepo> => ({
  'micro-quant/brickutils': {
    commits: { [BRICKUTILS_AT]: { files: brickutilsFiles('1.4.11'), message: 'Release 1.4.11' } },
    tags: { 'v1.4.11': BRICKUTILS_AT }, branch: { name: 'aimain', commit: BRICKUTILS_AT },
  },
  'micro-quant/samples': { commits: { [SAMPLES_AT]: { files: SAMPLES_FILES } }, tags: { 'v1.4.11': SAMPLES_AT, 'library/v9.0.0': SAMPLES_AT } },
});

let ports: MessagePort[] = [];
const closing: (() => void)[] = [];

afterEach(() => {
  ports.forEach((p) => p.close());
  ports = [];
  closing.splice(0).forEach((close) => close());
});

interface World {
  client: Client;
  store: ObjectStore;
  code: LibraryCode;
  github: ReturnType<typeof fakeGitHub>;
  host: FakeHost;
}

// A router over a workspace in `indexedDB`, with the default sources `pins` on the fake GitHub over
// `given`, whose fetch `through` may answer first, and the window's token for github.com, `token`
async function world(
  { indexedDB = new IDBFactory(), given = repos(), pins = PINS, token, options = {}, through }:
  {
    indexedDB?: IDBFactory; given?: Record<string, FakeRepo>; pins?: ListedDefaultSource[]; token?: { value?: string }; options?: RouterOptions;
    through?: (fetch: Fetch) => Fetch;
  } = {},
): Promise<World> {
  const store = new ObjectStore({ indexedDB, persist: async () => true });
  closing.push(() => store.close());
  const faked = fakeGitHub(given);
  const github = through === undefined ? faked : { ...faked, git: { ...faked.git, fetch: through(faked.fetch) } };
  const four = () => ({ union: { case: 'outputs', value: vm({ '': v.float(4) }) } }) as const;
  const host = new FakeHost({ metadata: () => BRICK, library: { 'examples.math.sqrt': four } });
  const code = new LibraryCode();
  const router = createRouter({
    store, hosts: new Map([['_root.lib/pyodide', host], ['_root.lib/r', host]]), library: code,
    sourceDrivers: [new GitSources({ hosts: () => ({ hosts: new Map(), close: () => {} }), library: code, git: github.git, tokens: () => token?.value })],
    defaultSources: pins,
    defaultLibraries: {
      code, describe: { runtime: PYODIDE_PYTHON.id!, languages: { r: WEBR_R.id! } },
    },
    ...options,
  });
  await code.ready;
  const { port1, port2 } = new MessageChannel();
  ports.push(port1, port2);
  serve(port2, router);
  return { client: new Client(port1), store, code, github, host };
}

const errorOf = (call: Promise<unknown>): Promise<RpcError> =>
  call.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e as RpcError);
const infoOf = (err: RpcError) => (err.details as { reason: string; metadata: Record<string, string> }[])[0];
const listed = async (client: Client) => (await client.unary(SOURCES_LIST, {})) as ListSourcesResponse;
const defaultsOf = async (client: Client): Promise<Source[]> => (await listed(client)).sources.filter((source) => source.default === true);
const bucket = (name: string) => ({ org: '_root', name, objectType: DAGBOARD });
const get = (client: Client, name: string, objectId: string) =>
  client.unary('mq.object_store.SimpleObjectStore/GetObject', { objectRef: { bucket: bucket(name), ref: { objectId } } }) as Promise<{ object: JsonObject }>;
const put = (client: Client, name: string, objectId: string, object: JsonObject) =>
  client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket: bucket(name), objectId, object });
const functionIds = (object: unknown): string[] =>
  Object.values((object as { dag: { nodes: Record<string, { function: { functionId: string } }> } }).dag.nodes).map((node) => node.function.functionId);
const listFunctions = async (client: Client) =>
  Object.keys(((await client.unary('mq.faasd.FunctionService/ListFunctions', { query: '.*', queryIsRegex: true })) as { items: object }).items).sort();
const dagboardUsing = (...ids: string[]): JsonObject => ({
  '@type': DAGBOARD, dag: { nodes: Object.fromEntries(ids.map((id, i) => [i + 1, fn(id, { x: t.float }, { '': t.float })])) }, tabs: [{ name: 'Main' }],
});
// Waits for the library code to follow a change of the sources
const settled = (code: LibraryCode) => new Promise<void>((resolve) => {
  const stop = code.onChange(() => {
    stop();
    resolve();
  });
});

const ALL_BRICKS = ['brickutils/txt.upper', 'examples/math.sqrt', 'rexamples/stats.median'];

describe('a new workspace', () => {
  it('starts with the default sources as git sources at their tag, read-only and trusted, with their libraries and samples', async () => {
    const { client, store } = await world();
    const answer = await listed(client);
    const { sources, missingDefaults } = answer;
    expect(sources.map(({ namespace, kind }) => [namespace, kind])).toEqual([['workspace', 'browser'], ['brickutils', 'git'], ['examples', 'git']]);
    expect(sources[2]).toEqual({
      namespace: 'examples', kind: 'git', title: 'Samples', access: 'read-only', library: 'examples', libraries: ['examples', 'rexamples'], default: true,
      published: false, location: 'https://github.com/micro-quant/samples at v1.4.11', added: expect.any(String) as string,
      repo: { host: 'github.com', path: 'micro-quant/samples' },
      status: { writable: false, version: SAMPLES_AT, lastRead: expect.any(String) as string },
      // Only the samples whose dagboard it has
      samples: [{ id: 'Roots', line: 'Square roots.', tags: ['sample'] }],
    });
    expect(sources[1]).toMatchObject({ library: 'brickutils', libraries: ['brickutils'], default: true, status: { version: BRICKUTILS_AT } });
    expect(sources[1]).not.toHaveProperty('untrusted');
    expect(answer).not.toHaveProperty('builtIn');
    expect(missingDefaults).toBeUndefined();
    // Their records keep the commit the tag was read at
    expect((await readRecords(store)).map(({ namespace, details }) => [namespace, details])).toEqual([
      ['brickutils', { repo: { host: 'github.com', path: 'micro-quant/brickutils' }, ref: 'v1.4.11', default: true, commit: BRICKUTILS_AT }],
      ['examples', { repo: { host: 'github.com', path: 'micro-quant/samples' }, ref: 'v1.4.11', default: true, commit: SAMPLES_AT }],
    ]);
  });

  it('reads only their libraries, samples and metadata, without their tests, and opens them again with no host', async () => {
    const indexedDB = new IDBFactory();
    const first = await world({ indexedDB });
    await listed(first.client);
    const read = first.github.asked.map(({ url }) => url).filter((url) => url.startsWith('https://raw.github.test/')).map((url) => url.split('/').slice(6).join('/')).sort();
    expect(read).toEqual([
      '.dagboard/libraries/brickutils.json', 'brickutils/__init__.py', 'brickutils/txt/__init__.py', 'brickutils/txt/upper.py', 'pyproject.toml',
      '.dagboard/libraries/examples.json', 'dagboards/Roots.dgb', 'dagboards/index.json', 'py/examples/__init__.py', 'py/examples/data/rates.csv', 'py/examples/math/__init__.py', 'py/examples/math/sqrt.py', 'py/pyproject.toml',
      'r/DESCRIPTION', 'r/NAMESPACE', 'r/R/stats.R', 'r/inst/bricks/stats/median.R',
    ].sort());

    // The next start reads them from the workspace's git objects: a host that answers nothing doesn't matter
    closing.splice(0).forEach((close) => close());
    const again = await world({ indexedDB, given: {} });
    expect(await listFunctions(again.client)).toEqual(ALL_BRICKS);
    expect((await defaultsOf(again.client)).map(({ status }) => status.error)).toEqual([undefined, undefined]);
    expect(again.github.asked).toEqual([]);
  });

  it("lists their libraries' bricks by their short ids, in their language's runtime, and gives the packages and R libraries every worker gets", async () => {
    const { client, code } = await world();
    expect(await listFunctions(client)).toEqual(ALL_BRICKS);
    const shown = (functionId: string) => client.unary('mq.faasd.FunctionService/GetFunction', { functionId }) as Promise<{ metadata: { runtimeEnvId: { name: string } } }>;
    expect(await shown('_root.lib/examples/math.sqrt')).toEqual(await shown('examples/math.sqrt'));
    expect((await shown('rexamples/stats.median')).metadata.runtimeEnvId.name).toBe('r');
    expect((await code.packages()).map(({ path }) => path).sort()).toEqual([
      'brickutils/__init__.py', 'brickutils/txt/__init__.py', 'brickutils/txt/upper.py', 'examples/__init__.py', 'examples/data/rates.csv',
      'examples/math/__init__.py', 'examples/math/sqrt.py',
    ]);
    expect((await code.rLibraries()).map(({ name, version, bricks }) => [name, version, bricks.map(({ path }) => path)])).toEqual([['rexamples', '1.4.11', ['stats.median']]]);
  });

  it("opens their dagboards with the app's ids, keeps them out of the workspace's list, and copies one in without asking to trust it", async () => {
    const { client, store } = await world();
    expect(functionIds((await get(client, 'examples', 'Roots')).object)).toEqual(['examples/math.sqrt']);
    const all = await client.unary('mq.object_store.SimpleObjectStore/ListObjects', { bucket: bucket('*') }) as { items: unknown[] };
    expect(all.items).toEqual([]);
    expect(await client.unary(SOURCES_COPY_DAGBOARD, { from: 'examples', id: 'Roots', to: 'workspace' })).toMatchObject({ id: 'Roots' });
    expect(functionIds((await store.get(DAGBOARD, 'Roots')).object)).toEqual(['_root.lib/examples/math.sqrt']);
    const refused = await errorOf(put(client, 'examples', 'Roots', { '@type': DAGBOARD, tabs: [{ name: 'Main' }] }));
    expect(infoOf(refused)).toMatchObject({ reason: READ_ONLY_SOURCE, metadata: { source: 'examples' } });
  });

  it('computes a dagboard with their bricks, by either id, and the .dgb file is the same as without default sources', async () => {
    const w = await world();
    const sqrt = fn('_root.lib/examples/math.sqrt', { x: { type: t.float, fixture: v.float(16) } }, { '': t.float });
    await w.store.save({ type: DAGBOARD, id: 'Older', object: { '@type': DAGBOARD, dag: { nodes: { 1: sqrt } }, tabs: [{ name: 'Main' }] } });
    const { object } = await get(w.client, '_private', 'Older');
    expect(functionIds(object)).toEqual(['examples/math.sqrt']);
    const { results } = (await w.client.unary('mq.dag.DagService/Compute', { dag: (object as { dag: JsonObject }).dag })) as { results: { results?: unknown }[] };
    expect(results).toMatchObject([{ results: { items: [{ name: '', value: { scalar: { float: 4 } } }] } }]);

    await put(w.client, '_private', 'Mixed', dagboardUsing('brickutils/txt.upper', 'examples/math.sqrt'));
    expect(functionIds((await w.store.get(DAGBOARD, 'Mixed')).object)).toEqual(['_root.lib/brickutils/txt.upper', '_root.lib/examples/math.sqrt']);
    const file = unzip(await w.client.unary(EXPORT_BUNDLE, {}) as Uint8Array).get('dagboards/Mixed.dgb');
    expect(new TextDecoder().decode(file)).toContain('brickutils/txt.upper');
  });
});

describe('a default source', () => {
  it("is removed with its libraries' bricks, after Usage names the dagboards that use them, and isn't given back on the next start", async () => {
    const indexedDB = new IDBFactory();
    const w = await world({ indexedDB });
    await put(w.client, '_private', 'Upper', dagboardUsing('brickutils/txt.upper'));
    await put(w.client, '_private', 'Plain', dagboardUsing('examples/math.sqrt'));
    expect(await w.client.unary(SOURCES_USAGE, { namespace: 'brickutils' }) as SourceUsage)
      .toEqual({ namespace: 'brickutils', using: [{ source: 'workspace', id: 'Upper' }], own: [] });

    const changed = settled(w.code);
    await w.client.unary(SOURCES_REMOVE, { namespace: 'brickutils' });
    await changed;
    const { sources, missingDefaults } = await listed(w.client);
    expect(sources.map(({ namespace }) => namespace)).toEqual(['workspace', 'examples']);
    expect(missingDefaults).toEqual([{ name: 'brickutils', title: 'brickutils', repo: 'github.com/micro-quant/brickutils', ref: 'v1.4.11', libraries: ['brickutils'] }]);
    expect(await listFunctions(w.client)).toEqual(['examples/math.sqrt', 'rexamples/stats.median']);
    // Its name stays the app's
    expect(await errorOf(w.client.unary(SOURCES_UPDATE, { namespace: 'examples', title: 'Mine' }))).toMatchObject({ code: Code.FAILED_PRECONDITION });

    closing.splice(0).forEach((close) => close());
    const again = await world({ indexedDB });
    expect((await defaultsOf(again.client)).map(({ namespace }) => namespace)).toEqual(['examples']);
    expect(await listFunctions(again.client)).not.toContain('brickutils/txt.upper');
  });

  it('is added back at the tag the app names, with its bricks', async () => {
    const w = await world();
    await w.client.unary(SOURCES_REMOVE, { namespace: 'examples' });
    await w.client.unary(SOURCES_REMOVE, { namespace: 'brickutils' });
    expect((await listed(w.client)).missingDefaults?.map(({ name }) => name)).toEqual(['brickutils', 'examples']);
    const changed = settled(w.code);
    const answer = await w.client.unary(SOURCES_ADD_DEFAULTS, {}) as ListSourcesResponse;
    expect(answer.sources.map(({ namespace }) => namespace)).toEqual(['workspace', 'brickutils', 'examples']);
    expect(answer).not.toHaveProperty('missingDefaults');
    await changed;
    expect(await listFunctions(w.client)).toEqual(ALL_BRICKS);
  });

  it('takes a newer release after its review, whose bricks the repo describes, and keeps its metadata', async () => {
    const given = repos();
    const brickutils = given['micro-quant/brickutils']!;
    const next = libraryFile('brickutils', '1.4.12', { 'txt.upper': UPPER, 'txt.lower': LOWER });
    brickutils.commits[BRICKUTILS_NEXT] = {
      files: brickutilsFiles('1.4.12', [['brickutils/txt/lower.py', LOWER], ['.dagboard/libraries/brickutils.json', JSON.stringify(next)]]),
      message: 'Release 1.4.12', parent: BRICKUTILS_AT,
    };
    brickutils.tags['v1.4.12'] = BRICKUTILS_NEXT;
    const w = await world({ given });
    const review = await w.client.unary(SOURCES_REVIEW_UPDATE, { namespace: 'brickutils' }) as SourceUpdateReview;
    expect(review).toMatchObject({ namespace: 'brickutils', from: BRICKUTILS_AT, to: BRICKUTILS_NEXT, commits: ['Release 1.4.12'] });
    expect(review.files.map(({ path, change }) => [path, change])).toEqual([
      ['.dagboard/libraries/brickutils.json', 'changed'], ['brickutils/txt/lower.py', 'added'], ['pyproject.toml', 'changed'],
    ]);
    // Nothing newer for the samples: a library's own tag is another library's
    expect(await w.client.unary(SOURCES_REVIEW_UPDATE, { namespace: 'examples' })).toMatchObject({ from: SAMPLES_AT, to: SAMPLES_AT, files: [] });

    const changed = settled(w.code);
    expect(await w.client.unary(SOURCES_APPLY_UPDATE, { namespace: 'brickutils', version: BRICKUTILS_NEXT })).toMatchObject({ status: { version: BRICKUTILS_NEXT } });
    await changed;
    expect(await listFunctions(w.client)).toContain('brickutils/txt.lower');
    expect((await readRecords(w.store)).find(({ namespace }) => namespace === 'brickutils')?.details).toMatchObject({ ref: 'v1.4.12', commit: BRICKUTILS_NEXT });
  });

  it("leaves out the bricks its repo's description doesn't list, and says which", async () => {
    const given = repos();
    const brickutils = given['micro-quant/brickutils']!;
    // A commit that adds txt.lower, whose description lists txt.upper alone
    brickutils.commits[BRICKUTILS_AT] = { files: brickutilsFiles('1.4.11', [['brickutils/txt/lower.py', LOWER]]) };
    const w = await world({ given });
    expect(await listFunctions(w.client)).toEqual(ALL_BRICKS);
    expect((await defaultsOf(w.client))[0]!.status.error)
      .toBe(`The repo's description of its library doesn't describe the Logic Brick brickutils.txt.lower at commit ${BRICKUTILS_AT.slice(0, 7)}, so it isn't listed`);
  });

  it('lists none of the bricks of a library whose repo keeps no description of it, and says why', async () => {
    const given = repos();
    given['micro-quant/brickutils']!.commits[BRICKUTILS_AT] = { files: brickutilsFiles('1.4.11', [], null) };
    const w = await world({ given });
    expect(await listFunctions(w.client)).toEqual(['examples/math.sqrt', 'rexamples/stats.median']);
    expect((await defaultsOf(w.client))[0]!.status.error).toMatch(/The repo keeps no description of the library brickutils at commit [0-9a-f]{7}, \.dagboard\/libraries\/brickutils\.json/);
  });
});

describe('a private default source', () => {
  it('asks for a token, without which it has no bricks and the rest of the app works, and reads with one', async () => {
    const given = repos();
    given['micro-quant/brickutils']!.token = 'github-token-1';
    given['micro-quant/samples']!.token = 'github-token-1';
    const token: { value?: string } = {};
    const w = await world({ given, token });
    const [brickutils, samples] = await defaultsOf(w.client);
    for (const source of [brickutils, samples]) {
      expect(source!.status).toMatchObject({ writable: false, askToken: { host: 'github.com', to: 'read' }, error: expect.stringContaining('give your github.com token') as string });
    }
    expect(await listFunctions(w.client)).toEqual([]);
    // The workspace still saves and lists
    await put(w.client, '_private', 'Mine', dagboardUsing('_private/mine'));
    expect(functionIds((await get(w.client, '_private', 'Mine')).object)).toEqual(['_private/mine']);
    // No token went to the hosts
    expect(w.github.asked.every(({ token: sent }) => sent === undefined)).toBe(true);

    token.value = 'github-token-1';
    const changed = settled(w.code);
    const read = await defaultsOf(w.client);
    expect(read.map(({ status }) => status.version)).toEqual([BRICKUTILS_AT, SAMPLES_AT]);
    expect(read.every(({ status }) => status.error === undefined && status.askToken === undefined)).toBe(true);
    await changed;
    expect(await listFunctions(w.client)).toEqual(ALL_BRICKS);
    // Their records say they're private, so their reads send the token from then on
    expect((await defaultsOf(w.client)).map(({ private: hidden }) => hidden)).toEqual([true, true]);
    expect((await readRecords(w.store)).every(({ details }) => details?.private === true)).toBe(true);
  });

  it("offers to replace a token GitHub takes but shows no such repo, and reads with one that sees it", async () => {
    const given = repos();
    for (const name of ['micro-quant/brickutils', 'micro-quant/samples']) {
      given[name]!.token = 'github-token-1';
      given[name]!.blind = ['github-token-awaiting-approval'];
    }
    const token: { value?: string } = { value: 'github-token-awaiting-approval' };
    const w = await world({ given, token });
    const [brickutils, samples] = await defaultsOf(w.client);
    for (const source of [brickutils, samples]) {
      expect(source!.status).toMatchObject({ writable: false, error: expect.stringContaining("isn't a repo your token can see") as string });
      expect(source!.status.askToken).toEqual({ host: 'github.com', to: 'read', unseen: true });
    }
    expect(await listFunctions(w.client)).toEqual([]);

    token.value = 'github-token-1';
    const changed = settled(w.code);
    const read = await defaultsOf(w.client);
    expect(read.map(({ status }) => status.version)).toEqual([BRICKUTILS_AT, SAMPLES_AT]);
    expect(read.every(({ status }) => status.error === undefined && status.askToken === undefined)).toBe(true);
    await changed;
    expect(await listFunctions(w.client)).toEqual(ALL_BRICKS);
  });
});

// The listing of a repo's tree at `ref` that the app's build gives, as the fake GitHub's API lists it
async function listingOf(given: Record<string, FakeRepo>, repo: string, ref: string): Promise<ListedTree> {
  const commit = given[repo]!.tags[ref]!;
  const { tree } = await (await fakeGitHub(given).fetch(`${GITHUB_ROOTS.githubApi}/repos/${repo}/git/trees/${commit}?recursive=1`)).json() as {
    tree: { path: string; mode: string; sha: string; size?: number }[];
  };
  return { ref, commit, entries: tree.map(({ path, mode, sha, size }) => (size === undefined ? [path, mode, sha] : [path, mode, sha, size])) };
}

const listedPins = async (given: Record<string, FakeRepo>): Promise<ListedDefaultSource[]> => [
  { ...PINS[0]!, tree: await listingOf(given, 'micro-quant/brickutils', 'v1.4.11') },
  { ...PINS[1]!, tree: await listingOf(given, 'micro-quant/samples', 'v1.4.11') },
];

const apiAsked = (github: World['github']): string[] => github.asked.map(({ url }) => url).filter((url) => url.startsWith(GITHUB_ROOTS.githubApi));

describe('a default source whose tree the build lists', () => {
  it("is read at its tag with no request to GitHub's API, only its files, and kept as the API's listing keeps it", async () => {
    const given = repos();
    const indexedDB = new IDBFactory();
    const w = await world({ indexedDB, given, pins: await listedPins(given) });
    expect((await defaultsOf(w.client)).map(({ status }) => [status.version, status.error])).toEqual([[BRICKUTILS_AT, undefined], [SAMPLES_AT, undefined]]);
    expect(await listFunctions(w.client)).toEqual(ALL_BRICKS);
    expect(apiAsked(w.github)).toEqual([]);
    expect(w.github.asked.length).toBeGreaterThan(0);
    expect((await readRecords(w.store)).map(({ details }) => details?.commit)).toEqual([BRICKUTILS_AT, SAMPLES_AT]);

    // The commit, trees and blobs it kept are those a read through the API keeps
    const viaApi = await world({ given });
    await listed(viaApi.client);
    const objects = async (store: ObjectStore) => ({
      blobs: (await store.list('google.protobuf.BytesValue')).map(({ id }) => id).sort(),
      trees: (await store.list('google.protobuf.Struct', '^git/tree/')).map(({ id }) => id).sort(),
      commits: (await store.list('google.protobuf.Struct', '^git/commit/')).map(({ id, object }) => [id, object?.tree, object?.picked]).sort(),
    });
    expect((await objects(w.store)).trees.length).toBeGreaterThan(0);
    expect(await objects(w.store)).toEqual(await objects(viaApi.store));

    // The next start needs no host at all
    closing.splice(0).forEach((close) => close());
    const again = await world({ indexedDB, given: {}, pins: await listedPins(given) });
    expect(await listFunctions(again.client)).toEqual(ALL_BRICKS);
    expect(again.github.asked).toEqual([]);
  });

  it("is read through GitHub's API at another ref than the listing's, as one the user moved to a newer release", async () => {
    const given = repos();
    const pins = await listedPins(given);
    const w = await world({ given, pins: pins.map((pin) => ({ ...pin, tree: { ...pin.tree!, ref: 'v1.4.10', commit: commitOf('elsewhere') } })) });
    expect((await defaultsOf(w.client)).map(({ status }) => status.version)).toEqual([BRICKUTILS_AT, SAMPLES_AT]);
    expect(apiAsked(w.github).filter((url) => url.includes('/git/trees/'))).toHaveLength(2);
  });

  it("is read through GitHub's API, with the token, where the host has none of its files without one, as a private repo", async () => {
    const given = repos();
    const pins = await listedPins(given);
    given['micro-quant/brickutils']!.token = 'github-token-1';
    given['micro-quant/samples']!.token = 'github-token-1';
    const token: { value?: string } = {};
    const w = await world({ given, pins, token });
    for (const source of await defaultsOf(w.client)) {
      expect(source.status).toMatchObject({ askToken: { host: 'github.com', to: 'read' }, error: expect.stringContaining('give your github.com token') as string });
    }
    token.value = 'github-token-1';
    const changed = settled(w.code);
    expect((await defaultsOf(w.client)).map(({ status }) => [status.version, status.error])).toEqual([[BRICKUTILS_AT, undefined], [SAMPLES_AT, undefined]]);
    await changed;
    expect(await listFunctions(w.client)).toEqual(ALL_BRICKS);
  });
});

describe('a default source GitHub takes no more requests for', () => {
  // GitHub's answer once the hour's requests without an account are used up
  const limited = (fetch: Fetch): Fetch => async (url, init) => (url.startsWith(GITHUB_ROOTS.githubApi)
    ? new Response('{"message":"API rate limit exceeded"}', { status: 403, headers: { 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': '1900000000' } })
    : fetch(url, init));

  it('says so in Sources, and a dagboard that uses its bricks says why they are missing', async () => {
    const w = await world({ through: limited });
    for (const source of await defaultsOf(w.client)) {
      expect(source.status.error).toMatch(/^github\.com has had all the requests it takes from this computer without an account for now\. It allows more at /);
    }
    const refused = await errorOf(w.client.unary('mq.faasd.FunctionService/GetFunction', { functionId: 'examples/math.sqrt' }));
    expect(refused.code).toBe(Code.NOT_FOUND);
    expect(refused.message).toMatch(
      /^`examples\/math\.sqrt` is from the `examples` library, which the app couldn't read from its source: github\.com has had all the requests it takes from this computer without an account for now\./,
    );
  });

  it("isn't asked again once the build lists its tree", async () => {
    const given = repos();
    const w = await world({ given, pins: await listedPins(given), through: limited });
    expect((await defaultsOf(w.client)).map(({ status }) => status.error)).toEqual([undefined, undefined]);
    expect(await listFunctions(w.client)).toEqual(ALL_BRICKS);
  });
});

describe('a workspace from before the default sources', () => {
  it('gets them once, and its dagboards with the stored ids read and compute with them', async () => {
    const indexedDB = new IDBFactory();
    const store = new ObjectStore({ indexedDB, persist: async () => true });
    // A dagboard copied from a sample by an app that read the default sources from its own archives
    const sqrt = fn('_root.lib/examples/math.sqrt', { x: { type: t.float, fixture: v.float(16) } }, { '': t.float });
    await store.save({ type: DAGBOARD, id: 'Roots', object: { '@type': DAGBOARD, dag: { nodes: { 1: sqrt } }, tabs: [{ name: 'Main' }] } });
    expect(await readRecords(store)).toEqual([]);
    store.close();

    const w = await world({ indexedDB });
    expect((await defaultsOf(w.client)).map(({ namespace }) => namespace)).toEqual(['brickutils', 'examples']);
    expect((await w.store.get(GIVEN_DEFAULTS.type, GIVEN_DEFAULTS.id)).object).toMatchObject({ given: ['brickutils', 'examples'] });
    const { object } = await get(w.client, '_private', 'Roots');
    expect(functionIds(object)).toEqual(['examples/math.sqrt']);
    const { results } = (await w.client.unary('mq.dag.DagService/Compute', { dag: (object as { dag: JsonObject }).dag })) as { results: unknown[] };
    expect(results).toMatchObject([{ results: { items: [{ value: { scalar: { float: 4 } } }] } }]);
  });

  it("keeps the sources the user added, and gives only a default source it wasn't given", async () => {
    const indexedDB = new IDBFactory();
    const store = new ObjectStore({ indexedDB, persist: async () => true });
    await writeRecords(store, [{ namespace: 'rates', kind: 'folder', title: 'Rates', access: 'read-only', library: 'rates', added: '2026-01-01T00:00:00Z' }]);
    await store.save({ type: GIVEN_DEFAULTS.type, id: GIVEN_DEFAULTS.id, object: { '@type': GIVEN_DEFAULTS.type, given: ['brickutils'] } });
    store.close();
    const w = await world({ indexedDB });
    expect((await readRecords(w.store)).map(({ namespace }) => namespace)).toEqual(['rates', 'examples']);
  });
});

describe('an app with no default sources', () => {
  it('lists no built-in source, refuses a change to its libraries alone, and keeps the records of default sources an app with them made, unlisted', async () => {
    const indexedDB = new IDBFactory();
    const on = await world({ indexedDB });
    await listed(on.client);
    closing.splice(0).forEach((close) => close());

    const store = new ObjectStore({ indexedDB, persist: async () => true });
    closing.push(() => store.close());
    const library = [libraryBrick('brickutils', 'txt.upper', BRICK), libraryBrick('examples', 'math.sqrt', BRICK)];
    const router = createRouter({ store, library, sourceDrivers: [new GitSources({ hosts: () => ({ hosts: new Map(), close: () => {} }), library })] });
    const { port1, port2 } = new MessageChannel();
    ports.push(port1, port2);
    serve(port2, router);
    const client = new Client(port1);
    expect(await listed(client)).toEqual({
      sources: [expect.objectContaining({ namespace: 'workspace' })], kinds: ['git'],
    });
    expect(await listFunctions(client)).toEqual(['_root.lib/brickutils/txt.upper', '_root.lib/examples/math.sqrt']);
    expect(await errorOf(client.unary(SOURCES_ADD_DEFAULTS, {}))).toMatchObject({ code: Code.FAILED_PRECONDITION });
    // The default sources' records stay for an app with them
    expect((await readRecords(store)).map(({ namespace }) => namespace)).toEqual(['brickutils', 'examples']);
    expect(await errorOf(client.unary(SOURCES_REMOVE, { namespace: 'brickutils' }))).toMatchObject({ code: Code.FAILED_PRECONDITION });
    expect(infoOf(await errorOf(client.unary(SOURCES_REMOVE, { namespace: 'brickutils' })))).toMatchObject({ reason: BUILT_IN_SOURCE });
  });
});

describe("what a default source reads of its repo", () => {
  const empty = new Uint8Array();
  const pick = async (files: Map<string, Uint8Array>, libraries: string[]) =>
    pickDefaultFiles([...files.keys()], async (path) => files.get(path), libraries);

  it('finds a Python library at the top or in a folder, by the pyproject.toml that names it, and an R one by its DESCRIPTION', async () => {
    expect(await pick(brickutilsFiles('1.4.11'), ['brickutils'])).toEqual([
      '.dagboard/libraries/brickutils.json', 'brickutils/__init__.py', 'brickutils/txt/__init__.py', 'brickutils/txt/upper.py', 'pyproject.toml',
    ]);
    expect(await pick(SAMPLES_FILES, ['examples', 'rexamples'])).toEqual([
      '.dagboard/libraries/examples.json', 'dagboards/Roots.dgb', 'dagboards/index.json', 'py/examples/__init__.py', 'py/examples/data/rates.csv', 'py/examples/math/__init__.py',
      'py/examples/math/sqrt.py', 'py/pyproject.toml',
      'r/DESCRIPTION', 'r/NAMESPACE', 'r/R/stats.R', 'r/inst/bricks/stats/median.R',
    ]);
    // A library the source doesn't hold is no part of it
    expect(await pick(SAMPLES_FILES, ['examples'])).not.toContain('r/DESCRIPTION');
  });

  it("finds them in the layout that follows format 3 too, named by settings.json, with pyenv.json's browser-exclude", async () => {
    const files = new Map<string, Uint8Array>([
      ['settings.json', encode(JSON.stringify({ format: 4, name: 'Samples', library: { python: 'examples', r: 'rexamples' } }))],
      ['pyenv.json', encode(JSON.stringify({ format: 4, browserExclude: ['feeds'] }))],
      ['logicbricks/python/examples/__init__.py', empty], ['logicbricks/python/examples/math/sqrt.py', encode(SQRT)],
      ['logicbricks/python/examples/feeds/yahoo.py', encode(SQRT)], ['logicbricks/python/examples/tests/test_sqrt.py', empty],
      ['logicbricks/r/rexamples/DESCRIPTION', encode('Package: rexamples\nVersion: 2.0.0\n')], ['logicbricks/r/rexamples/inst/bricks/stats/median.R', encode(MEDIAN)],
      ['dagboards/index.json', encode('{"samples": []}')], ['.dagboard/libraries/examples.json', encode('{}')], ['.dagboard/lock.json', encode('{}')],
    ]);
    expect(await pick(files, ['examples', 'rexamples'])).toEqual([
      '.dagboard/libraries/examples.json', 'dagboards/index.json', 'logicbricks/python/examples/__init__.py', 'logicbricks/python/examples/math/sqrt.py',
      'logicbricks/r/rexamples/DESCRIPTION', 'logicbricks/r/rexamples/inst/bricks/stats/median.R', 'pyenv.json', 'settings.json',
    ]);
  });

  it("says a brick its library leaves out of the browser is left out, not that the library is older", async () => {
    const files = new Map<string, Uint8Array>([
      ['settings.json', encode(JSON.stringify({ format: 4, name: 'Samples', library: { python: 'examples' } }))],
      ['pyenv.json', encode(JSON.stringify({ format: 4, browserExclude: ['feeds'] }))],
      ['logicbricks/python/examples/__init__.py', empty], ['logicbricks/python/examples/math/__init__.py', empty],
      ['logicbricks/python/examples/math/sqrt.py', encode(SQRT)], ['logicbricks/python/examples/feeds/__init__.py', empty],
      ['logicbricks/python/examples/feeds/yahoo.py', encode(SQRT)], ['dagboards/index.json', encode('{"samples": []}')],
      // The description leaves out the bricks the browser can't run, as the library's release writes it
      ['.dagboard/libraries/examples.json', encode(JSON.stringify(DESCRIPTIONS.examples))],
    ]);
    const given = repos();
    given['micro-quant/samples']!.commits[SAMPLES_AT] = { files };
    const w = await world({ given, pins: [PINS[0]!, { ...PINS[1]!, libraries: ['examples'] }], options: { missingBrickHint: 'Check for updates.' } });
    expect(await listFunctions(w.client)).toEqual(['brickutils/txt.upper', 'examples/math.sqrt']);
    const refused = (functionId: string) => errorOf(w.client.unary('mq.faasd.FunctionService/GetFunction', { functionId }));
    // No newer release brings it to the browser, so no update is offered
    expect(await refused('examples/feeds.yahoo')).toMatchObject({
      code: Code.NOT_FOUND,
      message: "`examples/feeds.yahoo` isn't in this app: the `examples` library leaves `feeds` out of the browser, since it can't run there. "
        + 'Use another brick, or write one that runs in the browser.',
    });
    expect(await refused('examples/math.none')).toMatchObject({
      code: Code.NOT_FOUND, message: "`examples/math.none` isn't in this app's `examples` library, which is older than this dagboard. Check for updates.",
    });
  });

  it('keeps the ids of the bricks in a repo laid out that way', async () => {
    const files = new Map<string, Uint8Array>([
      ['settings.json', encode(JSON.stringify({ format: 4, library: { python: 'brickutils' } }))],
      ['logicbricks/python/brickutils/__init__.py', empty], ['logicbricks/python/brickutils/txt/__init__.py', empty],
      ['logicbricks/python/brickutils/txt/upper.py', encode(UPPER)], ['.dagboard/libraries/brickutils.json', encode(JSON.stringify(DESCRIPTIONS.brickutils))],
    ]);
    const given = repos();
    given['micro-quant/brickutils']!.commits[BRICKUTILS_AT] = { files };
    const w = await world({ given });
    expect(await listFunctions(w.client)).toEqual(ALL_BRICKS);
    expect((await w.code.packages()).map(({ path }) => path)).toContain('brickutils/txt/upper.py');
  });
});

