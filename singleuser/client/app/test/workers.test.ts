// The app's runtime workers: it starts Pyodide hosts and webR hosts for the
// runtimes that the monoserver's catalogue lists, which are those its pools ask for, and hears when one has loaded
// Pyodide. A host it prestarts goes to the pool's first ask, and the pages that prestart
// one are those that run bricks, outside WebKit. A browser that runs no WebAssembly gets no host:
// each ask fails with what's missing, and the window says so.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { createRouter } from '@microquant/monoserver/router';
import { ObjectStore } from '@microquant/monoserver/store';
import { PRESTART, PYODIDE_LOADED } from '@microquant/pyodide-host/assets';
import { expect, it, vi } from 'vitest';
import { pyodideAssets } from '../src/pyodide-assets.ts';
import { NO_WEBASSEMBLY, showWebAssemblyNotice } from '../src/webassembly-notice.tsx';
import { prestartPays, prestartPyodide, pyodideLoaded, PYODIDE_RUNTIME, R_RUNTIME, runsBricks, RUNTIMES, runsWebAssembly } from '../src/workers.ts';

vi.mock('../src/webassembly-notice.tsx', async (actual) => ({
  ...(await actual<typeof import('../src/webassembly-notice.tsx')>()),
  showWebAssemblyNotice: vi.fn(async () => {}),
}));

it("starts hosts for each of the monoserver's runtimes, Pyodide's and webR's", async () => {
  const store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
  const router = createRouter({ store });
  const { ids } = (await router.unary('mq.cluster_interface.ClusterInterfaceService/ListRuntimeEnvironments', { org: '*', bucket: '*', name: '*' }, {
    metadata: {}, signal: new AbortController().signal,
  })) as { ids: { org: string; bucket: string; name: string }[] };
  expect(ids.map(({ org, bucket, name }) => `${org}.${bucket}/${name}`)).toEqual([PYODIDE_RUNTIME, R_RUNTIME]);
  expect(Object.keys(RUNTIMES)).toEqual([PYODIDE_RUNTIME, R_RUNTIME]);
  store.close();
});

it('starts a webR host only when the pool asks for one, as a module worker in vite dev', () => {
  const started: { url: string; options: WorkerOptions }[] = [];
  vi.stubGlobal('Worker', class extends EventTarget {
    constructor(url: string | URL, options: WorkerOptions) {
      super();
      started.push({ url: String(url), options });
    }
  });
  try {
    expect(started).toEqual([]);
    RUNTIMES[R_RUNTIME]();
    expect(started).toEqual([{ url: expect.stringContaining('webr.worker'), options: expect.objectContaining({ name: 'webr', type: 'module' }) }]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('says when a Pyodide host it started has loaded Pyodide, as the host posts it', async () => {
  const workers: EventTarget[] = [];
  vi.stubGlobal('Worker', class extends EventTarget {
    constructor() {
      super();
      workers.push(this);
    }
  });
  try {
    RUNTIMES[PYODIDE_RUNTIME]();
    let loaded = false;
    void pyodideLoaded.then(() => {
      loaded = true;
    });
    workers[0]!.dispatchEvent(new MessageEvent('message', { data: 'another message' }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(loaded).toBe(false);
    workers[0]!.dispatchEvent(new MessageEvent('message', { data: PYODIDE_LOADED }));
    await pyodideLoaded;
  } finally {
    vi.unstubAllGlobals();
  }
});

it("gives the pool's first ask the Pyodide host it prestarted, from the assets, and then new ones", () => {
  const workers: (EventTarget & { posted: unknown[] })[] = [];
  vi.stubGlobal('Worker', class extends EventTarget {
    posted: unknown[] = [];
    constructor() {
      super();
      workers.push(this);
    }

    postMessage(data: unknown) {
      this.posted.push(data);
    }
  });
  try {
    prestartPyodide('https://app.test/pyodide/');
    prestartPyodide('https://app.test/pyodide/');
    expect(workers).toHaveLength(1);
    expect(workers[0]!.posted).toEqual([{ kind: PRESTART, assets: 'https://app.test/pyodide/' }]);
    expect(RUNTIMES[PYODIDE_RUNTIME]()).toBe(workers[0]);
    expect(RUNTIMES[PYODIDE_RUNTIME]()).toBe(workers[1]);
    expect(workers[1]!.posted).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('prestarts from the assets the monoserver gives its pool, from any page', () => {
  expect(pyodideAssets('https://app.test/dagboards/prices')).toBe('https://app.test/pyodide/');
  expect(pyodideAssets('https://app.test/assets/monoserver.worker-0123.js')).toBe('https://app.test/pyodide/');
});

it('runs bricks on the pages of a dagboard, a brick and a sample, and on no other', () => {
  for (const path of [
    'dagboards/prices', 'dagboards/_new', 'dagboards/prices/', 'shared/dagboards/prices', 'bricks/total',
    'microquant/brickutils/bricks/txt.uppercase', 'samples/co2-at-mauna-loa', 'samples/co2-at-mauna-loa/',
    // The earlier paths, which redirect to these pages
    'dashboards/_private/prices', 'functions/brickutils/txt.uppercase', 'functions/_root.lib/brickutils/txt.uppercase',
  ]) {
    expect(runsBricks(path), path).toBe(true);
  }
  for (const path of [
    '', 'dagboards', 'dagboards/', 'dagboards/prices/more', 'bricks', 'dashboards', 'dashboards/', 'dashboards/_private', 'functions',
    'functions/', 'samples', 'samples/',
  ]) {
    expect(runsBricks(path), path).toBe(false);
  }
});

it('prestarts in Chromium and Firefox, but not in WebKit, by the vendor each names', () => {
  expect(prestartPays({ vendor: 'Google Inc.' })).toBe(true);
  expect(prestartPays({ vendor: '' })).toBe(true);
  expect(prestartPays({ vendor: 'Apple Computer, Inc.' })).toBe(false);
});

it("starts no host in a browser that runs no WebAssembly, says why to the pool's ask, and shows the notice", () => {
  const started: unknown[] = [];
  vi.stubGlobal('Worker', class extends EventTarget {
    constructor(url: string | URL) {
      super();
      started.push(url);
    }
  });
  vi.stubGlobal('WebAssembly', undefined);
  try {
    expect(runsWebAssembly()).toBe(false);
    prestartPyodide('https://app.test/pyodide/');
    expect(() => RUNTIMES[PYODIDE_RUNTIME]()).toThrow(NO_WEBASSEMBLY);
    expect(() => RUNTIMES[PYODIDE_RUNTIME]({ assets: 'https://app.test/pyodide/1.0.0/' })).toThrow(NO_WEBASSEMBLY);
    expect(() => RUNTIMES[R_RUNTIME]()).toThrow(NO_WEBASSEMBLY);
    expect(started).toEqual([]);
    expect(showWebAssemblyNotice).toHaveBeenCalledTimes(3);
  } finally {
    vi.unstubAllGlobals();
  }
  expect(runsWebAssembly()).toBe(true);
});
