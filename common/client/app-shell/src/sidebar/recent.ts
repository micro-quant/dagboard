// What was opened recently: the ids of the dagboards and bricks whose page opened,
// newest first, at most 10 of each, for each org the lists show, so an edition with several orgs
// keeps each org's apart, and a list of one org never drops what was opened in another. It's a
// convenience of this browser, as the key's settings are, so it's in the app's localStorage, and
// ui-core's UserSettings don't change. The sidebar lists the first few that still exist and drops
// the others from it, and the home's Recent dagboards lists them in that order. An app that signs
// users out forgets it then, so the next user on the browser doesn't see what the last one opened.
import { useEffect, useSyncExternalStore } from 'react';
import { listingOrg } from '@microquant/ui-core/core/tenant/scope.ts';
import { useScope } from '@microquant/ui-core/core/tenant/TenantProvider.tsx';

/**
 * Where the record was kept for every org at once, which an org with no record of its own reads
 * until it writes its own.
 */
export const RECENT_KEY = 'microquant.recent';
/** Where the org's record is kept. */
export const recentKey = (org: string) => `${RECENT_KEY}:${org}`;
/** How many ids of each it keeps. */
const RECENT_KEPT = 10;
export type RecentKind = 'dagboards' | 'bricks';

/** The ids, newest first: a dagboard's `<bucket>/<id>`, and a brick's function id, such as `_private/times21`. */
type Recent = Readonly<Record<RecentKind, readonly string[]>>;

/** A dagboard's id in the record: its bucket and its id, as its path names them. */
export const dagboardKey = (bucket: string, dashboardId: string) => `${bucket}/${dashboardId}`;

/** The record in `raw`, keeping only what reads as one: no record is an empty one. */
function parse(raw: string | null): Recent {
  let value: unknown;
  try {
    value = JSON.parse(raw ?? 'null');
  } catch {
    // A record the app can't read is no record
  }
  const ids = (kind: RecentKind) => {
    const it = (value as Partial<Record<RecentKind, unknown>> | null)?.[kind];
    return Array.isArray(it) ? it.filter((id): id is string => typeof id === 'string').slice(0, RECENT_KEPT) : [];
  };
  return { dagboards: ids('dagboards'), bricks: ids('bricks') };
}

function load(org: string): string | null {
  try {
    return localStorage.getItem(recentKey(org)) ?? localStorage.getItem(RECENT_KEY);
  } catch {
    // A browser that blocks the site's storage keeps no record
    return null;
  }
}

// Each org's record last read, so that each read of the same text gives the same object
const last = new Map<string, { raw: string | null; recent: Recent }>();

/** The org's record, as this browser keeps it. */
export function readRecent(org: string): Recent {
  const raw = load(org);
  let read = last.get(org);
  if (read === undefined || read.raw !== raw) {
    read = { raw, recent: parse(raw) };
    last.set(org, read);
  }
  return read.recent;
}

const listeners = new Set<() => void>();

function save(org: string, recent: Recent) {
  try {
    localStorage.setItem(recentKey(org), JSON.stringify(recent));
  } catch {
    // A browser that blocks the site's storage keeps no record
  }
  listeners.forEach((listener) => listener());
}

/** Records that the page of a dagboard or a brick opened in the org: its id goes first. */
export function recordOpened(org: string, kind: RecentKind, id: string) {
  const recent = readRecent(org);
  if (recent[kind][0] === id) {
    return;
  }
  save(org, { ...recent, [kind]: [id, ...recent[kind].filter((it) => it !== id)].slice(0, RECENT_KEPT) });
}

/** Drops the org's ids of this kind that `exists` doesn't find, such as a deleted dagboard's. */
export function dropMissing(org: string, kind: RecentKind, exists: (id: string) => boolean) {
  const recent = readRecent(org);
  const kept = recent[kind].filter(exists);
  if (kept.length < recent[kind].length) {
    save(org, { ...recent, [kind]: kept });
  }
}

/** Forgets what was opened, in every org, as the user signs out. */
export function forgetRecent() {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    keys.filter((key) => key !== null && (key === RECENT_KEY || key.startsWith(recentKey('')))).forEach((key) => localStorage.removeItem(key!));
  } catch {
    // A browser that blocks the site's storage kept no record
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab's pages
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

/** The org's record, for the org the lists show, which renders again when a page here or in another tab changes it. */
export function useRecent(): Recent {
  const org = listingOrg(useScope());
  return useSyncExternalStore(subscribe, () => readRecent(org));
}

/**
 * Records the dagboard's or the brick's page as it opens, for the org the lists show. A new one,
 * which has no id yet, isn't recorded.
 */
export function useRecordOpened(kind: RecentKind, id: string | undefined) {
  const org = listingOrg(useScope());
  useEffect(() => {
    if (id !== undefined) {
      recordOpened(org, kind, id);
    }
  }, [org, kind, id]);
}
