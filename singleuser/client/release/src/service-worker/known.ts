// The ready releases the Service Worker knows, each with its cache and its files by URL, and the
// pure lookups over them: which release lists a request, which caches may hold its copy, and which
// cached files a new release can copy rather than download.

import { navigationFile, type Release, type ReleaseFile } from '../protocol.ts';
import { copyKey } from './files.ts';
import { fileUrl } from './names.ts';

/** A ready release, with its cache's name and its files by URL. */
export interface Known {
  release: Release;
  cache: string;
  files: Map<string, ReleaseFile>;
  /** The URL of the app's page, which navigations get. */
  pageUrl: string;
}

/** A request a release lists: the file, and the release to cache it in. */
export interface Hit {
  file: ReleaseFile;
  home: Known;
}

/** Where a cached file can be copied from: its URL in a ready release's cache. */
export interface CopySource {
  url: string;
  cache: string;
}

/** A release of the Service Worker of `scope`, whose caches' names start with `prefix`. */
export function knownRelease(release: Release, prefix: string, scope: string): Known {
  const paths = new Set(release.files.map((file) => file.path));
  // parseRelease() has checked that it lists one
  const page = navigationFile((path) => paths.has(path))!;
  return { release, cache: prefix + release.id, files: new Map(release.files.map((file) => [fileUrl(scope, file), file])), pageUrl: new URL(page, scope).href };
}

/**
 * What a release lists at `url`: the client's `own` release, or, for a client the network
 * served, an immutable name that any release lists, the current one's first.
 */
export function findHit(url: string, own: Known | undefined, current: Known | undefined, ready: Iterable<Known>): Hit | undefined {
  if (own) {
    const file = own.files.get(url);
    return file && { file, home: own };
  }
  const candidates = [current, ...ready];
  for (const home of candidates) {
    const file = home?.files.get(url);
    if (home && file?.immutable) {
      return { file, home };
    }
  }
  return undefined;
}

/**
 * The releases whose caches may hold a hit's copy, in the order to try: its own release, then,
 * for an immutable name, every other ready release that lists the same file under it.
 */
export function homesOf(url: string, { file, home }: Hit, ready: Iterable<Known>): Known[] {
  const homes = file.immutable ? [home, ...[...ready].filter((other) => other !== home)] : [home];
  return homes.filter((other) => other.files.get(url)?.sha256 === file.sha256);
}

/** Where a ready release lists a file: its URL, and the release. */
export interface Listing {
  url: string;
  home: Known;
}

/**
 * The other names that the ready releases list a hit's immutable file under, the same file by
 * copyKey(), `current`'s first. The host serves only the newest release, which may hold an earlier
 * release's file under another name, such as a Pyodide package in a new folder pyodide/<h>/, so a
 * window that runs the earlier release finds the file there.
 */
export function otherNames(url: string, { file }: Hit, current: Known | undefined, ready: Iterable<Known>): Listing[] {
  if (!file.immutable) {
    return [];
  }
  const key = copyKey(file);
  const releases = current ? [current, ...[...ready].filter((other) => other !== current)] : [...ready];
  return releases.flatMap((home) => [...home.files]
    .filter(([other, listed]) => other !== url && listed.immutable && copyKey(listed) === key)
    .map(([other]) => ({ url: other, home })));
}

/** The files the ready releases' caches may hold, by copyKey(), to copy rather than download. */
export function copySources(ready: Iterable<Known>): Map<string, CopySource[]> {
  const sources = new Map<string, CopySource[]>();
  for (const { cache, files } of ready) {
    for (const [url, file] of files) {
      const key = copyKey(file);
      sources.set(key, [...(sources.get(key) ?? []), { url, cache }]);
    }
  }
  return sources;
}
