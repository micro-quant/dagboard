// A git library's bricks on Pyodide: one dagboard that uses a brick of one library at
// two commits, each of which runs its own commit's code, in a Pyodide host of its own, a brick that
// imports a helper of its own library, at two commits whose helpers differ, and a brick
// that imports another brick library, refused before it runs. The library is a repo on a fake of
// GitHub's API and raw files, whose bricks' metadata the repo keeps, so a source's host starts only
// when one of its bricks runs.

// The store lists objects with the global IDBKeyRange, as a browser has it
import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { create } from '@bufbuild/protobuf';
import { RuntimeEnvironmentIdSchema } from '@microquant/contracts/shared/runtime';
import { SOURCES_ADD, SOURCES_APPLY_UPDATE } from '@microquant/contracts/sources';
import type { DagResultsJson } from '@microquant/contracts/shared/dag';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Fetch, HostRoots } from '../../src/bundles/git-hosts.ts';
import { metadataFile, pyprojectText } from '../../src/bundles/repo.ts';
import { pyodideMonoserver, type PyodideMonoserver } from '../../src/node/pyodide-monoserver.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { brickMeta, fn, t, v } from '../engine/builders.ts';

const NAMESPACE = 'github.com/acme/rates';
const FIRST = 'a'.repeat(40);
const SECOND = 'b'.repeat(40);

// fx.convert doubles at the first commit, and triples at the second; fx.mixed imports the browser workspace's library
const CONVERT = 'def handle(x: float) -> float:\n    return x * 2\n';
const CONVERT_2 = 'import math\n\n\ndef handle(x: float) -> float:\n    return math.fsum([x, x, x])\n';
const MIXED = 'from workspace.helpers import scale\n\n\ndef handle(x: float) -> float:\n    return scale(x)\n';
// fx.own adds one to its library's fx.helpers.scale, which doubles at the first commit, and
// triples at the second with numpy, a package that only the helper imports
const OWN = 'from rates.fx.helpers import scale\n\n\ndef handle(x: float) -> float:\n    return scale(x) + 1\n';
const HELPERS = 'def scale(x):\n    return x * 2\n';
const HELPERS_2 = 'import numpy as np\n\n\ndef scale(x):\n    return float(np.multiply(x, 3))\n';

const encode = (text: string) => new TextEncoder().encode(text);
const PYODIDE = create(RuntimeEnvironmentIdSchema, { org: '_root', bucket: 'lib', name: 'pyodide' });
const kept = (code: string) => metadataFile(code, { ...brickMeta({ x: t.float }, { '': t.float }), runtimeEnvId: PYODIDE });

const files = async (convert: string, helpers: string) => new Map([
  ['pyproject.toml', encode(pyprojectText('rates'))],
  ['rates/fx/convert.py', encode(convert)], ['.dagboard/bricks/fx/convert.json', await kept(convert)],
  ['rates/fx/mixed.py', encode(MIXED)], ['.dagboard/bricks/fx/mixed.json', await kept(MIXED)],
  ['rates/fx/own.py', encode(OWN)], ['.dagboard/bricks/fx/own.json', await kept(OWN)], ['rates/fx/helpers.py', encode(helpers)],
]);
const COMMITS: Record<string, Map<string, Uint8Array>> = { [FIRST]: await files(CONVERT, HELPERS), [SECOND]: await files(CONVERT_2, HELPERS_2) };

const ROOTS: HostRoots = { githubApi: 'https://api.github.test', githubRaw: 'https://raw.github.test', gitlabApi: 'https://gitlab.test/api/v4' };
const API = `${ROOTS.githubApi}/repos/Acme/Rates`;
const blobSha = (bytes: Uint8Array) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

// GitHub's API and raw files for Acme/Rates, whose main branch is at `branches.main`
const branches = { main: FIRST };
const fetch: Fetch = async (url) => {
  const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
  if (url === API) {
    return json({ default_branch: 'main' });
  }
  if (url.startsWith(`${API}/commits/`)) {
    const ref = decodeURIComponent(url.slice(`${API}/commits/`.length));
    const commit = ref === 'main' ? branches.main : ref in COMMITS ? ref : undefined;
    return commit === undefined ? new Response('{"message":"No commit found for SHA"}', { status: 422 }) : new Response(commit);
  }
  if (url === `${API}/compare/${FIRST}...${SECOND}`) {
    return json({ commits: [{ commit: { message: 'Triple' } }] });
  }
  for (const [commit, tree] of Object.entries(COMMITS)) {
    if (url === `${API}/git/trees/${commit}?recursive=1`) {
      return json({ truncated: false, tree: [...tree].map(([path, bytes]) => ({ path, type: 'blob', size: bytes.length, mode: '100644', sha: blobSha(bytes) })) });
    }
    const raw = `${ROOTS.githubRaw}/Acme/Rates/${commit}/`;
    const bytes = url.startsWith(raw) ? tree.get(url.slice(raw.length)) : undefined;
    if (bytes !== undefined) {
      return new Response(bytes.slice(), { headers: { 'Content-Length': String(bytes.length) } });
    }
  }
  return new Response('{"message":"Not Found"}', { status: 404 });
};

let monoserver: PyodideMonoserver;
let store: ObjectStore;

beforeAll(async () => {
  store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
  monoserver = await pyodideMonoserver({ store, git: { fetch, roots: ROOTS } });
});

afterAll(() => {
  monoserver?.close();
  store?.close();
});

const bucket = { org: '_root', name: '_private', objectType: 'mq.dagboard.Dagboard' };
const node = (functionId: string, x: number) => fn(functionId, { x: { type: t.float, fixture: v.float(x) } }, { '': t.float });

// Each node's first output, or its error
const compute = async (dag: object) => {
  const { results } = (await monoserver.client.unary('mq.dag.DagService/Compute', { dag })) as DagResultsJson;
  return Object.fromEntries((results ?? []).map((r) => [r.id, r.error?.message ?? r.results?.items?.[0]?.value?.scalar]));
};

describe("a git library's bricks on Pyodide", () => {
  it('compute one dagboard with a brick at two commits of its library, each with its own code', async () => {
    await monoserver.client.unary(SOURCES_ADD, { kind: 'git', repo: 'https://github.com/Acme/Rates' });
    // Saving a dagboard that uses the source's brick pins it to the commit the source is at
    const dagboard = (...nodes: object[]) => ({ '@type': 'mq.dagboard.Dagboard', dag: { nodes: Object.fromEntries(nodes.map((n, i) => [i + 1, n])) }, tabs: [{ name: 'Main' }] });
    await monoserver.client.unary('mq.object_store.SimpleObjectStore/PutObject', { bucket, objectId: 'Pricing', object: dagboard(node(`${NAMESPACE}/fx.convert`, 5)) });
    branches.main = SECOND;
    await monoserver.client.unary(SOURCES_APPLY_UPDATE, { namespace: NAMESPACE, version: SECOND });
    // Then the newer commit's brick beside it, picked by its reference, as Replace brick… picks a
    // version: a brick added by the source's name takes the commit the dagboard runs already
    await monoserver.client.unary('mq.object_store.SimpleObjectStore/PutObject', {
      bucket, objectId: 'Pricing', object: dagboard(node(`${NAMESPACE}@${FIRST}/fx.convert`, 5), node(`${NAMESPACE}@${SECOND}/fx.convert`, 5)),
    });
    const { object } = (await monoserver.client.unary('mq.object_store.SimpleObjectStore/GetObject', { objectRef: { bucket, ref: { objectId: 'Pricing' } } })) as {
      object: { dag: { nodes: Record<string, { function: { functionId: string } }> } };
    };
    expect(Object.values(object.dag.nodes).map((n) => n.function.functionId)).toEqual([`${NAMESPACE}@${FIRST}/fx.convert`, `${NAMESPACE}@${SECOND}/fx.convert`]);
    expect(await compute(object.dag)).toEqual({ 1: { float: 10 }, 2: { float: 15 } });
  });

  it("compute a brick that imports its own library's helper, at two commits, each with its own helper", async () => {
    expect(await compute({ nodes: { 1: node(`${NAMESPACE}@${FIRST}/fx.own`, 5), 2: node(`${NAMESPACE}@${SECOND}/fx.own`, 5), 3: node(`${NAMESPACE}/fx.own`, 1) } }))
      .toEqual({ 1: { float: 11 }, 2: { float: 16 }, 3: { float: 4 } });
  });

  it('refuse a brick that imports another brick library, before it runs', async () => {
    expect(await compute({ nodes: { 1: node(`${NAMESPACE}/fx.mixed`, 1) } })).toEqual({
      1: expect.stringContaining(`${NAMESPACE}/fx.mixed imports workspace.helpers, of the brick library workspace: a git library's brick imports only its own library, rates`),
    });
  });
});
