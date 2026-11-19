// The hosts' files, fetched by the window, over a MessageChannel: the window's end answers
// for the files under the assets' folder only, and the worker's end asks it for those and the
// network for the rest, once RELAY has brought the port, and for some before they're fetched, and
// says which it waits for. Pyodide's own files from outside the app go through the window
// too, which passes on only those that match the release's pins, from a fallback folder where the
// first fails.
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { importScript, RELAY, relayFetch, serveFiles, UNREACHABLE, useRelay, type RelayScope } from '../src/relay.ts';

const ASSETS = 'https://app.test/pyodide/0123/';

let ports: MessagePort[] = [];

afterEach(() => {
  ports.forEach((port) => port.close());
  ports = [];
});

function channel(): MessageChannel {
  const created = new MessageChannel();
  ports.push(created.port1, created.port2);
  return created;
}

// The window's fetch, which records what it's asked
function windowFetch() {
  const asked: { url: string; integrity?: string }[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    asked.push({ url, ...(init?.integrity !== undefined && { integrity: init.integrity }) });
    if (url.endsWith('missing.whl')) {
      return new Response('not here', { status: 404, statusText: 'Not Found' });
    }
    if (url.endsWith('offline.whl')) {
      throw new TypeError('Failed to fetch');
    }
    return new Response(`bytes of ${url}`, { headers: { 'Content-Type': url.endsWith('.wasm') ? 'application/wasm' : 'application/zip' } });
  };
  return { fetch, asked };
}

// The worker's own fetch, which a relayed one leaves the other URLs to
function networkFetch() {
  const asked: string[] = [];
  const fetch = async (input: RequestInfo | URL): Promise<Response> => {
    asked.push(String(input));
    return new Response('from the network');
  };
  return { fetch, asked };
}

describe('the relay', () => {
  it("fetches the assets' files from the window, with their status, type and bytes", async () => {
    const { port1, port2 } = channel();
    const window = windowFetch();
    const network = networkFetch();
    serveFiles(port1, ASSETS, window.fetch);
    const fetch = relayFetch(port2, ASSETS, network.fetch);

    const wasm = await fetch(new URL(`${ASSETS}pyodide.asm.wasm`));
    expect(wasm.status).toBe(200);
    expect(wasm.headers.get('content-type')).toBe('application/wasm');
    await expect(wasm.text()).resolves.toBe(`bytes of ${ASSETS}pyodide.asm.wasm`);
    const wheel = await fetch(`${ASSETS}numpy.whl`, { integrity: 'sha256-abc' });
    await expect(wheel.text()).resolves.toBe(`bytes of ${ASSETS}numpy.whl`);
    const missing = await fetch(`${ASSETS}missing.whl`);
    expect([missing.status, missing.statusText, await missing.text()]).toEqual([404, 'Not Found', 'not here']);

    expect(window.asked).toEqual([
      { url: `${ASSETS}pyodide.asm.wasm` },
      { url: `${ASSETS}numpy.whl`, integrity: 'sha256-abc' },
      { url: `${ASSETS}missing.whl` },
    ]);
    expect(network.asked).toEqual([]);
  });

  it("leaves a brick's own requests to the network", async () => {
    const { port1, port2 } = channel();
    const window = windowFetch();
    const network = networkFetch();
    serveFiles(port1, ASSETS, window.fetch);
    const fetch = relayFetch(port2, ASSETS, network.fetch);

    await expect((await fetch('https://data.example/prices.csv')).text()).resolves.toBe('from the network');
    await expect((await fetch('https://app.test/index.html')).text()).resolves.toBe('from the network');
    expect(network.asked).toEqual(['https://data.example/prices.csv', 'https://app.test/index.html']);
    expect(window.asked).toEqual([]);
  });

  it('says what the host answered for a file whose fetch with an integrity fails', async () => {
    // As a browser does: a response that doesn't match the integrity fails as the network does
    const asked: { url: string; init: RequestInit }[] = [];
    const fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
      const url = String(input);
      asked.push({ url, init });
      if (init.integrity !== undefined || url.endsWith('offline.whl')) {
        throw new TypeError('Failed to fetch');
      }
      if (url.endsWith('missing.whl')) {
        return new Response('not here', { status: 404, statusText: 'Not Found' });
      }
      if (url.endsWith('signed-out.whl')) {
        return new Response(null, { status: 302, headers: { Location: 'https://sign-in.example/' } });
      }
      return new Response('another build of it');
    };
    const { port1, port2 } = channel();
    const unreachable: string[] = [];
    serveFiles(port1, ASSETS, fetch, undefined, undefined, (url) => unreachable.push(url));
    const relayed = relayFetch(port2, ASSETS, networkFetch().fetch);
    const failure = (name: string) => relayed(`${ASSETS}${name}`, { integrity: 'sha256-abc' }).then(() => 'fetched', (err: unknown) => String(err));

    expect(await failure('missing.whl')).toBe(`TypeError: could not fetch ${ASSETS}missing.whl: Failed to fetch: the host answers HTTP 404 Not Found`);
    expect(await failure('signed-out.whl')).toBe(
      `TypeError: could not fetch ${ASSETS}signed-out.whl: Failed to fetch: the host redirects it elsewhere, as a sign-in in front of the app does: reload the app, or sign in to it again`,
    );
    expect(await failure('other.whl')).toBe(
      `TypeError: could not fetch ${ASSETS}other.whl: Failed to fetch: the host serves another file under its name, whose bytes don't match the integrity the release's lock gives`,
    );
    expect(await failure('offline.whl')).toBe(`TypeError: could not fetch ${ASSETS}offline.whl: Failed to fetch: ${UNREACHABLE}`);
    // Only where the app's server gave no response at all
    expect(unreachable).toEqual([`${ASSETS}offline.whl`]);
    // Asked again without the integrity, following no redirect
    expect(asked.filter(({ init }) => init.integrity === undefined).map(({ init }) => init)).toEqual(
      Array.from({ length: 4 }, () => ({ redirect: 'manual', cache: 'no-store' })),
    );
  });

  it("fails a fetch that the window's fails, and the window answers for nothing outside the folder", async () => {
    const { port1, port2 } = channel();
    const window = windowFetch();
    serveFiles(port1, ASSETS, window.fetch);
    const fetch = relayFetch(port2, ASSETS, networkFetch().fetch);

    await expect(fetch(`${ASSETS}offline.whl`)).rejects.toThrow(new TypeError(`could not fetch ${ASSETS}offline.whl: Failed to fetch: ${UNREACHABLE}`));
    // A URL that leaves the folder once resolved, asked for on the window's port directly
    const answers: unknown[] = [];
    const asker = channel();
    serveFiles(asker.port1, ASSETS, window.fetch);
    asker.port2.onmessage = ({ data }) => answers.push(data);
    for (const [id, url] of [`${ASSETS}../../index.html`, 'https://app.test/index.html', 'not a url'].entries()) {
      asker.port2.postMessage({ id, url });
    }
    await expect.poll(() => answers.length).toBe(3);
    expect(answers).toEqual([0, 1, 2].map((id) => ({ id, error: expect.stringMatching(/is not one of the Pyodide host's files$/) })));
    expect(window.asked.map(({ url }) => url)).toEqual([`${ASSETS}offline.whl`]);
  });
});

describe('prefetch', () => {
  it('asks for a file at once, which the next fetch of it with no integrity gets, and only that one', async () => {
    const { port1, port2 } = channel();
    const window = windowFetch();
    serveFiles(port1, ASSETS, window.fetch);
    const fetch = relayFetch(port2, ASSETS, networkFetch().fetch);

    fetch.prefetch(`${ASSETS}pyodide.asm.wasm`);
    fetch.prefetch(`${ASSETS}pyodide.asm.wasm`);
    fetch.prefetch(`${ASSETS}numpy.whl`);
    fetch.prefetch('https://data.example/prices.csv');
    await expect.poll(() => window.asked.length).toBe(2);
    await expect((await fetch(new URL(`${ASSETS}pyodide.asm.wasm`), {})).text()).resolves.toBe(`bytes of ${ASSETS}pyodide.asm.wasm`);
    expect(window.asked).toHaveLength(2);
    // Once only, and not with an integrity it wasn't asked with
    await fetch(`${ASSETS}pyodide.asm.wasm`);
    await fetch(`${ASSETS}numpy.whl`, { integrity: 'sha256-abc' });
    expect(window.asked).toEqual([
      { url: `${ASSETS}pyodide.asm.wasm` },
      { url: `${ASSETS}numpy.whl` },
      { url: `${ASSETS}pyodide.asm.wasm` },
      { url: `${ASSETS}numpy.whl`, integrity: 'sha256-abc' },
    ]);
  });

  it('says which files it asked the window for that have not come, and for how long', async () => {
    const { port1, port2 } = channel();
    const fetch = relayFetch(port2, ASSETS, networkFetch().fetch);

    fetch.prefetch(`${ASSETS}pyodide.asm.wasm`);
    const stdlib = fetch(`${ASSETS}python_stdlib.zip`);
    await fetch('https://data.example/a.json');
    expect(fetch.waiting()).toEqual(['pyodide.asm.wasm for 0 s', 'python_stdlib.zip for 0 s']);
    serveFiles(port1, ASSETS, windowFetch().fetch);
    await stdlib;
    await expect.poll(() => fetch.waiting()).toEqual([]);
  });

  it('waits for a prefetched file, failing as its fetch would, and leaves it for the next fetch', async () => {
    const { port1, port2 } = channel();
    const window = windowFetch();
    serveFiles(port1, ASSETS, window.fetch);
    const fetch = relayFetch(port2, ASSETS, networkFetch().fetch);
    fetch.prefetch(`${ASSETS}pyodide.asm.wasm`);
    fetch.prefetch(`${ASSETS}offline.whl`);
    await fetch.settled(`${ASSETS}pyodide.asm.wasm`);
    await expect(fetch.settled(`${ASSETS}offline.whl`)).rejects.toThrow(new TypeError(`could not fetch ${ASSETS}offline.whl: Failed to fetch: ${UNREACHABLE}`));
    // One it didn't prefetch is no wait
    await fetch.settled(`${ASSETS}numpy.whl`);
    await expect((await fetch(`${ASSETS}pyodide.asm.wasm`)).text()).resolves.toBe(`bytes of ${ASSETS}pyodide.asm.wasm`);
    expect(window.asked).toEqual([{ url: `${ASSETS}pyodide.asm.wasm` }, { url: `${ASSETS}offline.whl` }]);
  });

  it("fails the fetch that gets a file whose prefetch failed", async () => {
    const { port1, port2 } = channel();
    serveFiles(port1, ASSETS, windowFetch().fetch);
    const fetch = relayFetch(port2, ASSETS, networkFetch().fetch);

    fetch.prefetch(`${ASSETS}offline.whl`);
    await expect(fetch(`${ASSETS}offline.whl`)).rejects.toThrow(new TypeError(`could not fetch ${ASSETS}offline.whl: Failed to fetch: ${UNREACHABLE}`));
  });
});

describe('useRelay', () => {
  it("replaces the scope's fetch once RELAY brings the port, and only then, and prefetches what it's told", async () => {
    const { port1, port2 } = channel();
    const window = windowFetch();
    serveFiles(port1, ASSETS, window.fetch);
    const network = networkFetch();
    const scope = Object.assign(new EventTarget(), { fetch: network.fetch }) as unknown as RelayScope & EventTarget;
    const relayed = useRelay(scope, ['pyodide.asm.mjs', 'python_stdlib.zip']);

    scope.dispatchEvent(new MessageEvent('message', { data: { type: RELAY, assets: ASSETS } }));
    scope.dispatchEvent(new MessageEvent('message', { data: 'mq.rpc.connect', ports: [port2] }));
    expect(relayed()).toBeUndefined();
    expect(scope.fetch).toBe(network.fetch);

    scope.dispatchEvent(new MessageEvent('message', { data: { type: RELAY, assets: ASSETS }, ports: [port2] }));
    expect(relayed()).toEqual({ scripts: 'blob' });
    await expect.poll(() => window.asked.map(({ url }) => url)).toEqual([`${ASSETS}pyodide.asm.mjs`, `${ASSETS}python_stdlib.zip`]);
    await expect((await scope.fetch(`${ASSETS}python_stdlib.zip`)).text()).resolves.toBe(`bytes of ${ASSETS}python_stdlib.zip`);
    expect(window.asked).toHaveLength(2);
    await expect((await scope.fetch('https://data.example/a.json')).text()).resolves.toBe('from the network');

    // A second RELAY changes nothing
    const replaced = scope.fetch;
    scope.dispatchEvent(new MessageEvent('message', { data: { type: RELAY, assets: 'https://elsewhere.test/', scripts: 'data' }, ports: [channel().port2] }));
    expect(scope.fetch).toBe(replaced);
    expect(relayed()).toEqual({ scripts: 'blob' });
  });

  it('says the worker imports scripts from data: URLs where RELAY says so', () => {
    const scope = Object.assign(new EventTarget(), { fetch: networkFetch().fetch }) as unknown as RelayScope & EventTarget;
    const relayed = useRelay(scope);
    scope.dispatchEvent(new MessageEvent('message', { data: { type: RELAY, assets: ASSETS, scripts: 'data' }, ports: [channel().port2] }));
    expect(relayed()).toEqual({ scripts: 'data' });
  });

  it("relays the folder of Pyodide's own files that RELAY names too, and prefetches the core's files from there", async () => {
    const { port1, port2 } = channel();
    const window = windowFetch();
    serveFiles(port1, ASSETS, window.fetch, { url: CDN, sha256: Object.fromEntries(['pyodide.asm.wasm', 'scipy.whl'].map((name) => [name, hashOf(`bytes of ${CDN}${name}`)])) }, []);
    const network = networkFetch();
    const scope = Object.assign(new EventTarget(), { fetch: network.fetch }) as unknown as RelayScope & EventTarget;
    const relayed = useRelay(scope, ['pyodide-lock.json'], ['pyodide.asm.wasm']);
    scope.dispatchEvent(new MessageEvent('message', { data: { type: RELAY, assets: ASSETS, core: CDN }, ports: [port2] }));
    expect(relayed()).toEqual({ scripts: 'blob', core: CDN });
    await expect.poll(() => window.asked.map(({ url }) => url)).toEqual([`${ASSETS}pyodide-lock.json`, `${CDN}pyodide.asm.wasm`]);
    await expect((await scope.fetch(`${CDN}scipy.whl`, { integrity: 'sha256-abc' })).text()).resolves.toBe(`bytes of ${CDN}scipy.whl`);
    await expect((await scope.fetch('https://cdn.jsdelivr.net/npm/other@1/index.js')).text()).resolves.toBe('from the network');
  });
});

const CDN = 'https://cdn.jsdelivr.net/pyodide/v314.0.7/full/';
const MIRROR = 'https://mirror.example.com/pyodide/314.0.7/';

// The SHA-256 of a text, in lower-case hex
const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex');

// A fetch of CDN-like folders: `files` by URL, `down` the origins that fail, and what it's asked
function cdnFetch(files: Record<string, string>, down: string[] = []) {
  const asked: string[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    asked.push(`${url}${init?.integrity === undefined ? '' : ` ${init.integrity}`}`);
    if (down.some((origin) => url.startsWith(origin))) {
      throw new TypeError('Failed to fetch');
    }
    return url in files ? new Response(files[url], { headers: { 'Content-Type': 'application/wasm' } }) : new Response('', { status: 404, statusText: 'Not Found' });
  };
  return { fetch, asked };
}

describe("Pyodide's own files from outside the app", () => {
  const pinned = (fallback?: string) => ({ url: CDN, ...(fallback !== undefined && { fallback }), sha256: { 'pyodide.asm.wasm': hashOf('wasm'), 'scipy.whl': hashOf('scipy') } });

  // A relayed fetch whose window serves `cdn` with `options`
  function relayed(cdn: ReturnType<typeof cdnFetch>, fallback?: string, retries: number[] = []) {
    const { port1, port2 } = channel();
    serveFiles(port1, ASSETS, cdn.fetch, pinned(fallback), retries);
    return relayFetch(port2, [ASSETS, CDN], networkFetch().fetch);
  }

  it('are fetched by the window and passed on once they match the SHA-256 the release pins, with no integrity of their own', async () => {
    const cdn = cdnFetch({ [`${CDN}pyodide.asm.wasm`]: 'wasm', [`${CDN}scipy.whl`]: 'scipy' });
    const fetch = relayed(cdn);
    const wasm = await fetch(`${CDN}pyodide.asm.wasm`);
    expect([wasm.status, wasm.headers.get('content-type'), await wasm.text()]).toEqual([200, 'application/wasm', 'wasm']);
    await expect((await fetch(`${CDN}scipy.whl`, { integrity: 'sha256-abc' })).text()).resolves.toBe('scipy');
    expect(cdn.asked).toEqual([`${CDN}pyodide.asm.wasm`, `${CDN}scipy.whl`]);
  });

  it("refuse a file that isn't the one pinned, saying so, without trying it again", async () => {
    const cdn = cdnFetch({ [`${CDN}pyodide.asm.wasm`]: 'tampered' });
    const fetch = relayed(cdn, undefined, [0, 0]);
    await expect(fetch(`${CDN}pyodide.asm.wasm`)).rejects.toThrow(new TypeError(
      `could not fetch ${CDN}pyodide.asm.wasm: ${CDN}pyodide.asm.wasm isn't the file this release pins, so it won't run: its SHA-256 is ${hashOf('tampered')}, not ${hashOf('wasm')}`,
    ));
    expect(cdn.asked).toEqual([`${CDN}pyodide.asm.wasm`]);
    // Nor any file the release doesn't pin
    for (const name of ['other.whl', 'constructor']) {
      await expect(fetch(`${CDN}${name}`)).rejects.toThrow(`${CDN}${name} is not one of the files this release pins`);
    }
    expect(cdn.asked).toHaveLength(1);
  });

  it('are fetched again after each wait when their folder fails, and fail saying so', async () => {
    const cdn = cdnFetch({}, ['https://cdn.jsdelivr.net']);
    const fetch = relayed(cdn, undefined, [0, 0]);
    await expect(fetch(`${CDN}pyodide.asm.wasm`)).rejects.toThrow(`could not reach ${CDN}pyodide.asm.wasm after 3 tries: Failed to fetch`);
    expect(cdn.asked).toEqual(Array(3).fill(`${CDN}pyodide.asm.wasm`));
    const missing = relayed(cdnFetch({}), undefined, []);
    await expect(missing(`${CDN}scipy.whl`)).rejects.toThrow(`could not reach ${CDN}scipy.whl after 1 try: HTTP 404 Not Found`);
  });

  it("come from the fallback folder when the first fails, or serves another file, with the same checks", async () => {
    const down = cdnFetch({ [`${MIRROR}pyodide.asm.wasm`]: 'wasm' }, ['https://cdn.jsdelivr.net']);
    await expect((await relayed(down, MIRROR, [0])(`${CDN}pyodide.asm.wasm`)).text()).resolves.toBe('wasm');
    expect(down.asked).toEqual([`${CDN}pyodide.asm.wasm`, `${CDN}pyodide.asm.wasm`, `${MIRROR}pyodide.asm.wasm`]);

    const tampered = cdnFetch({ [`${CDN}scipy.whl`]: 'tampered', [`${MIRROR}scipy.whl`]: 'scipy' });
    await expect((await relayed(tampered, MIRROR)(`${CDN}scipy.whl`)).text()).resolves.toBe('scipy');

    const both = cdnFetch({ [`${MIRROR}scipy.whl`]: 'tampered too' }, ['https://cdn.jsdelivr.net']);
    await expect(relayed(both, MIRROR)(`${CDN}scipy.whl`)).rejects.toThrow(
      `could not reach ${CDN}scipy.whl after 1 try: Failed to fetch; ${MIRROR}scipy.whl isn't the file this release pins, so it won't run`,
    );
  });

  it("aren't served without pins, as a release on the app's own files has none", async () => {
    const { port1, port2 } = channel();
    serveFiles(port1, ASSETS, cdnFetch({ [`${CDN}pyodide.asm.wasm`]: 'wasm' }).fetch);
    await expect(relayFetch(port2, [ASSETS, CDN], networkFetch().fetch)(`${CDN}pyodide.asm.wasm`)).rejects.toThrow("is not one of the Pyodide host's files");
  });
});

describe('importScript', () => {
  it('imports a module that the fetch gets from a data: URL, where the worker imports none from a blob: URL, and gives its exports', async () => {
    const script = "globalThis.importedScript = 'héllo'; export default 'créé';";
    const fetch = async (url: RequestInfo | URL) => new Response(String(url) === `${ASSETS}pyodide.asm.mjs` ? script : '', { status: 200 });
    const module = await importScript(`${ASSETS}pyodide.asm.mjs`, fetch, 'data');
    expect((globalThis as { importedScript?: string }).importedScript).toBe('héllo');
    expect(module.default).toBe('créé');
  });

  it("fails on a script it can't fetch", async () => {
    const fetch = async () => new Response('', { status: 404, statusText: 'Not Found' });
    await expect(importScript(`${ASSETS}pyodide.asm.mjs`, fetch, 'data')).rejects.toThrow(`could not fetch ${ASSETS}pyodide.asm.mjs: 404 Not Found`);
  });
});
