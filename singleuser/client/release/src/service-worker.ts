// The app's Service Worker, which build/bundle.ts turns into dist/sw.js, one classic
// script that calls startServiceWorker(self). It precaches each release that release.json names
// into a cache of its own, and a navigation gets the newest ready release, so a tab switches when
// it reloads and never mid-session. A window keeps its release's files while it's open. A
// release's external files, outside the app's origin, such as Pyodide's own on jsDelivr,
// are precached and served by their URLs, in CORS mode, from a folder's fallback where the first
// fails. Anything else goes to the network untouched, as do the hosting layer's reserved pages,
// whose path's first part starts with an underscore, such as Firebase Hosting's under /__/, the
// subscribers' sign-in's /__/auth/ handler and frame among them, or a sign-out page of a proxy in
// front of the host, and the host's own pages that the release names, such as the site's docs,
// even when they're navigations, and its landing page at the root, but offline, where the root
// gets the app.
//
// What it knows lives in the Cache API, since a Service Worker is stopped when idle: each ready
// release's cache holds its files and its release.json, the last thing put in it; a state cache
// holds which release navigations get, the highest schema served, and which release each client
// runs. It reads them at start.
//
// This module keeps what it knows and the order of its steps: the events' handlers, loading and
// saving the state, and when it precaches, serves and drops old releases. Its parts are in
// service-worker/: the global scope it uses (scope.ts), the caches' names (names.ts), where a
// request goes (request.ts), the ready releases and the lookups over them (known.ts), a release's
// files as they download (files.ts), their check (verify.ts) and their way into its cache
// (precache.ts), the precache's concurrency (pool.ts), serving from the caches (serve.ts), the
// clients' releases (clients.ts), the stored state and releases (state.ts), the messages with the
// windows (messages.ts) and the warnings (warn.ts).

import { isExternal, parseRelease, RELEASE_FILE, releaseInfo, type Release, type ReleaseInfo, type ReleaseStatus } from './protocol.ts';
import { keptReleases, markRunning, settleClients } from './service-worker/clients.ts';
import { findHit, knownRelease, otherNames, type Hit, type Known } from './service-worker/known.ts';
import { announce, requestType, sourceId } from './service-worker/messages.ts';
import { scopeNames } from './service-worker/names.ts';
import { fillInstall, fillOthers } from './service-worker/precache.ts';
import { inScope, isHostNavigation, isLandingNavigation, isReserved, pageUrl } from './service-worker/request.ts';
import type { Extendable, ReleaseFetchEvent, ServiceWorkerScope } from './service-worker/scope.ts';
import { cachedCopy, cachedElsewhere, downloadElsewhere, keepCopy } from './service-worker/serve.ts';
import { readStoredState, storedReleases, writeState, type State } from './service-worker/state.ts';
import { warn } from './service-worker/warn.ts';

export { NEW_CLIENT_GRACE } from './service-worker/clients.ts';
export type { Extendable, ReleaseFetchEvent, ReleaseMessageEvent, ServiceWorkerScope } from './service-worker/scope.ts';

interface ServiceWorkerOptions {
  /** The clock. Default: Date.now. */
  now?: () => number;
}

/** Listens to the Service Worker's events on `sw`. */
export function startServiceWorker(sw: ServiceWorkerScope, { now = Date.now }: ServiceWorkerOptions = {}): void {
  const scope = sw.registration.scope;
  const names = scopeNames(scope);
  const { origin, prefix, stateCache, stateUrl, manifestUrl } = names;

  let state: State = { current: null, maxSchema: 0, clients: {} };
  const known = new Map<string, Known>();
  const installing = new Set<string>();
  let loaded = false;
  let loading: Promise<void> | undefined;
  let checking: Promise<void> | undefined;
  let filling: { release: Known; done: Promise<void> } | undefined;
  const complete = new Set<string>();
  let saving: Promise<void> = Promise.resolve();

  const remember = (release: Release): Known => {
    const entry = knownRelease(release, prefix, scope);
    known.set(release.id, entry);
    return entry;
  };
  const current = (): Known | undefined => (state.current === null ? undefined : known.get(state.current));
  const infoOf = (id: string | undefined): ReleaseInfo | null => {
    const entry = id === undefined ? undefined : known.get(id);
    return entry ? releaseInfo(entry.release) : null;
  };

  // Reads the state and the ready releases, once per start. It never rejects: what it can't
  // read is a release it doesn't have.
  function load(): Promise<void> {
    loading ??= (async () => {
      try {
        const stored = await readStoredState(sw.caches, stateCache, stateUrl);
        if (stored) {
          state = stored;
        }
        for await (const release of storedReleases(sw.caches, prefix, manifestUrl)) {
          remember(release);
        }
      } catch (error) {
        warn('reading the caches', error);
      }
      if (!current()) {
        state.current = null;
      }
      loaded = true;
    })();
    return loading;
  }

  function save(): Promise<void> {
    const body = JSON.stringify(state);
    saving = saving.then(() => writeState(sw.caches, stateCache, stateUrl, body)).catch((error: unknown) => warn('saving the state', error));
    return saving;
  }

  // Names the release a new client runs
  function adopt(clientId: string, release: Known): Promise<void> {
    state.clients[clientId] = { release: release.release.id, since: now() };
    return save();
  }

  // A client that makes a request runs, as clients.matchAll() would list it
  function running(clientId: string): Promise<void> | undefined {
    return markRunning(state.clients, clientId) ? save() : undefined;
  }

  // The release a client runs, if a navigation of ours started it
  const releaseOf = (clientId: string): Known | undefined => {
    const entry = clientId ? state.clients[clientId] : undefined;
    return entry && known.get(entry.release);
  };

  // What a release lists at `url`: the client's own release, or, for a client the network
  // served, an immutable name that any release lists
  const lookup = (url: string, clientId: string): Hit | undefined => findHit(url, releaseOf(clientId), current(), known.values());

  // The cached copy of a hit: from its release's cache, or for an immutable name from any
  // release's that lists the same file under it. What the caches can't give comes from the
  // network, as with no Service Worker.
  const cached = (url: string, hit: Hit): Promise<Response | undefined> => cachedCopy(sw.caches, url, hit, known.values());

  // Serves a hit from the caches, or from the network, keeping what the network gives once it
  // matches release.json. An immutable file may be one the caches hold under another name, or one
  // the host no longer serves under its own, as for a window that runs an earlier release than
  // the host's: then it comes from another name that a ready release lists it under.
  async function respond(request: Request, url: string, hit: Hit, event: Extendable): Promise<Response> {
    const response = await cached(url, hit);
    if (response) {
      return response;
    }
    const others = otherNames(url, hit, current(), known.values());
    const copy = await cachedElsewhere(sw.caches, hit, others);
    if (copy) {
      return copy;
    }
    const fetched = await sw.fetch(request);
    const kept = fetched.ok ? fetched : await downloadElsewhere(sw, hit, others);
    if (kept) {
      event.waitUntil(keepCopy(sw.caches, hit, url, kept.clone(), known));
    }
    return kept ?? fetched;
  }

  async function navigate(event: ReleaseFetchEvent): Promise<Response> {
    await load();
    const release = current();
    if (!release) {
      return sw.fetch(event.request);
    }
    // A listed file opens as itself, the host's own pages as the host serves them, and every other
    // page of the app is the app's
    const target = new URL(event.request.url);
    if (isHostNavigation(target, names, release.release.pages)) {
      return sw.fetch(event.request);
    }
    if (isLandingNavigation(target, scope, release.pageUrl)) {
      try {
        return await sw.fetch(event.request);
      } catch {
        // Offline, the app, which works without the network, takes the landing page's place
      }
    }
    const url = pageUrl(target, release.files, release.pageUrl);
    const response = await cached(url, { file: release.files.get(url)!, home: release });
    if (!response) {
      return sw.fetch(event.request);
    }
    if (event.resultingClientId) {
      state.maxSchema = Math.max(state.maxSchema, release.release.schema);
      event.waitUntil(adopt(event.resultingClientId, release));
    }
    return response;
  }

  // Precaches a release: its install files, after which it's ready, then the rest
  async function precache(release: Release): Promise<Known> {
    const name = prefix + release.id;
    installing.add(release.id);
    try {
      await fillInstall(sw, scope, name, release, known, manifestUrl);
      return remember(release);
    } catch (error) {
      await sw.caches.delete(name);
      throw error;
    } finally {
      installing.delete(release.id);
    }
  }

  // Caches the rest of the current release's files, in the background, once per start unless a
  // file fails. A file that fails is left for its first fetch, or the next check. A lazy file is
  // only copied, from a ready release's cache that holds it, and otherwise waits for its first fetch.
  function fillRest(): Promise<void> {
    const release = current();
    if (!release || complete.has(release.release.id)) {
      return Promise.resolve();
    }
    if (filling?.release === release) {
      return filling.done;
    }
    const run = async (): Promise<void> => {
      const filled = await fillOthers(sw, scope, release, known, () => current() === release);
      if (filled && current() === release) {
        complete.add(release.release.id);
      }
    };
    const done: Promise<void> = (filling?.done ?? Promise.resolve()).then(run).catch((error: unknown) => warn('caching the rest', error)).finally(() => {
      if (filling?.done === done) {
        filling = undefined;
      }
    });
    filling = { release, done };
    return done;
  }

  // Reads release.json and precaches the release it names, once at a time. It never rejects: a
  // release that fails leaves the running one, and is tried again at the next check.
  function check(): Promise<void> {
    checking ??= (async () => {
      await load();
      let release: Release;
      try {
        const response = await sw.fetch(manifestUrl, { cache: 'no-cache' });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        release = parseRelease(await response.json());
      } catch (error) {
        warn(RELEASE_FILE, error);
        return;
      }
      // An older release can't open a workspace a newer one upgraded
      if (release.schema < state.maxSchema) {
        warn(RELEASE_FILE, `release ${release.id} has schema ${release.schema}, below the ${state.maxSchema} already served`);
      } else {
        try {
          if (!known.has(release.id)) {
            await precache(release);
          }
          if (state.current !== release.id) {
            state.current = release.id;
            await save();
            announce(scope, release);
          }
        } catch (error) {
          warn(`precaching release ${release.id}`, error);
        }
      }
    })().finally(() => {
      checking = undefined;
    });
    return checking;
  }

  // Drops the releases no client runs, once the current release's rest has been cached, since it
  // copies from their caches: while a rest is being cached, it drops none, and leaves them to the
  // check after it. It never rejects.
  const dropOld = (): Promise<void> => (filling ? Promise.resolve() : cleanup().catch((error: unknown) => warn('dropping old releases', error)));

  // Checks, then keeps the Service Worker alive until the rest is cached and the old releases dropped
  const checkAndFill = (): Promise<void> => check().then(fillRest).then(dropOld);

  // Drops the release caches that no live client runs, except the current one and those being
  // precached. It deletes only caches it named.
  async function cleanup(): Promise<void> {
    const live = new Set((await sw.clients.matchAll({ includeUncontrolled: true, type: 'all' })).map((client) => client.id));
    const changed = settleClients(state.clients, live, now(), (release) => known.has(release));
    const keep = keptReleases(state.current, installing, state.clients);
    for (const name of await sw.caches.keys()) {
      const id = name.slice(prefix.length);
      if (name.startsWith(prefix) && !keep.has(id)) {
        known.delete(id);
        await sw.caches.delete(name);
      }
    }
    if (changed) {
      await save();
    }
  }

  sw.addEventListener('install', (event) => {
    // Its own updates take over at once: the releases switch by release.json, on reload
    event.waitUntil(sw.skipWaiting());
  });

  sw.addEventListener('activate', (event) => {
    // Activating waits only for the claim and the state: the browser holds every navigation and
    // every request of a claimed client until it ends, so the precache runs after it, kept going
    // by the events that wait on it, each navigation's and each window's ask. On a first
    // install, those requests go to the network until the release is ready, and the rest waits
    // until a window asks or a navigation: the page that registered it is still loading from the
    // network, which the rest would share
    const activated = sw.clients.claim().then(load);
    event.waitUntil(activated);
    const precaching = activated.then(() => (state.current === null ? check().then(dropOld) : checkAndFill())).catch((error: unknown) => warn('activating', error));
    sw.background?.(precaching);
  });

  // Whether a ready release lists `url` as an external file
  const listsExternal = (url: string): boolean => [...known.values()].some((release) => release.files.has(url));

  sw.addEventListener('fetch', (event) => {
    const { request } = event;
    const url = new URL(request.url);
    if (request.method !== 'GET') {
      return;
    }
    // The hosting layer's own pages, never the app's index
    if (isReserved(url, origin)) {
      return;
    }
    // Another origin's file is served only once the caches are read and a release lists it: the
    // request that starts the Service Worker goes to the network
    if (!inScope(url, origin, scope)) {
      if (!loaded) {
        event.waitUntil(load());
        return;
      }
      if (!isExternal(url.href) || !listsExternal(url.href)) {
        return;
      }
    }
    if (request.mode === 'navigate') {
      if (!loaded || current()) {
        event.respondWith(navigate(event));
      }
      event.waitUntil(checkAndFill());
      return;
    }
    if (url.search) {
      return;
    }
    const answer = (): Promise<Response> | undefined => {
      const own = releaseOf(event.clientId);
      const seen = own && running(event.clientId);
      if (seen) {
        event.waitUntil(seen);
      }
      if (own && event.resultingClientId) {
        // A worker's script: the worker runs its window's release
        event.waitUntil(adopt(event.resultingClientId, own));
      }
      const hit = lookup(url.href, event.clientId);
      return hit && respond(request, url.href, hit, event);
    };
    if (loaded) {
      const response = answer();
      if (response) {
        event.respondWith(response);
      }
    } else {
      // Started by this request: whether a release lists it is known only once the state is read
      event.respondWith(load().then(() => answer() ?? sw.fetch(request)));
    }
  });

  sw.addEventListener('message', (event) => {
    const { data, source } = event;
    const type = requestType(data);
    if (type === undefined) {
      return;
    }
    const clientId = sourceId(source);
    event.waitUntil((async () => {
      await (type === 'mq-release:check' ? check() : load());
      const status: ReleaseStatus = { running: infoOf(state.clients[clientId]?.release), ready: infoOf(state.current ?? undefined) };
      event.ports[0]?.postMessage(status);
      // On a first install, a window may ask before the release is ready, as one whose Pyodide
      // loaded first does: the rest follows once it is
      await (current() ? fillRest() : checkAndFill());
      if (type === 'mq-release:check') {
        await dropOld();
      }
    })());
  });
}
