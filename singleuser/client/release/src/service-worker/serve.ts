// Serving a file a release lists from the caches: its copy in its release's cache or, for an
// immutable name, in any other ready release's that lists the same file under it, and keeping
// what the network gives once it matches release.json. What the caches can't give comes from the
// network, as with no Service Worker. An immutable file that the host no longer serves under its
// name, since the host serves only the newest release, comes from another name a ready release
// lists the same file under: from its cache, or from the network, checked the same.

import { downloadInit } from './files.ts';
import { homesOf, type Hit, type Known, type Listing } from './known.ts';
import type { ServiceWorkerScope } from './scope.ts';
import { verified } from './verify.ts';
import { warn } from './warn.ts';

/** The cached copy of a hit at `url`, from the first of the `ready` releases' caches that holds it. */
export async function cachedCopy(caches: CacheStorage, url: string, hit: Hit, ready: Iterable<Known>): Promise<Response | undefined> {
  const homes = homesOf(url, hit, ready);
  try {
    for (const other of homes) {
      const response = await caches.match(url, { cacheName: other.cache });
      if (response) {
        return response;
      }
    }
  } catch (error) {
    warn(hit.file.path, error);
  }
  return undefined;
}

/** The cached copy of a hit's file under one of its `others` names (otherNames()), from the first of their releases' caches that holds it. */
export async function cachedElsewhere(caches: CacheStorage, hit: Hit, others: readonly Listing[]): Promise<Response | undefined> {
  try {
    for (const { url, home } of others) {
      const response = await caches.match(url, { cacheName: home.cache });
      if (response) {
        return response;
      }
    }
  } catch (error) {
    warn(hit.file.path, error);
  }
  return undefined;
}

/**
 * Downloads a hit's file from the first of its `others` names (otherNames()) that the network
 * serves and that matches release.json, giving a response to serve and keep, or undefined where
 * none does.
 */
export async function downloadElsewhere(sw: Pick<ServiceWorkerScope, 'fetch'>, hit: Hit, others: readonly Listing[]): Promise<Response | undefined> {
  for (const { url } of others) {
    try {
      const response = await sw.fetch(url, downloadInit(hit.file, url));
      if (response.ok) {
        return await verified(hit.file, response);
      }
    } catch (error) {
      warn(hit.file.path, error);
    }
  }
  return undefined;
}

/**
 * Puts the network's `response` for a hit at `url` in its release's cache, once it matches the
 * file's size and hash, while `known` still holds that release and its cache is there.
 */
export async function keepCopy(caches: CacheStorage, { file, home }: Hit, url: string, response: Response, known: ReadonlyMap<string, Known>): Promise<void> {
  try {
    const body = await verified(file, response);
    if (known.get(home.release.id) === home && (await caches.has(home.cache))) {
      await (await caches.open(home.cache)).put(url, body);
    }
  } catch (error) {
    warn(file.path, error);
  }
}
