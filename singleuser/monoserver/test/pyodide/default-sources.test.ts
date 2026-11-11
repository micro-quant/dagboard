// A default source's sample on Pyodide, as the app runs it with default sources: the samples'
// folder as an archive of the libraries' layout, with its libraries' files as the assets' build
// writes them, which the monoserver reads at its pin, and a Python sample of it, opened in its
// source, whose library bricks, listed from the archive, compute from the archive's package,
// with its widgets' default values, with no node failing, and with the assets' wheel of the
// library never loaded.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { create } from '@bufbuild/protobuf';
import { join } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import type { JsonObject } from '@bufbuild/protobuf';
import type { DagResultsJson } from '@microquant/contracts/shared/dag';
import type { DefaultSourcePin, ListSourcesResponse } from '@microquant/contracts/sources';
import { ComputeTmpFnRequestSchema } from '@microquant/contracts/shared/faasd';
import { releasedLibraries, releasedSamples, rLibraryFolder } from '@microquant/pyodide-host/library';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { zip } from '../../src/bundles/files.ts';
import { ASSETS, pyodideMonoserver, type PyodideMonoserver } from '../../src/node/pyodide-monoserver.ts';
import { ObjectStore } from '../../src/store/index.ts';

// The default library's samples, and the folder of its Python library examples
const SAMPLES = releasedSamples();
const EXAMPLES = releasedLibraries().find(({ name }) => name === 'examples')!.source;
// A sample whose bricks need no network: its prices are a random walk of the symbol and the day
const SAMPLE = 'Prices and indicators';

// The files under a folder, by their paths from it, under `to`, without tools' files
function filesOf(folder: string, to: string): [string, Uint8Array][] {
  return readdirSync(folder).sort().filter((name) => !name.startsWith('.') && name !== '__pycache__').flatMap((name) => {
    const path = join(folder, name);
    return statSync(path).isDirectory() ? filesOf(path, `${to}/${name}`) : [[`${to}/${name}`, readFileSync(path)] as [string, Uint8Array]];
  });
}

// The samples' dagboards, the examples library's pyproject.toml and package and the R library
// rexamples' folder, at their paths in the libraries' folders, and the libraries' files, from the
// assets, which the test builds first
const ARCHIVE = zip(new Map([
  ...readdirSync(join(SAMPLES, 'dagboards')).map((name) => [`dagboards/${name}`, readFileSync(join(SAMPLES, 'dagboards', name))] as const),
  ['examples/py/pyproject.toml', readFileSync(join(EXAMPLES, 'pyproject.toml'))],
  ...filesOf(join(EXAMPLES, 'examples'), 'examples/py/examples'),
  ...filesOf(rLibraryFolder('rexamples'), 'examples/r'),
  ...['examples', 'rexamples'].map((name) => [`.dagboard/libraries/${name}.json`, readFileSync(`${ASSETS}libraries/${name}.json`)] as const),
]));
const PIN: DefaultSourcePin = {
  name: 'examples', title: 'Samples', repo: 'github.com/micro-quant/samples', ref: 'library/v1.0.0', sha256: createHash('sha256').update(ARCHIVE).digest('hex'),
  url: 'https://app.example/default-sources/examples.zip', libraries: ['examples', 'rexamples'],
};

let monoserver: PyodideMonoserver;
let store: ObjectStore;

beforeAll(async () => {
  store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
  monoserver = await pyodideMonoserver({
    store, defaultSources: [PIN], defaultSourcesFetch: async (url) => (url === PIN.url ? new Response(ARCHIVE as Uint8Array<ArrayBuffer>) : new Response(null, { status: 404 })),
  });
});

afterAll(() => {
  monoserver?.close();
  store?.close();
});

describe("a default source's sample on Pyodide", () => {
  it("lists in its source, opens there, and computes with no node failing, from the archive's package rather than the assets' wheel", async () => {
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
