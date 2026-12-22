// The Service Worker over an in-memory browser (browser.ts): precaching and serving releases,
// switching on reload, keeping a window's release, and what it leaves alone.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServiceWorkerScope } from '../src/service-worker.ts';
import { NEW_CLIENT_GRACE } from '../src/service-worker.ts';
import { Browser, fixture, text, type Fixture, type FixtureFile } from './browser.ts';

// ServiceWorkerGlobalScope has what the Service Worker uses
export const fits = (self: ServiceWorkerGlobalScope): ServiceWorkerScope => self;

const first = fixture({
  'index.html': '<p>first</p>',
  'favicon.ico': 'icon one',
  'assets/app-1111.js': { body: 'app one', immutable: true },
  'pyodide/aaaa/numpy.whl': { body: 'numpy', immutable: true },
  'pyodide/aaaa/scipy.whl': { body: 'scipy', immutable: true, install: false },
});

// Changes the index, the icon and the app, and moves Pyodide's folder without changing numpy
const second = fixture({
  'index.html': '<p>second</p>',
  'favicon.ico': 'icon two',
  'assets/app-2222.js': { body: 'app two', immutable: true },
  'pyodide/bbbb/numpy.whl': { body: 'numpy', immutable: true },
  'pyodide/bbbb/scipy.whl': { body: 'scipy', immutable: true, install: false },
}, { schema: 3 });

// A fixture's files, to make another from
const files = ({ release, bodies }: Fixture): Record<string, FixtureFile> => Object.fromEntries(release.files.map((file) => [
  file.path, { body: bodies.get(file.path)!, immutable: file.immutable, install: file.install, lazy: file.lazy },
]));

// Holds the server's answer to `path` until release(), and says when it's requested
function hold(server: Browser['server'], path: string): { requested: Promise<void>; release: () => void } {
  let requested!: () => void;
  let release!: () => void;
  const held = { requested: new Promise<void>((resolve) => (requested = resolve)), release: () => release() };
  const releasing = new Promise<void>((resolve) => (release = resolve));
  const { fetch } = server;
  server.fetch = async (input, init) => {
    if (new URL(typeof input === 'string' ? input : input.url).pathname === path) {
      requested();
      await releasing;
    }
    return fetch(input, init);
  };
  return held;
}

let browser: Browser;

beforeEach(() => {
  browser = new Browser();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  browser.dispose();
  vi.restoreAllMocks();
});

describe('a release', () => {
  it('is precached when the Service Worker activates, and serves the next visit, offline too', async () => {
    browser.server.publish(first);
    await browser.register();
    expect(browser.skips).toBe(1);
    expect(browser.claims).toBe(1);
    expect(browser.server.requests.find((request) => request.path === '/release.json')?.cache).toBe('no-cache');
    // The install files, and release.json last; then the rest, which a first install leaves until a window asks
    await browser.ask('first-visit');
    expect(browser.releaseCaches().get(first.release.id)?.sort()).toEqual([
      'https://app.test/assets/app-1111.js', 'https://app.test/favicon.ico', 'https://app.test/index.html', 'https://app.test/pyodide/aaaa/numpy.whl',
      'https://app.test/pyodide/aaaa/scipy.whl', 'https://app.test/release.json',
    ]);
    expect(await browser.heard(1)).toEqual([{ type: 'mq-release:ready', release: { id: first.release.id, build: 'test', schema: 2 } }]);

    browser.server.offline = true;
    const page = await browser.open('/');
    expect(page.handled).toBe(true);
    expect(await text(page)).toBe('<p>first</p>');
    expect(await text(await browser.fetch('/assets/app-1111.js', { clientId: page.id }))).toBe('app one');
    expect(await text(await browser.fetch('/pyodide/aaaa/scipy.whl', { clientId: page.id }))).toBe('scipy');
    expect(await browser.ask(page.id)).toEqual({ running: { id: first.release.id, build: 'test', schema: 2 }, ready: { id: first.release.id, build: 'test', schema: 2 } });
  });

  it('on a first install, leaves the rest until a window asks or navigates', async () => {
    const scipy = 'https://app.test/pyodide/aaaa/scipy.whl';
    for (const fill of [() => browser.ask('first-visit'), () => browser.open('/')]) {
      browser.dispose();
      browser = new Browser();
      browser.server.publish(first);
      await browser.register();
      expect(browser.releaseCaches().get(first.release.id)).toContain('https://app.test/release.json');
      expect(browser.releaseCaches().get(first.release.id)).not.toContain(scipy);
      expect(browser.server.requests.some((request) => request.path === '/pyodide/aaaa/scipy.whl')).toBe(false);
      await fill();
      expect(browser.releaseCaches().get(first.release.id)).toContain(scipy);
    }
  });

  it('on a first install, caches the rest once the release is ready when a window asks before it is', async () => {
    browser.server.publish(first);
    // numpy, an install file, comes once the window has asked
    const numpy = hold(browser.server, '/pyodide/aaaa/numpy.whl');
    const registered = browser.register();
    await numpy.requested;
    // The window's Pyodide loaded first
    const asked = browser.ask('first-visit');
    numpy.release();
    expect(await asked).toEqual({ running: null, ready: null });
    await registered;
    expect(browser.releaseCaches().get(first.release.id)).toContain('https://app.test/pyodide/aaaa/scipy.whl');
  });

  it('on a first install, activates before its precache, so a navigation during it gets the network', async () => {
    browser.server.publish(first);
    browser.server.serve('/dagboards/abc', '<p>network</p>');
    const precache = hold(browser.server, '/pyodide/aaaa/numpy.whl');
    browser.clients.add('first-visit');
    // The browser holds every navigation and claimed client's request while it activates
    await browser.activate();
    await precache.requested;
    expect(browser.claims).toBe(1);
    expect((await browser.fetch('/favicon.ico', { clientId: 'first-visit' })).handled).toBe(false);
    const page = browser.open('/dagboards/abc');
    expect(browser.server.count('/dagboards/abc')).toBe(1);
    precache.release();
    expect((await page).handled).toBe(false);
    expect(await text(await page)).toBe('<p>network</p>');
    await browser.idle();
    expect(browser.releaseCaches().get(first.release.id)).toContain('https://app.test/release.json');
  });

  it('activates over a ready release before caching the rest, which navigations get meanwhile', async () => {
    browser.server.publish(first);
    await browser.register();
    // An update of sw.js, which caches the rest
    browser.start();
    const rest = hold(browser.server, '/pyodide/aaaa/scipy.whl');
    await browser.activate();
    await rest.requested;
    const page = browser.open('/');
    rest.release();
    expect((await page).handled).toBe(true);
    expect(await text(await page)).toBe('<p>first</p>');
    await browser.idle();
    expect(browser.releaseCaches().get(first.release.id)).toContain('https://app.test/pyodide/aaaa/scipy.whl');
  });

  it('caches the rest when a new Service Worker activates over a ready release', async () => {
    browser.server.publish(first);
    await browser.register();
    // An update of sw.js: only the caches remain
    browser.start();
    await browser.register();
    expect(browser.releaseCaches().get(first.release.id)).toContain('https://app.test/pyodide/aaaa/scipy.whl');
  });

  it('fetches hashed names through the HTTP cache, and the rest past it', async () => {
    browser.server.publish(first);
    await browser.register();
    const cacheOf = (path: string) => browser.server.requests.find((request) => request.path === path)?.cache;
    expect(cacheOf('/assets/app-1111.js')).toBe('default');
    expect(cacheOf('/index.html')).toBe('no-cache');
    expect(cacheOf('/favicon.ico')).toBe('no-cache');
  });

  it('gives every page of the app the index, and a listed file itself', async () => {
    browser.server.publish(first);
    await browser.register();
    browser.server.offline = true;
    expect(await text(await browser.open('/dagboards/abc?panel=2'))).toBe('<p>first</p>');
    expect(await text(await browser.open('/favicon.ico'))).toBe('icon one');
  });

  it('is ready before the files it doesn\'t install, which a first fetch caches', async () => {
    browser.server.publish(first);
    browser.server.files.delete('/pyodide/aaaa/scipy.whl');
    await browser.register();
    expect(browser.releaseCaches().get(first.release.id)).not.toContain('https://app.test/pyodide/aaaa/scipy.whl');
    const page = await browser.open('/');
    expect(page.handled).toBe(true);

    browser.server.serve('/pyodide/aaaa/scipy.whl', 'scipy');
    const scipy = await browser.fetch('/pyodide/aaaa/scipy.whl', { clientId: page.id });
    expect(scipy.handled).toBe(true);
    expect(await text(scipy)).toBe('scipy');
    expect(browser.releaseCaches().get(first.release.id)).toContain('https://app.test/pyodide/aaaa/scipy.whl');
  });

  it('leaves a lazy file out of the background, and caches it on its first fetch', async () => {
    const lazy = fixture({ ...files(first), 'pyodide/aaaa/sklearn.whl': { body: 'sklearn', immutable: true, install: false, lazy: true } });
    browser.server.publish(lazy);
    await browser.register();
    const page = await browser.open('/');
    expect(browser.server.count('/pyodide/aaaa/sklearn.whl')).toBe(0);
    expect(browser.releaseCaches().get(lazy.release.id)).toContain('https://app.test/pyodide/aaaa/scipy.whl');
    expect(browser.releaseCaches().get(lazy.release.id)).not.toContain('https://app.test/pyodide/aaaa/sklearn.whl');

    expect(await text(await browser.fetch('/pyodide/aaaa/sklearn.whl', { clientId: page.id }))).toBe('sklearn');
    browser.server.offline = true;
    expect(await text(await browser.fetch('/pyodide/aaaa/sklearn.whl', { clientId: page.id }))).toBe('sklearn');
  });

  it('caches a first fetch only when it matches release.json', async () => {
    browser.server.publish(first);
    browser.server.files.delete('/pyodide/aaaa/scipy.whl');
    await browser.register();
    const page = await browser.open('/');
    browser.server.serve('/pyodide/aaaa/scipy.whl', 'not scipy');
    expect(await text(await browser.fetch('/pyodide/aaaa/scipy.whl', { clientId: page.id }))).toBe('not scipy');
    expect(browser.releaseCaches().get(first.release.id)).not.toContain('https://app.test/pyodide/aaaa/scipy.whl');
  });

  it('serves a page the network served, once claimed, its hashed names from the caches', async () => {
    browser.server.publish(first);
    browser.clients.add('first-visit');
    await browser.register();
    // Its fixed names are the network's, as before the Service Worker
    expect((await browser.fetch('/favicon.ico', { clientId: 'first-visit' })).handled).toBe(false);
    expect(await browser.ask('first-visit')).toMatchObject({ running: null, ready: { id: first.release.id } });
    browser.server.offline = true;
    const app = await browser.fetch('/assets/app-1111.js', { clientId: 'first-visit' });
    expect(app.handled).toBe(true);
    expect(await text(app)).toBe('app one');
  });

  it('is served after the Service Worker restarts, from what the caches hold', async () => {
    browser.server.publish(first);
    await browser.register();
    const page = await browser.open('/');
    browser.start();
    browser.server.offline = true;
    // Started by a request: it reads the caches first
    expect(await text(await browser.fetch('/favicon.ico', { clientId: page.id }))).toBe('icon one');
    expect(await text(await browser.open('/'))).toBe('<p>first</p>');
  });
});

describe('a second release', () => {
  it('downloads only the files that changed', async () => {
    browser.server.publish(first);
    await browser.register();
    const page = await browser.open('/');
    browser.server.requests.length = 0;
    browser.server.publish(second);

    const status = await browser.ask(page.id, 'mq-release:check');
    expect(status.ready?.id).toBe(second.release.id);
    expect(browser.server.requests.map((request) => request.path).sort()).toEqual(['/assets/app-2222.js', '/favicon.ico', '/index.html', '/release.json']);
    // numpy and scipy came from the first release's cache, under their new folder
    expect(browser.releaseCaches().get(second.release.id)).toContain('https://app.test/pyodide/bbbb/scipy.whl');
  });

  it("copies a lazy file that the first release's cache holds, and downloads none that it lacks", async () => {
    const lazy = (folder: string, from: Fixture) => fixture({
      ...files(from),
      [`pyodide/${folder}/sklearn.whl`]: { body: 'sklearn', immutable: true, install: false, lazy: true },
      [`pyodide/${folder}/statsmodels.whl`]: { body: 'statsmodels', immutable: true, install: false, lazy: true },
    }, { schema: from.release.schema });
    const one = lazy('aaaa', first);
    const two = lazy('bbbb', second);
    browser.server.publish(one);
    await browser.register();
    const page = await browser.open('/');
    await browser.fetch('/pyodide/aaaa/sklearn.whl', { clientId: page.id });
    browser.server.requests.length = 0;
    browser.server.publish(two);

    expect((await browser.ask(page.id, 'mq-release:check')).ready?.id).toBe(two.release.id);
    expect(browser.server.requests.map((request) => request.path)).not.toContain('/pyodide/bbbb/sklearn.whl');
    expect(browser.server.requests.map((request) => request.path)).not.toContain('/pyodide/bbbb/statsmodels.whl');
    expect(browser.releaseCaches().get(two.release.id)).toContain('https://app.test/pyodide/bbbb/sklearn.whl');
    expect(browser.releaseCaches().get(two.release.id)).not.toContain('https://app.test/pyodide/bbbb/statsmodels.whl');
  });

  it('reaches a window when it reloads, while another keeps its release', async () => {
    browser.server.publish(first);
    await browser.register();
    const a = await browser.open('/');
    const b = await browser.open('/');
    await browser.fetch('/assets/app-1111.js', { clientId: b.id, resultingClientId: 'worker-b' });
    browser.clients.add('worker-b');
    browser.server.publish(second);

    expect(await browser.ask(a.id, 'mq-release:check')).toEqual({ running: { id: first.release.id, build: 'test', schema: 2 }, ready: { id: second.release.id, build: 'test', schema: 3 } });
    expect((await browser.heard(2))[1]).toEqual({ type: 'mq-release:ready', release: { id: second.release.id, build: 'test', schema: 3 } });

    browser.close(a.id);
    const reloaded = await browser.open('/');
    expect(await text(reloaded)).toBe('<p>second</p>');
    expect(await text(await browser.fetch('/favicon.ico', { clientId: reloaded.id }))).toBe('icon two');
    expect((await browser.fetch('/assets/app-2222.js', { clientId: b.id })).handled).toBe(false);

    browser.server.offline = true;
    expect(await text(await browser.fetch('/favicon.ico', { clientId: b.id }))).toBe('icon one');
    expect(await text(await browser.fetch('/assets/app-1111.js', { clientId: b.id }))).toBe('app one');
    // b's worker runs b's release
    expect(await text(await browser.fetch('/favicon.ico', { clientId: 'worker-b' }))).toBe('icon one');
  });

  it('drops the first release\'s cache at the check after its last window closes, and only caches it named', async () => {
    await browser.caches.open('someone-else');
    browser.server.publish(first);
    await browser.register();
    const a = await browser.open('/');
    browser.server.publish(second);
    await browser.ask(a.id, 'mq-release:check');
    expect([...browser.releaseCaches().keys()].sort()).toEqual([first.release.id, second.release.id].sort());

    browser.close(a.id);
    await browser.ask('other', 'mq-release:check');
    expect([...browser.releaseCaches().keys()]).toEqual([second.release.id]);
    expect(await browser.caches.has('someone-else')).toBe(true);
    expect(await browser.caches.has('mq-release-state:https://app.test/')).toBe(true);
  });

  it('keeps the release of a window clients.matchAll() hasn\'t listed yet for a while, in case it just started', async () => {
    browser.server.publish(first);
    await browser.register();
    const a = await browser.open('/');
    browser.clients.delete(a.id);
    browser.server.publish(second);
    await browser.ask('other', 'mq-release:check');
    expect(browser.releaseCaches().has(first.release.id)).toBe(true);

    // Restarted, it still knows when a was named
    browser.start();
    browser.time += NEW_CLIENT_GRACE + 1;
    await browser.ask('other', 'mq-release:check');
    expect([...browser.releaseCaches().keys()]).toEqual([second.release.id]);
  });

  it('drops the release of a window and its worker that closed before a check, once they made requests', async () => {
    browser.server.publish(first);
    await browser.register();
    const a = await browser.open('/');
    await browser.fetch('/assets/app-1111.js', { clientId: a.id, resultingClientId: 'worker-a' });
    await browser.fetch('/favicon.ico', { clientId: 'worker-a' });
    browser.close(a.id);
    browser.server.publish(second);
    await browser.ask('other', 'mq-release:check');
    expect([...browser.releaseCaches().keys()]).toEqual([second.release.id]);
  });

  describe('when no window runs the first release', () => {
    // Releases whose Pyodide folder holds a lazy file too, beside the background scipy, and
    // whose pages name the site's docs
    const withLazy = (folder: string, from: Fixture) => fixture({
      ...files(from),
      [`pyodide/${folder}/sklearn.whl`]: { body: 'sklearn', immutable: true, install: false, lazy: true },
    }, { schema: from.release.schema, pages: ['docs/'] });
    const one = withLazy('aaaa', first);
    const two = withLazy('bbbb', second);

    // The first release with sklearn cached, no window open, and the second on the server
    async function closed(): Promise<void> {
      browser.server.publish(one);
      browser.server.serve('/docs/', 'docs');
      await browser.register();
      const page = await browser.open('/');
      await browser.fetch('/pyodide/aaaa/sklearn.whl', { clientId: page.id });
      browser.close(page.id);
      browser.server.publish(two);
      browser.server.requests.length = 0;
    }

    // The second release's rest came from the first's cache, which is dropped after
    function expectCopied(): void {
      expect(browser.server.requests.map((request) => request.path)).not.toContain('/pyodide/bbbb/scipy.whl');
      expect(browser.releaseCaches().get(two.release.id)).toEqual(expect.arrayContaining([
        'https://app.test/pyodide/bbbb/scipy.whl', 'https://app.test/pyodide/bbbb/sklearn.whl',
      ]));
      expect([...browser.releaseCaches().keys()]).toEqual([two.release.id]);
    }

    it("copies the second release's rest from its cache at a navigation to the site's pages, then drops it", async () => {
      await closed();
      expect(await text(await browser.open('/docs/'))).toBe('docs');
      expectCopied();
    });

    it("copies the second release's rest from its cache when a new Service Worker activates, then drops it", async () => {
      await closed();
      browser.start();
      await browser.register();
      expectCopied();
    });

    it("copies the second release's rest from its cache at a window's check, then drops it", async () => {
      await closed();
      await browser.ask('other', 'mq-release:check');
      expectCopied();
    });
  });

  it('resumes a precache the Service Worker was stopped in, and drops what no release names', async () => {
    browser.server.publish(first);
    await browser.register();
    const page = await browser.open('/');
    // Stopped with second's index cached, and a cache of a release that's gone
    const partial = await browser.caches.open(`mq-release:https://app.test/:${second.release.id}`);
    await partial.put('https://app.test/index.html', new Response('<p>second</p>'));
    await (await browser.caches.open('mq-release:https://app.test/:gone')).put('https://app.test/index.html', new Response('gone'));
    browser.start();
    browser.server.publish(second);
    browser.server.requests.length = 0;

    expect((await browser.ask(page.id, 'mq-release:check')).ready?.id).toBe(second.release.id);
    expect(browser.server.count('/index.html')).toBe(0);
    expect([...browser.releaseCaches().keys()].sort()).toEqual([first.release.id, second.release.id].sort());
    expect(await browser.caches.has('mq-release:https://app.test/:gone')).toBe(false);
  });

  it('is ignored when its schema is lower than one served', async () => {
    browser.server.publish(second);
    await browser.register();
    await browser.open('/');
    browser.server.requests.length = 0;
    browser.server.publish(first);

    const page = await browser.open('/');
    expect(await text(page)).toBe('<p>second</p>');
    expect(browser.server.requests.map((request) => request.path)).toEqual(['/release.json']);
    expect((await browser.ask(page.id, 'mq-release:check')).ready?.id).toBe(second.release.id);
    expect(browser.releaseCaches().has(first.release.id)).toBe(false);
  });

  it('is switched back to when release.json names it again, while its cache remains', async () => {
    const rollback = fixture({ 'index.html': '<p>rollback</p>' }, { schema: 3 });
    browser.server.publish(second);
    await browser.register();
    const a = await browser.open('/');
    browser.server.publish(rollback);
    await browser.ask(a.id, 'mq-release:check');
    browser.server.publish(second);
    browser.server.requests.length = 0;
    expect((await browser.ask(a.id, 'mq-release:check')).ready?.id).toBe(second.release.id);
    expect(browser.server.requests.map((request) => request.path)).toEqual(['/release.json']);
  });
});

describe('a window on the first release after a deploy', () => {
  // A release with lazy files under its Pyodide folder: sklearn, the same in both, and a file
  // only the first has
  const withLazy = (folder: string, from: Fixture, extra: Record<string, FixtureFile> = {}) => fixture({
    ...files(from),
    [`pyodide/${folder}/sklearn.whl`]: { body: 'sklearn', immutable: true, install: false, lazy: true },
    ...extra,
  }, { schema: from.release.schema });
  const one = withLazy('aaaa', first, { 'assets/chart-1111.js': { body: 'chart one', immutable: true, install: false, lazy: true } });
  const two = withLazy('bbbb', second);

  // The host serves only the newest release, as a deploy leaves it
  function deploy(next: Fixture, previous: Fixture): void {
    for (const path of previous.bodies.keys()) {
      browser.server.files.delete(`/${path}`);
    }
    browser.server.publish(next);
  }

  // A window opened after the deploy, which gets the first release while the second precaches
  async function staleWindow(): Promise<string> {
    browser.server.publish(one);
    await browser.register();
    browser.close((await browser.open('/')).id);
    deploy(two, one);
    const page = await browser.open('/');
    expect(await text(page)).toBe('<p>first</p>');
    expect((await browser.ask(page.id)).ready?.id).toBe(two.release.id);
    return page.id;
  }

  it('gets a file the host moved from its new name, checked, and keeps it for offline', async () => {
    const page = await staleWindow();
    const sklearn = await browser.fetch('/pyodide/aaaa/sklearn.whl', { clientId: page });
    expect(sklearn.handled).toBe(true);
    expect(await text(sklearn)).toBe('sklearn');
    expect(browser.server.count('/pyodide/bbbb/sklearn.whl')).toBe(1);

    browser.server.offline = true;
    expect(await text(await browser.fetch('/pyodide/aaaa/sklearn.whl', { clientId: page }))).toBe('sklearn');
  });

  it("gets a file the host moved from the second release's cache, offline", async () => {
    const page = await staleWindow();
    const other = await browser.open('/');
    expect(await text(await browser.fetch('/pyodide/bbbb/sklearn.whl', { clientId: other.id }))).toBe('sklearn');
    browser.server.offline = true;
    expect(await text(await browser.fetch('/pyodide/aaaa/sklearn.whl', { clientId: page }))).toBe('sklearn');
  });

  it("gets the host's answer for a file no other name holds, or one whose new name serves other bytes", async () => {
    const page = await staleWindow();
    expect((await browser.fetch('/assets/chart-1111.js', { clientId: page })).response.status).toBe(404);
    browser.server.serve('/pyodide/bbbb/sklearn.whl', 'not sklearn');
    expect((await browser.fetch('/pyodide/aaaa/sklearn.whl', { clientId: page })).response.status).toBe(404);
    expect(browser.releaseCaches().get(one.release.id)).not.toContain('https://app.test/pyodide/aaaa/sklearn.whl');
  });
});

describe('a precache that fails', () => {
  const failures: Record<string, (b: Browser) => void> = {
    'a missing file': (b) => b.server.files.delete('/assets/app-2222.js'),
    'a wrong hash': (b) => b.server.serve('/assets/app-2222.js', 'app three'),
    'the quota': (b) => {
      b.caches.quota = b.caches.used + 20;
    },
    'the network': (b) => {
      const fetch = b.server.fetch;
      b.server.fetch = async (input, init) => {
        if (new URL(typeof input === 'string' ? input : input.url).pathname === '/favicon.ico') {
          throw new TypeError('Failed to fetch');
        }
        return fetch(input, init);
      };
    },
  };

  for (const [failure, cause] of Object.entries(failures)) {
    it(`drops the partial release and keeps the running one, on ${failure}, and is tried again`, async () => {
      browser.server.publish(first);
      await browser.register();
      const page = await browser.open('/');
      const fetch = browser.server.fetch;
      browser.server.publish(second);
      cause(browser);

      expect((await browser.ask(page.id, 'mq-release:check')).ready?.id).toBe(first.release.id);
      expect([...browser.releaseCaches().keys()]).toEqual([first.release.id]);
      expect(await text(await browser.open('/'))).toBe('<p>first</p>');

      browser.server.fetch = fetch;
      browser.server.publish(second);
      browser.caches.quota = Infinity;
      expect((await browser.ask(page.id, 'mq-release:check')).ready?.id).toBe(second.release.id);
    });
  }

  it('keeps the running release when release.json is broken or unreachable', async () => {
    browser.server.publish(first);
    await browser.register();
    const page = await browser.open('/');
    for (const broken of ['not json', JSON.stringify({ format: 2 }), JSON.stringify({ ...second.release, files: [] })]) {
      browser.server.serve('/release.json', broken);
      expect((await browser.ask(page.id, 'mq-release:check')).ready?.id).toBe(first.release.id);
    }
    browser.server.offline = true;
    expect((await browser.ask(page.id, 'mq-release:check')).ready?.id).toBe(first.release.id);
    expect(await text(await browser.open('/'))).toBe('<p>first</p>');
  });
});

describe('external files', () => {
  const CDN = 'https://cdn.test/pyodide/v1/full/';
  const MIRROR = 'https://mirror.test/pyodide/v1/';
  const wasm = `${CDN}pyodide.asm.wasm`;
  const scipy = `${CDN}scipy.whl`;
  const external = (fallbacks?: Record<string, string>) => fixture({
    ...files(first),
    [wasm]: { body: 'wasm', immutable: true },
    [scipy]: { body: 'scipy from the cdn', immutable: true, install: false },
  }, { fallbacks });

  it('are precached by their URLs in CORS mode, and serve their URLs to the window offline', async () => {
    const release = external();
    browser.server.publish(release);
    await browser.register();
    const page = await browser.open('/');
    expect(browser.releaseCaches().get(release.release.id)).toEqual(expect.arrayContaining([wasm, scipy]));
    expect(browser.server.requests.find((request) => request.path === wasm)).toEqual({ path: wasm, cache: 'default', mode: 'cors' });

    browser.server.offline = true;
    const answer = await browser.fetch(wasm, { clientId: page.id });
    expect(answer.handled).toBe(true);
    expect(await text(answer)).toBe('wasm');
    expect(await text(await browser.fetch(scipy, { clientId: page.id }))).toBe('scipy from the cdn');
  });

  it("fail the precache when one isn't the file release.json pins, which then never serves", async () => {
    const release = external();
    browser.server.publish(release);
    browser.server.serve(wasm, 'tampered');
    await browser.register();
    expect(browser.releaseCaches().get(release.release.id)).toBeUndefined();
    expect(console.warn).toHaveBeenCalledWith(`[release] precaching release ${release.release.id}:`, new Error(`${wasm} isn't the file release.json lists`));
  });

  it("come from their folder's fallback when the first fails, checked the same", async () => {
    const release = external({ [CDN]: MIRROR });
    browser.server.publish(release);
    browser.server.down.add('https://cdn.test');
    browser.server.serve(`${MIRROR}pyodide.asm.wasm`, 'wasm');
    browser.server.serve(`${MIRROR}scipy.whl`, 'scipy from the cdn');
    await browser.register();
    const page = await browser.open('/');
    expect(browser.releaseCaches().get(release.release.id)).toEqual(expect.arrayContaining([wasm, scipy]));
    expect(browser.server.count(`${MIRROR}pyodide.asm.wasm`)).toBe(1);
    browser.server.offline = true;
    expect(await text(await browser.fetch(wasm, { clientId: page.id }))).toBe('wasm');

    // A fallback that serves another file fails as the first would
    browser.dispose();
    browser = new Browser();
    browser.server.publish(release);
    browser.server.down.add('https://cdn.test');
    browser.server.serve(`${MIRROR}pyodide.asm.wasm`, 'tampered');
    await browser.register();
    expect(browser.releaseCaches().get(release.release.id)).toBeUndefined();
  });

  it("aren't served before a restarted Service Worker has read its caches, nor when no release lists them", async () => {
    const release = external();
    browser.server.publish(release);
    await browser.register();
    const page = await browser.open('/');
    browser.start();
    // The request that starts it goes to the network; the next is served
    expect((await browser.fetch(wasm, { clientId: page.id })).handled).toBe(false);
    expect((await browser.fetch(wasm, { clientId: page.id })).handled).toBe(true);
    expect((await browser.fetch(`${CDN}unlisted.whl`, { clientId: page.id })).handled).toBe(false);
  });
});

describe('other requests', () => {
  it('go to the network untouched', async () => {
    browser.server.publish(first);
    await browser.register();
    const page = await browser.open('/');
    const untouched = [
      ['https://cdn.test/monaco/loader.js', {}],
      ['/assets/app-1111.js', { method: 'POST' }],
      ['/assets/app-1111.js?v=2', {}],
      ['/api/anything', {}],
      ['/release.json', {}],
    ] as const;
    for (const [path, init] of untouched) {
      expect((await browser.fetch(path, { clientId: page.id, ...init })).handled, path).toBe(false);
    }
  });

  it("to the hosting layer's reserved pages, whose path's first part starts with an underscore, go to the network untouched, navigations too", async () => {
    browser.server.publish(first);
    await browser.register();
    const page = await browser.open('/');
    expect(page.handled).toBe(true);
    // Firebase Hosting's under /__/, and a proxy's in front of the host, such as its sign-out, which must reach it
    for (const path of ['/__/auth/handler?apiKey=k', '/__/auth/iframe', '/__/firebase/init.json', '/_proxy/sign_out', '/__x']) {
      expect((await browser.open(path)).handled, path).toBe(false);
      expect((await browser.fetch(path, { clientId: page.id })).handled, path).toBe(false);
    }
    // The app's routes with an underscore past the first part, or not at its start, are still the app's
    for (const path of ['/bricks/_new', '/x_', '/?_proxy=1']) {
      expect((await browser.open(path)).handled, path).toBe(true);
    }
  });

  it("to the host's own pages that the release names go to the network, with their files, but not the app's paths beside them", async () => {
    browser.server.publish(fixture({ ...files(first) }, { pages: ['docs/', 'samples/'] }));
    browser.server.serve('/docs/index.html', '<p>the docs</p>');
    browser.server.serve('/samples/index.html', '<p>the gallery</p>');
    browser.server.serve('/site/site-1111.css', 'the docs\' style');
    await browser.register();
    const page = await browser.open('/');
    expect(await text(page)).toBe('<p>first</p>');
    // The server here serves files by their paths, so the folder's path gets its 404
    for (const [path, body] of [['/docs/index.html', '<p>the docs</p>'], ['/samples/index.html', '<p>the gallery</p>'], ['/docs/', ''], ['/docs', ''], ['/samples', '']]) {
      const opened = await browser.open(path!);
      expect(opened.response.status === 404 ? '' : await text(opened), path).toBe(body);
      expect(browser.server.requests.filter((request) => request.path === path), path).toHaveLength(1);
    }
    expect((await browser.fetch('/site/site-1111.css', { clientId: page.id })).handled).toBe(false);
    // The app's paths beside them, and a deeper one of the app's, are the app's index
    for (const path of ['/samples/co2-at-mauna-loa', '/docsx', '/samples/x/index.html']) {
      expect(await text(await browser.open(path)), path).toBe('<p>first</p>');
    }
    browser.server.offline = true;
    expect(await text(await browser.open('/samples/co2-at-mauna-loa'))).toBe('<p>first</p>');
  });

  it("to the root go to the host's landing page, in a release whose page is app.html, and get the app offline", async () => {
    const { 'index.html': page, ...rest } = files(first);
    browser.server.publish(fixture({ ...rest, 'app.html': page! }));
    browser.server.serve('/index.html', '<p>landing</p>');
    browser.server.serve('/', '<p>landing</p>');
    await browser.register();
    expect(await text(await browser.open('/~'))).toBe('<p>first</p>');
    for (const path of ['/', '/?ref=x', '/index.html']) expect(await text(await browser.open(path)), path).toBe('<p>landing</p>');
    browser.server.offline = true;
    for (const path of ['/', '/~', '/dagboards/abc']) expect(await text(await browser.open(path)), path).toBe('<p>first</p>');
  });

  it('outside the scope go to the network untouched, navigations too', async () => {
    browser.dispose();
    browser = new Browser({ scope: 'https://app.test/app/' });
    browser.server.publish(first, '/app/');
    await browser.register();
    expect((await browser.open('/app/')).handled).toBe(true);
    expect((await browser.open('/elsewhere')).handled).toBe(false);
    expect((await browser.fetch('/favicon.ico')).handled).toBe(false);
  });

  it('go to the network when no release is ready, navigations too', async () => {
    browser.server.serve('/index.html', '<p>network</p>');
    await browser.register();
    const page = await browser.open('/index.html');
    expect(page.handled).toBe(false);
    expect(await text(page)).toBe('<p>network</p>');
  });

  it('that a restarted Service Worker is woken by pass through it to the network', async () => {
    browser.server.publish(first);
    await browser.register();
    const page = await browser.open('/');
    browser.start();
    const answer = await browser.fetch('/api/anything', { clientId: page.id });
    expect(answer.handled).toBe(true);
    expect(answer.response.status).toBe(404);
    expect((await browser.fetch('/api/anything', { clientId: page.id })).handled).toBe(false);
  });

  it('and messages it doesn\'t know are left alone', async () => {
    const answers: unknown[] = [];
    await browser.post('window', { type: 'something-else' }, [{ postMessage: (message) => answers.push(message) }]);
    await browser.post('window', null, [{ postMessage: (message) => answers.push(message) }]);
    expect(answers).toEqual([]);
  });
});
