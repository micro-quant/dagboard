// A library's bricks from the file bridge-core writes: shapes.json is what
//   python -m bridge_core.library common/workers/py/tests/library --browser -o shapes.json
// writes for bridge-core's test library, which the app calls shapes and whose package is geo. A
// library's repo keeps such a file at each release tag, which the default sources read.

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { readFileSync } from 'node:fs';
import { create } from '@bufbuild/protobuf';
import { RuntimeEnvironmentIdSchema } from '@microquant/contracts/shared/runtime';
import { afterEach, describe, expect, it } from 'vitest';
import { FunctionRegistry, FunctionRegistryService, loadLibrary, loadLibraryFile, type LibraryFile } from '../../src/registry/index.ts';
import { PYODIDE_PYTHON, WEBR_R } from '../../src/runtimes.ts';
import { ObjectStore } from '../../src/store/index.ts';

const file = JSON.parse(readFileSync(new URL('./shapes.json', import.meta.url), 'utf8')) as LibraryFile;
const source = (path: string) => readFileSync(new URL(`../../../../common/workers/py/tests/library/geo/${path}`, import.meta.url), 'utf8');
const PYODIDE = PYODIDE_PYTHON.id!;

const stores: ObjectStore[] = [];
afterEach(() => stores.splice(0).forEach((store) => store.close()));

function registry() {
  const store = new ObjectStore({ indexedDB: new IDBFactory(), name: 'test', persist: async () => true });
  stores.push(store);
  const extractor = { extractMetadata: () => Promise.reject(new Error('no runtime host')) };
  return new FunctionRegistry({ store, extractor, library: loadLibrary(file, PYODIDE) });
}

describe('a library file', () => {
  it('gives the bricks the browser keeps, with the library\'s name, its package and the runtime given', () => {
    const bricks = loadLibrary(file, PYODIDE);
    expect(bricks.map(({ library, package: pkg, path }) => [library, pkg, path])).toEqual([['shapes', 'geo', 'flat.area'], ['shapes', 'geo', 'volume']]);
    expect(bricks.every(({ info }) => info.metadata?.runtimeEnvId?.name === 'pyodide')).toBe(true);
    // bridge-core wrote it from the test library as it is
    expect(bricks.map(({ info }) => info.code)).toEqual([source('flat/area.py'), source('volume.py')]);
  });

  it('is listed, fetched and queried as _root.lib/<library>/<module.path>', async () => {
    const methods = new FunctionRegistryService(registry()).methods();
    const listed = await methods['mq.faasd.FunctionService/ListFunctions']({ query: '^shapes\\.', queryIsRegex: true }) as { items: Record<string, unknown> };
    expect(Object.keys(listed.items).sort()).toEqual(['_root.lib/shapes/flat.area', '_root.lib/shapes/volume']);
    const volume = await methods['mq.faasd.FunctionService/GetFunction']({ functionId: '_root.lib/shapes/volume' });
    expect(volume).toMatchObject({
      code: source('volume.py'),
      metadata: {
        doc: 'The volume of a box, w by h by d.',
        inputs: [{ name: 'w', spec: { fixture: { scalar: { float: 2 } } } }, { name: 'h', spec: { fixture: { scalar: { float: 3.5 } } } }, { name: 'd' }],
        runtimeEnvId: { org: '_root', bucket: 'lib', name: 'pyodide' },
      },
    });
    // By the name the app shows, the library's and not the package's
    const byName = await methods['mq.faasd.FunctionService/ListFunctions']({ query: 'shapes.flat.area', queryIsRegex: false }) as { items: object };
    expect(Object.keys(byName.items)).toEqual(['_root.lib/shapes/flat.area']);
    const byPackage = await methods['mq.faasd.FunctionService/ListFunctions']({ query: 'geo.flat.area', queryIsRegex: false }) as { items: object };
    expect(byPackage.items).toEqual({});
  });

  it('keeps no runtime of its own', () => {
    const other = create(RuntimeEnvironmentIdSchema, { org: '_root', bucket: 'lib', name: 'cpython' });
    expect(loadLibrary(file, other)[0].info.metadata?.runtimeEnvId).toEqual(other);
  });

  it('is refused when it isn\'t one, naming what\'s wrong', () => {
    expect(() => loadLibrary({ ...file, name: undefined }, PYODIDE)).toThrow('a library file needs a name');
    expect(() => loadLibrary({ ...file, name: 'a/b' }, PYODIDE)).toThrow("library a/b: a library's name has no / or .");
    expect(() => loadLibrary({ ...file, bricks: {} }, PYODIDE)).toThrow('library shapes has no bricks');
    expect(() => loadLibrary({ ...file, bricks: [{ path: 'x/y', info: {} }] }, PYODIDE)).toThrow('library shapes: "x/y" isn\'t a module path');
    expect(() => loadLibrary({ ...file, bricks: [{ path: 'x', info: { cod: '' } }] }, PYODIDE)).toThrow(/^library shapes: x isn't a FunctionInfo: /);
    expect(() => loadLibrary({ ...file, bricks: [{ path: 'x', info: { code: '' } }] }, PYODIDE)).toThrow('library shapes: x has no metadata');
  });
});

describe("a library file's bricks", () => {
  it("give an R library's bricks R's runtime, where its file says it's in R", () => {
    const r = { ...file, name: 'rshapes', language: 'r' };
    const bricks = [...loadLibraryFile(file, PYODIDE, { r: WEBR_R.id! }), ...loadLibraryFile(r, PYODIDE, { r: WEBR_R.id! })];
    expect(bricks.map(({ library, info }) => `${library} ${info.metadata?.runtimeEnvId?.name}`)).toEqual(['shapes pyodide', 'shapes pyodide', 'rshapes r', 'rshapes r']);
    expect(() => loadLibraryFile(r, PYODIDE)).toThrow('library rshapes is in r, which no runtime runs here');
  });
});
