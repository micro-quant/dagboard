// R bricks through the router, in the R pool's webR host, beside Pyodide's: code that isn't
// saved, described and run in R, a dagboard that wires a Python brick's DataFrame into an R brick
// and the R brick's data.frame into a Python brick, and the runtime lock of a bundle with an R
// brick, which pins R and its packages. The R pool starts its worker only when the first R brick
// runs. Then an R library of a default source, as the app runs it with default sources: its
// folder in the source's archive, with its library's file as the assets' build writes it, whose
// bricks list by `<library>/<module.path>` and run in the webR host from the archive's copy of the
// library, which Start gives in place of the one the host loads itself.

import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { create, toJson } from '@bufbuild/protobuf';
import { IDBFactory } from 'fake-indexeddb';
import { EXPORT_BUNDLE } from '@microquant/contracts/bundles';
import type { DagResultsJson } from '@microquant/contracts/shared/dag';
import type { DefaultSourcePin } from '@microquant/contracts/sources';
import { ComputeWorkerRequestSchema, FunctionResponseSchema } from '@microquant/contracts/shared/faasd';
import { R_DEPENDENCIES, R_VERSION } from '@microquant/webr-host/runtime';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ASSETS, pyodideMonoserver, type PyodideMonoserver } from '../../src/node/pyodide-monoserver.ts';
import { unzip, zip } from '../../src/bundles/files.ts';
import { LOCK, readLock } from '../../src/bundles/repo.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { arc, fn, t, v } from '../engine/builders.ts';

const PYTHON = { org: '_root', bucket: 'lib', name: 'pyodide' };
const R = { org: '_root', bucket: 'lib', name: 'r' };
const DATAFRAME = { dataframe: { arrays: [], colsIndex: [], rowsIndex: [] } };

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

const save = (name: string, code: string, runtimeEnvId: object) =>
  monoserver.client.unary('mq.faasd.FunctionService/SaveTmpFunction', { functionCode: { functionId: `_private/${name}`, code, runtimeEnvId } });

describe('R bricks', () => {
  it('start no webR until the first R brick runs, then describe and run code in R', async () => {
    expect(monoserver.rPool.describe()).toMatch(/^0 of 1 workers/);
    const functionId = '_private/scaled';
    const code = "#' Scales a number.\n#' @param x numeric The number\n#' @return numeric\nhandle <- function(x = 2) x * 1.5\n";
    await expect(monoserver.client.unary('mq.faasd.FunctionService/DescribeCode', { runtimeEnvId: R, functionId, code })).resolves.toMatchObject({
      inputs: [{ name: 'x', spec: { dataType: { scalar: 'FLOAT' } } }], outputs: [{ name: '', dataType: { scalar: 'FLOAT' } }], runtimeEnvId: R,
    });
    const inputs = { items: [{ name: 'x', value: v.float(4) }] };
    await expect(monoserver.client.unary('mq.faasd.FunctionService/ComputeCode', { runtimeEnvId: R, functionId, code, inputs })).resolves.toMatchObject({
      functionId, outputs: { items: [{ name: '', value: { scalar: { float: 6 } } }] },
    });
    expect(monoserver.rPool.describe()).toMatch(/^1 of 1 workers/);
  });

  it("wire a Python brick's DataFrame into an R brick, and the R brick's data.frame into a Python brick", async () => {
    await save('points', [
      'import pandas as pd', '', '', 'def handle(n: int) -> pd.DataFrame:',
      '    return pd.DataFrame({"x": [float(i) for i in range(n)], "y": [2.0 * i + 1 for i in range(n)]})', '',
    ].join('\n'), PYTHON);
    await save('fit', [
      "#' Fits y on x.", "#' @param points data.frame The points", "#' @return data.frame",
      'handle <- function(points) {', '  fit <- lm(y ~ x, points)',
      '  data.frame(term = names(coef(fit)), estimate = round(unname(coef(fit)), 6))', '}', '',
    ].join('\n'), R);
    await save('summary', [
      'import pandas as pd', '', '', 'def handle(fit: pd.DataFrame) -> str:',
      '    return ",".join(f"{term}={estimate:g}" for term, estimate in zip(fit["term"], fit["estimate"]))', '',
    ].join('\n'), PYTHON);
    const dag = {
      nodes: {
        1: fn('_private/points', { n: { type: t.int, fixture: v.int(4) } }, { '': DATAFRAME }),
        2: fn('_private/fit', { points: DATAFRAME }, { '': DATAFRAME }),
        3: fn('_private/summary', { fit: DATAFRAME }, { '': t.str }),
      },
      arcs: [arc(1, '', 2, 'points'), arc(2, '', 3, 'fit')],
    };
    const { results } = (await monoserver.client.unary('mq.dag.DagService/Compute', { dag })) as DagResultsJson;
    const byId = Object.fromEntries((results ?? []).map((r) => [r.id, r]));
    expect(byId[2]?.error).toBeUndefined();
    expect(byId[3]?.error).toBeUndefined();
    expect(byId[3]?.results?.items?.[0]?.value?.scalar).toEqual({ string: '(Intercept)=1,x=2' });
  });

  it('pin R and its packages in the runtime lock of a bundle with an R brick', async () => {
    const files = unzip((await monoserver.client.unary(EXPORT_BUNDLE, {})) as Uint8Array);
    const lock = readLock(files.get(LOCK)!);
    expect(lock.runtimes.find(({ id }) => id?.name === 'r')).toMatchObject({ language: 'r', languageVersion: R_VERSION, dependencies: R_DEPENDENCIES });
  });
});

const USERLIBS = fileURLToPath(new URL('../../../../userlibs/', import.meta.url));
const encode = (text: string) => new TextEncoder().encode(text);

// The R library rexamples' folder, at its path in the libraries' folders, with a brick and package
// code that only the archive's copy holds, and the library's file, from the assets, which the
// test builds first
const R_FOLDER = join(USERLIBS, 'examples', 'r');
const ARCHIVE = zip(new Map([
  ...(readdirSync(R_FOLDER, { recursive: true, withFileTypes: true }) as { name: string; parentPath: string; isFile(): boolean }[])
    .filter((entry) => entry.isFile())
    .map((entry) => [`examples/r/${relative(R_FOLDER, join(entry.parentPath, entry.name))}`, readFileSync(join(entry.parentPath, entry.name))] as const),
  ['examples/r/R/zz_archive.R', encode('archive_marker <- function() "from the archive"\n')],
  ['examples/r/inst/bricks/archive/marker.R', encode("#' Says which copy of its library runs\n#' @return character\nhandle <- function() archive_marker()\n")],
  ['.dagboard/libraries/rexamples.json', readFileSync(`${ASSETS}libraries/rexamples.json`)],
]));
const PIN: DefaultSourcePin = {
  name: 'examples', title: 'Samples', repo: 'github.com/micro-quant/samples', ref: 'library/v1.0.0', sha256: createHash('sha256').update(ARCHIVE).digest('hex'),
  url: 'https://app.example/default-sources/examples.zip', libraries: ['rexamples'],
};

describe("an R default source's bricks", () => {
  let defaults: PyodideMonoserver;
  let defaultsStore: ObjectStore;

  beforeAll(async () => {
    defaultsStore = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
    defaults = await pyodideMonoserver({
      store: defaultsStore, defaultSources: [PIN],
      defaultSourcesFetch: async (url) => (url === PIN.url ? new Response(ARCHIVE as Uint8Array<ArrayBuffer>) : new Response(null, { status: 404 })),
    });
  });

  afterAll(() => {
    defaults?.close();
    defaultsStore?.close();
  });

  it("list by `rexamples/<module.path>`, and compute in the webR host from the archive's copy of the library", async () => {
    const { items } = (await defaults.client.unary('mq.faasd.FunctionService/ListFunctions', { query: '^rexamples\\.', queryIsRegex: true })) as { items: Record<string, unknown> };
    expect(Object.keys(items)).toContain('rexamples/datasets.table');
    const computed = await defaults.client.unary('mq.faasd.FunctionService/Compute', {
      functionId: 'rexamples/datasets.table', inputs: { items: [{ name: 'name', value: v.str('sleep') }] },
    }) as { outputs?: { items?: { value?: { dataframe?: unknown } }[] } };
    expect(computed.outputs?.items?.[0]?.value?.dataframe).toBeDefined();
    // The worker attached the archive's copy, whose brick and package code the tree's copy doesn't have
    const request = create(ComputeWorkerRequestSchema, { request: { functionId: 'rexamples.archive.marker' } });
    const response = toJson(FunctionResponseSchema, await defaults.rPool.compute(request, new AbortController().signal));
    expect(response).toMatchObject({ outputs: { items: [{ value: { scalar: { string: 'from the archive' } } }] } });
  }, 180_000);
});
