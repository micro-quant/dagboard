// A release's files going into its cache. A file is copied from a ready release's cache that
// holds it, under whichever name, or downloaded and checked against its size and hash: an
// external file from its folder's fallback where the first folder fails. A release's install
// files go in first, then its release.json, which marks it ready; the rest follow in the
// background, and a lazy file among them is only copied.

import type { Release, ReleaseFile } from '../protocol.ts';
import { copyKey, downloadInit, downloadSources } from './files.ts';
import { copySources, knownRelease, type CopySource, type Known } from './known.ts';
import { fileUrl } from './names.ts';
import { pool } from './pool.ts';
import type { ServiceWorkerScope } from './scope.ts';
import { verified } from './verify.ts';
import { warn } from './warn.ts';

/** What the precache uses of the Service Worker's global scope. */
export type PrecacheScope = Pick<ServiceWorkerScope, 'caches' | 'fetch'>;

/**
 * Caches a file of the Service Worker of `scope`, copied from a ready release's cache or, unless
 * `download` is false, downloaded: an external file from its folder's fallback where `fallbacks`
 * names one and the first fails.
 */
export async function fill(
  sw: PrecacheScope, scope: string, cache: Cache, file: ReleaseFile, copies: Map<string, CopySource[]>, download = true, fallbacks: Record<string, string> = {},
): Promise<void> {
  const url = fileUrl(scope, file);
  if (await cache.match(url)) {
    return;
  }
  for (const source of copies.get(copyKey(file)) ?? []) {
    const copy = await sw.caches.match(source.url, { cacheName: source.cache });
    if (copy) {
      await cache.put(url, copy);
      return;
    }
  }
  if (!download) {
    return;
  }
  const sources = downloadSources(url, fallbacks);
  let failure: unknown;
  for (const source of sources) {
    try {
      const response = await sw.fetch(source, downloadInit(file, source));
      if (!response.ok) {
        throw new Error(`${file.path}: HTTP ${response.status}${source === url ? '' : ` from ${source}`}`);
      }
      await cache.put(url, await verified(file, response));
      return;
    } catch (error) {
      failure ??= error;
    }
  }
  throw failure;
}

/**
 * Caches a release's install files and the app's page into the cache `name`, copying what the `known`
 * releases' caches hold, then its release.json at `manifestUrl`, the last thing put in, which
 * marks it ready. It rejects on the first file that fails, leaving the cache to its caller.
 */
export async function fillInstall(sw: PrecacheScope, scope: string, name: string, release: Release, known: ReadonlyMap<string, Known>, manifestUrl: string): Promise<void> {
  const cache = await sw.caches.open(name);
  const copies = copySources(known.values());
  const { pageUrl } = knownRelease(release, '', scope);
  await pool(release.files.filter((file) => file.install || fileUrl(scope, file) === pageUrl), (file) => fill(sw, scope, cache, file, copies, true, release.fallbacks));
  // Its release.json goes in last, and marks it ready
  await cache.put(manifestUrl, new Response(JSON.stringify(release), { headers: { 'content-type': 'application/json' } }));
}

/**
 * Caches the rest of a ready release's files, each while `isCurrent()` holds, copying what the
 * `known` releases' caches hold. A file that fails is warned about and left for its first fetch;
 * a lazy file is only copied. Whether none failed.
 */
export async function fillOthers(sw: PrecacheScope, scope: string, release: Known, known: ReadonlyMap<string, Known>, isCurrent: () => boolean): Promise<boolean> {
  const cache = await sw.caches.open(release.cache);
  const copies = copySources(known.values());
  let failed = false;
  await pool(release.release.files.filter((file) => !file.install && fileUrl(scope, file) !== release.pageUrl), async (file) => {
    if (isCurrent()) {
      await fill(sw, scope, cache, file, copies, !file.lazy, release.release.fallbacks).catch((error: unknown) => {
        failed = true;
        warn(file.path, error);
      });
    }
  });
  return !failed;
}
