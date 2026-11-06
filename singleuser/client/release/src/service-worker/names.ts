// The names the Service Worker of a scope keeps its state under, and the URLs it serves a
// release's files by. Each ready release has a cache of its own, `mq-release:<scope>:<id>`,
// holding its files and its release.json; the state cache, `mq-release-state:<scope>`, holds one
// entry. It deletes only caches whose names start with the releases' prefix.

import { INDEX_FILE, isExternal, RELEASE_FILE, type ReleaseFile } from '../protocol.ts';

/** The names and URLs of the Service Worker of `scope`, its registration's scope. */
export interface ScopeNames {
  /** The scope's path, which a navigation's path starts with. */
  scopePath: string;
  /** The app's origin. */
  origin: string;
  /** Each release's cache is this prefix followed by its id. */
  prefix: string;
  /** The cache that holds the state. */
  stateCache: string;
  /** The state's entry in its cache. */
  stateUrl: string;
  /** release.json, which the Service Worker reads, and the last entry of each release's cache. */
  manifestUrl: string;
  /** The page a navigation gets. */
  indexUrl: string;
}

export function scopeNames(scope: string): ScopeNames {
  return {
    scopePath: new URL(scope).pathname,
    origin: new URL(scope).origin,
    prefix: `mq-release:${scope}:`,
    stateCache: `mq-release-state:${scope}`,
    stateUrl: new URL('mq-release-state.json', scope).href,
    manifestUrl: new URL(RELEASE_FILE, scope).href,
    indexUrl: new URL(INDEX_FILE, scope).href,
  };
}

/** The URL a release's file is cached and served by: an external file's own, or its path from the scope. */
export const fileUrl = (scope: string, file: ReleaseFile): string => (isExternal(file.path) ? file.path : new URL(file.path, scope).href);
