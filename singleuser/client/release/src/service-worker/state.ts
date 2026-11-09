// What the Service Worker knows, kept in the Cache API since a Service Worker is stopped when
// idle, and read at start: each ready release's cache, whose release.json is the last thing put
// in it, and, beyond them, which release navigations get, the highest schema served, and which
// release each client runs, one JSON entry in the state cache.

import { parseRelease, type Release } from '../protocol.ts';
import type { TrackedClient } from './clients.ts';

export interface State {
  /** The release navigations get: the newest that release.json named and that became ready. */
  current: string | null;
  /** The highest schema of a release a navigation got. */
  maxSchema: number;
  /** The release each client runs, by client id, with when it was named and whether it was seen running. */
  clients: Record<string, TrackedClient>;
}

/** The state as stored, or a fresh one where it isn't. */
export function readState(value: unknown): State {
  const { current, maxSchema, clients } = (typeof value === 'object' && value !== null ? value : {}) as Partial<State>;
  return {
    current: typeof current === 'string' ? current : null,
    maxSchema: typeof maxSchema === 'number' ? maxSchema : 0,
    clients: typeof clients === 'object' && clients !== null ? clients : {},
  };
}

/** The stored state, at `url` in the cache `cacheName`, or undefined when none is. */
export async function readStoredState(caches: CacheStorage, cacheName: string, url: string): Promise<State | undefined> {
  const stored = await caches.match(url, { cacheName });
  return stored ? readState(await stored.json()) : undefined;
}

/** Stores the state's JSON, `body`, at `url` in the cache `cacheName`. */
export async function writeState(caches: CacheStorage, cacheName: string, url: string, body: string): Promise<void> {
  const cache = await caches.open(cacheName);
  await cache.put(url, new Response(body, { headers: { 'content-type': 'application/json' } }));
}

/**
 * The ready releases in the caches whose names start with `prefix`, each read from its
 * release.json at `manifestUrl`, in the caches' order.
 */
export async function* storedReleases(caches: CacheStorage, prefix: string, manifestUrl: string): AsyncGenerator<Release> {
  for (const name of await caches.keys()) {
    // A cache without its release.json is one whose precache stopped, which the cleanup drops
    const manifest = name.startsWith(prefix) ? await caches.match(manifestUrl, { cacheName: name }) : undefined;
    if (manifest) {
      yield parseRelease(await manifest.json());
    }
  }
}
