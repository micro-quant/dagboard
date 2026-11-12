// The default sources on Pyodide, as the app runs them: brickutils' and the samples' repos, at
// the release tag default-sources.json names, on a fake GitHub that serves the libraries' frozen
// copy in this tree laid out as their repos are, which a new workspace starts with. Every brick of
// both Python libraries is described by the assets' files of them, which the assets' build wrote
// from the same copy, so the ids and metadata are the release's; and a Python sample, opened in its
// source, computes from the commit's packages, with its widgets' default values, with no node
// failing, and with the assets' wheel of the library never loaded.

import 'fake-indexeddb/auto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { create } from '@bufbuild/protobuf';
import { join } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import type { JsonObject } from '@bufbuild/protobuf';
import type { DagResultsJson } from '@microquant/contracts/shared/dag';
import type { ListSourcesResponse } from '@microquant/contracts/sources';
import { ComputeTmpFnRequestSchema } from '@microquant/contracts/shared/faasd';
import { readPins, releasedLibraries, releasedSamples, rLibraryFolder } from '@microquant/pyodide-host/library';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ASSETS, pyodideMonoserver, type PyodideMonoserver } from '../../src/node/pyodide-monoserver.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { commitOf, fakeGitHub } from '../sources/fake-github.ts';

// The default library's samples, and the folders of its Python libraries
const SAMPLES = releasedSamples();
const folderOf = (name: string) => releasedLibraries().find((library) => library.name === name)!.source;
// A sample whose bricks need no network: its prices are a random walk of the symbol and the day
const SAMPLE = 'Prices and indicators';

// The files under a folder, by their paths from it, under `to`, without tools' files
function filesOf(folder: string, to: string): [string, Uint8Array][] {
  return readdirSync(folder).sort().filter((name) => !name.startsWith('.') && name !== '__pycache__' && !name.endsWith('.egg-info')).flatMap((name) => {
    const path = join(folder, name);
    const at = to === '' ? name : `${to}/${name}`;
    return statSync(path).isDirectory() ? filesOf(path, at) : [[at, readFileSync(path)] as [string, Uint8Array]];
  });
}

// The default sources as default-sources.json names them, and their repos at those tags
const PINS = readPins().map(({ name, title, repo, ref, libraries }) => ({ name, title, repo, ref, libraries }));
const tagOf = (name: string) => PINS.find((pin) => pin.name === name)!.ref;
const BRICKUTILS = commitOf('brickutils');
const SAMPLES_COMMIT = commitOf('samples');
const github = fakeGitHub({
  'micro-quant/brickutils': { commits: { [BRICKUTILS]: { files: new Map(filesOf(folderOf('brickutils'), '')) } }, tags: { [tagOf('brickutils')]: BRICKUTILS } },
  'micro-quant/samples': {
    commits: {
      [SAMPLES_COMMIT]: {
        files: new Map([
          ...filesOf(folderOf('examples'), 'py'), ...filesOf(rLibraryFolder('rexamples'), 'r'), ...filesOf(join(SAMPLES, 'dagboards'), 'dagboards'),
        ]),
      },
    },
    tags: { [tagOf('examples')]: SAMPLES_COMMIT },
  },
});

let monoserver: PyodideMonoserver;
let store: ObjectStore;

beforeAll(async () => {
  store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
  monoserver = await pyodideMonoserver({ store, defaultSources: PINS, git: github.git });
});

afterAll(() => {
  monoserver?.close();
  store?.close();
});

describe('the default sources on Pyodide', () => {
  it("list every brick of their libraries, with the metadata the assets' files give, and no source says it can't describe one", async () => {
    const { sources } = (await monoserver.client.unary('singleuser.Sources/List', {})) as ListSourcesResponse;
    expect(sources.filter((source) => source.default === true).map(({ namespace, status }) => [namespace, status.version, status.error]))
      .toEqual([['brickutils', BRICKUTILS, undefined], ['examples', SAMPLES_COMMIT, undefined]]);
    const { items } = (await monoserver.client.unary('mq.faasd.FunctionService/ListFunctions', { query: '.*', queryIsRegex: true })) as { items: object };
    const ids = Object.keys(items);
    for (const name of ['brickutils', 'examples']) {
      const described = (JSON.parse(readFileSync(`${ASSETS}libraries/${name}.json`, 'utf8')) as { bricks: { path: string }[] }).bricks.map(({ path }) => `${name}/${path}`);
      expect(ids.filter((id) => id.startsWith(`${name}/`)).sort(), name).toEqual(described.sort());
    }
    expect(ids.some((id) => id.startsWith('rexamples/'))).toBe(true);
  }, 180_000);

  it("list in their source, open there, and compute with no node failing, from the commit's package rather than the assets' wheel", async () => {
    const { sources } = (await monoserver.client.unary('singleuser.Sources/List', {})) as ListSourcesResponse;
    expect(sources.find(({ namespace }) => namespace === 'examples')?.samples?.map(({ id }) => id)).toContain(SAMPLE);
    const { object } = (await monoserver.client.unary('mq.object_store.SimpleObjectStore/GetObject', {
      objectRef: { bucket: { org: '_root', name: 'examples', objectType: 'mq.dagboard.Dagboard' }, ref: { objectId: SAMPLE } },
    })) as { object: JsonObject };
    // With its widgets' default values, as the app's page computes it
    const { results = [] } = (await monoserver.client.unary('mq.dag.DagService/Compute', { dag: object.dag, outputFixtures: object.defaultValues ?? {} })) as DagResultsJson;
    expect(results.length).toBeGreaterThan(0);
    expect(results.filter(({ error }) => error !== undefined).map(({ id, error }) => `${id}: ${error?.code} ${error?.message}`)).toEqual([]);
    // In the pool's worker, which ran the sample: examples imports from Start's packages, and its wheel isn't installed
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
});
