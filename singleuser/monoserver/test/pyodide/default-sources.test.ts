// The default sources on Pyodide, as the app runs them: brickutils' and the samples' repos, at
// the release tag default-sources.json names, on the Node harness's fake GitHub, which serves the
// default library's release laid out as their repos are, with each Python library's description
// (src/node/default-repos.ts), and which a new workspace starts with. Every brick each description
// lists is listed, so the ids and metadata are the release's; a Python sample, opened in its
// source, computes from the commit's packages, with its widgets' default values, with no node
// failing, with no wheel of the library in the worker; search_functions, as an MCP app runs it,
// finds a brick of each library by its name; and list_functions, as an MCP app runs it, names
// every brick, in an answer short enough for an AI client to show the model whole.

import 'fake-indexeddb/auto';
import { create } from '@bufbuild/protobuf';
import { IDBFactory } from 'fake-indexeddb';
import type { JsonObject } from '@bufbuild/protobuf';
import type { DagResultsJson } from '@microquant/contracts/shared/dag';
import { RUN_OPERATION, type RunOperationResult } from '@microquant/contracts/mcp-app';
import type { ListSourcesResponse } from '@microquant/contracts/sources';
import { ComputeTmpFnRequestSchema } from '@microquant/contracts/shared/faasd';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultRepos, pyodideMonoserver, type PyodideMonoserver } from '../../src/node/pyodide-monoserver.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { commitOf } from '../sources/fake-github.ts';

// A sample whose bricks need no network: its prices are a random walk of the symbol and the day
const SAMPLE = 'Prices and indicators';
// The commit each repo's tag names on the fake GitHub
const commitAt = (name: string) => {
  const pin = defaultRepos().pins.find((own) => own.name === name)!;
  return commitOf(`${pin.repo}@${pin.ref}`);
};

let monoserver: PyodideMonoserver;
let store: ObjectStore;

beforeAll(async () => {
  store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
  monoserver = await pyodideMonoserver({ store });
});

afterAll(() => {
  monoserver?.close();
  store?.close();
});

describe('the default sources on Pyodide', () => {
  it("list every brick their repos' descriptions list, and no source says it can't describe one", async () => {
    const { sources } = (await monoserver.client.unary('singleuser.Sources/List', {})) as ListSourcesResponse;
    expect(sources.filter((source) => source.default === true).map(({ namespace, status }) => [namespace, status.version, status.error]))
      .toEqual([['brickutils', commitAt('brickutils'), undefined], ['examples', commitAt('examples'), undefined]]);
    const { items } = (await monoserver.client.unary('mq.faasd.FunctionService/ListFunctions', { query: '.*', queryIsRegex: true })) as { items: object };
    const ids = Object.keys(items);
    for (const { name, bricks } of defaultRepos().libraries) {
      expect(ids.filter((id) => id.startsWith(`${name}/`)).sort(), name).toEqual(bricks.map(({ path }) => `${name}/${path}`).sort());
    }
    expect(defaultRepos().libraries.map(({ name }) => name).sort()).toEqual(['brickutils', 'examples', 'rexamples']);
    expect(ids.some((id) => id.startsWith('rexamples/'))).toBe(true);
  }, 180_000);

  it("list in their source, open there, and compute with no node failing, from the commit's package", async () => {
    const { sources } = (await monoserver.client.unary('singleuser.Sources/List', {})) as ListSourcesResponse;
    expect(sources.find(({ namespace }) => namespace === 'examples')?.samples?.map(({ id }) => id)).toContain(SAMPLE);
    const { object } = (await monoserver.client.unary('mq.object_store.SimpleObjectStore/GetObject', {
      objectRef: { bucket: { org: '_root', name: 'examples', objectType: 'mq.dagboard.Dagboard' }, ref: { objectId: SAMPLE } },
    })) as { object: JsonObject };
    // With its widgets' default values, as the app's page computes it
    const { results = [] } = (await monoserver.client.unary('mq.dag.DagService/Compute', { dag: object.dag, outputFixtures: object.defaultValues ?? {} })) as DagResultsJson;
    expect(results.length).toBeGreaterThan(0);
    expect(results.filter(({ error }) => error !== undefined).map(({ id, error }) => `${id}: ${error?.code} ${error?.message}`)).toEqual([]);
    // In the pool's worker, which ran the sample: examples imports from Start's packages, and no wheel of it is installed
    const code = `from importlib.metadata import distributions
import examples


def handle() -> str:
    names = sorted(d.metadata["Name"] for d in distributions())
    return " ".join([examples.__file__, *names])
`;
    const response = await monoserver.pool.computeTmpFn(create(ComputeTmpFnRequestSchema, { code, functionName: 'handle' }), new AbortController().signal);
    expect(response.union.case).toBe('outputs');
    const found = JSON.stringify(response.union.value);
    expect(found).toContain('/mq/packages/examples/__init__.py');
    expect(found).not.toContain('microquant-examples');
  }, 180_000);

  it("find each library's bricks with search_functions over MCP, by name, the R library's among them", async () => {
    for (const { name, bricks } of defaultRepos().libraries) {
      const { path } = bricks[0]!;
      const { output, isError } = (await monoserver.client.unary(RUN_OPERATION, { name: 'search_functions', arguments: { query: path } })) as RunOperationResult;
      expect(isError, name).toBe(false);
      expect(Object.keys((JSON.parse(output) as { items: object }).items), name).toContain(`${name}/${path}`);
    }
  }, 180_000);

  it('list every brick of each library by name with list_functions over MCP, as whole JSON in under 40,000 characters', async () => {
    const { output, isError } = (await monoserver.client.unary(RUN_OPERATION, { name: 'list_functions', arguments: {} })) as RunOperationResult;
    expect(isError).toBe(false);
    // Well under the 100,000 characters past which the app cuts an answer for the model
    expect(output.length).toBeLessThan(40_000);
    // Each brick in brief, or where that list would be too long, each brick's name under its library
    const { items, libraries, note } = JSON.parse(output) as { items?: object; libraries?: Record<string, string[]>; note: string };
    const names = items === undefined ? Object.values(libraries ?? {}).flat() : Object.keys(items);
    for (const { name, bricks } of defaultRepos().libraries) {
      expect(names.filter((id) => id.startsWith(`${name}/`)).sort(), name).toEqual(bricks.map(({ path }) => `${name}/${path}`).sort());
    }
    expect(note).toContain('get_function');
  }, 180_000);
});
