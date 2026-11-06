// A library's bricks from the file the app's build writes: shapes.json is what
//   python -m bridge_core.library common/workers/py/tests/library --browser -o shapes.json
// writes for bridge-core's test library, which the app calls shapes and whose package is geo. The
// Pyodide host's assets list such files in libraries/index.json, and fetchLibraries reads them,
// trying a failed request again, as retryingFetch does for any file read once per page.

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { readFileSync } from 'node:fs';
import { create } from '@bufbuild/protobuf';
import { RuntimeEnvironmentIdSchema } from '@microquant/contracts/shared/runtime';
import { afterEach, describe, expect, it } from 'vitest';
import { fetchLibraries, FunctionRegistry, FunctionRegistryService, loadLibrary, retryingFetch, type LibraryFile } from '../../src/registry/index.ts';
import { PYODIDE_PYTHON, WEBR_R } from '../../src/runtimes.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { fakeFetch } from './fake-fetch.ts';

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

describe('the libraries in a folder', () => {
  const folder = 'https://app.test/pyodide/libraries/';

  it('are each file that index.json names, read from the folder', async () => {
    const asked: string[] = [];
    const other = { ...file, name: 'more', bricks: file.bricks.slice(1) };
    const fetch = fakeFetch({ [`${folder}index.json`]: ['shapes', 'more'], [`${folder}shapes.json`]: file, [`${folder}more.json`]: other }, asked);
    const bricks = await fetchLibraries(folder, PYODIDE, fetch);
    expect(asked).toEqual([`${folder}index.json`, `${folder}shapes.json`, `${folder}more.json`]);
    expect(bricks.map(({ library, path }) => `${library} ${path}`)).toEqual(['shapes flat.area', 'shapes volume', 'more volume']);
    expect(bricks.every(({ info }) => info.metadata?.runtimeEnvId?.name === 'pyodide')).toBe(true);
  });

  it("give an R library's bricks R's runtime, where its file says it's in R", async () => {
    const r = { ...file, name: 'rshapes', language: 'r' };
    const fetch = fakeFetch({ [`${folder}index.json`]: ['shapes', 'rshapes'], [`${folder}shapes.json`]: file, [`${folder}rshapes.json`]: r });
    const bricks = await fetchLibraries(folder, PYODIDE, fetch, { r: WEBR_R.id! });
    expect(bricks.map(({ library, info }) => `${library} ${info.metadata?.runtimeEnvId?.name}`)).toEqual(['shapes pyodide', 'shapes pyodide', 'rshapes r', 'rshapes r']);
    await expect(fetchLibraries(folder, PYODIDE, fetch)).rejects.toThrow('library rshapes is in r, which no runtime runs here');
  });

  it("are refused when a file can't be read or isn't one, naming it", async () => {
    await expect(fetchLibraries(folder, PYODIDE, fakeFetch({}))).rejects.toThrow(`could not read ${folder}index.json: 404 Not Found`);
    await expect(fetchLibraries(folder, PYODIDE, fakeFetch({ [`${folder}index.json`]: { shapes: true } })))
      .rejects.toThrow(`${folder}index.json isn't a list of library names`);
    await expect(fetchLibraries(folder, PYODIDE, fakeFetch({ [`${folder}index.json`]: ['shapes'] })))
      .rejects.toThrow(`could not read ${folder}shapes.json: 404 Not Found`);
    await expect(fetchLibraries(folder, PYODIDE, fakeFetch({ [`${folder}index.json`]: ['shapes'], [`${folder}shapes.json`]: { ...file, bricks: {} } })))
      .rejects.toThrow('library shapes has no bricks');
  });

  // A fetch of the files that fails each URL's first `failures[url]` requests as `fail` says
  const flaky = (failures: Record<string, number>, fail: () => Promise<Response>, asked: string[]) => {
    const files = fakeFetch({ [`${folder}index.json`]: ['shapes'], [`${folder}shapes.json`]: file });
    return async (url: string): Promise<Response> => {
      asked.push(url);
      if ((failures[url] ?? 0) > 0) {
        failures[url]!--;
        return fail();
      }
      return files(url);
    };
  };

  it("leave out the libraries skipped, whose files they don't read", async () => {
    const asked: string[] = [];
    const other = { ...file, name: 'more', bricks: file.bricks.slice(1) };
    const fetch = fakeFetch({ [`${folder}index.json`]: ['shapes', 'more'], [`${folder}shapes.json`]: file, [`${folder}more.json`]: other }, asked);
    const bricks = await fetchLibraries(folder, PYODIDE, fetch, {}, [], new Set(['shapes']));
    expect(bricks.map(({ library, path }) => `${library} ${path}`)).toEqual(['more volume']);
    expect(asked).toEqual([`${folder}index.json`, `${folder}more.json`]);
  });

  it('try a file again whose request failed, or whose server failed, after each pause', async () => {
    const asked: string[] = [];
    const dropped = flaky({ [`${folder}shapes.json`]: 2 }, () => Promise.reject(new TypeError('Failed to fetch')), asked);
    expect((await fetchLibraries(folder, PYODIDE, dropped, {}, [0, 0])).map(({ path }) => path)).toEqual(['flat.area', 'volume']);
    expect(asked).toEqual([`${folder}index.json`, ...Array<string>(3).fill(`${folder}shapes.json`)]);

    const unavailable = flaky({ [`${folder}index.json`]: 1 }, async () => new Response('', { status: 503, statusText: 'Service Unavailable' }), []);
    expect(await fetchLibraries(folder, PYODIDE, unavailable, {}, [0])).toHaveLength(2);
  });

  it('give up once the pauses are used up, and never try again a file that isn\'t there or isn\'t JSON', async () => {
    const asked: string[] = [];
    const dropped = flaky({ [`${folder}shapes.json`]: 3 }, () => Promise.reject(new TypeError('Failed to fetch')), asked);
    await expect(fetchLibraries(folder, PYODIDE, dropped, {}, [0, 0])).rejects.toThrow('Failed to fetch');
    expect(asked.filter((url) => url.endsWith('shapes.json'))).toHaveLength(3);

    const notFound: string[] = [];
    const none = async (url: string) => {
      notFound.push(url);
      return new Response('', { status: 404, statusText: 'Not Found' });
    };
    await expect(fetchLibraries(folder, PYODIDE, none, {}, [0, 0])).rejects.toThrow(`could not read ${folder}index.json: 404 Not Found`);
    expect(notFound).toHaveLength(1);
    const html: string[] = [];
    const page = async (url: string) => {
      html.push(url);
      return new Response('<!doctype html>', { status: 200 });
    };
    await expect(fetchLibraries(folder, PYODIDE, page, {}, [0, 0])).rejects.toThrow(`${folder}index.json isn't JSON`);
    expect(html).toHaveLength(1);
  });
});

describe('a fetch tried again', () => {
  it('tries a request that failed, or whose server failed, after each pause, and gives the last answer or failure', async () => {
    const asked: string[] = [];
    const answers: (() => Promise<Response>)[] = [
      () => Promise.reject(new TypeError('Failed to fetch')), async () => new Response('', { status: 503 }), async () => new Response('ok'),
    ];
    const fetch = retryingFetch(async (url) => {
      asked.push(url);
      return answers.shift()!();
    }, [0, 0]);
    expect(await (await fetch('https://app.test/a.zip')).text()).toBe('ok');
    expect(asked).toHaveLength(3);

    const failing = (answer: () => Promise<Response>) => {
      const calls: string[] = [];
      return {
        calls,
        fetch: retryingFetch(async (url) => {
          calls.push(url);
          return answer();
        }, [0, 0]),
      };
    };
    const unavailable = failing(async () => new Response('', { status: 503 }));
    expect((await unavailable.fetch('https://app.test/a.zip')).status).toBe(503);
    expect(unavailable.calls).toHaveLength(3);
    const dropped = failing(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(dropped.fetch('https://app.test/a.zip')).rejects.toThrow('Failed to fetch');
    expect(dropped.calls).toHaveLength(3);
    // Another try wouldn't find it
    const missing = failing(async () => new Response('', { status: 404 }));
    expect((await missing.fetch('https://app.test/a.zip')).status).toBe(404);
    expect(missing.calls).toHaveLength(1);
  });
});
