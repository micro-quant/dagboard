// What was opened recently: the ids of the dagboards and bricks whose page opened,
// newest first, at most 10 of each. It's a convenience of this browser, as the key's settings are,
// so it's in the app's localStorage, and ui-core's UserSettings don't change. The sidebar lists the
// first few that still exist and drops the others from it, and the home's Recent dagboards
// lists them in that order.
import { useEffect, useSyncExternalStore } from 'react';

/** Where the record is kept. */
export const RECENT_KEY = 'microquant.recent';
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

function load(): string | null {
  try {
    return localStorage.getItem(RECENT_KEY);
  } catch {
    // A browser that blocks the site's storage keeps no record
    return null;
  }
}

// The record last read, so that each read of the same text gives the same object
let last: { raw: string | null; recent: Recent } | undefined;

/** The record, as this browser keeps it. */
export function readRecent(): Recent {
  const raw = load();
  if (last === undefined || last.raw !== raw) {
    last = { raw, recent: parse(raw) };
  }
  return last.recent;
}

const listeners = new Set<() => void>();

function save(recent: Recent) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
  } catch {
    // A browser that blocks the site's storage keeps no record
  }
  listeners.forEach((listener) => listener());
}

/** Records that the page of a dagboard or a brick opened: its id goes first. */
export function recordOpened(kind: RecentKind, id: string) {
  const recent = readRecent();
  if (recent[kind][0] === id) {
    return;
  }
  save({ ...recent, [kind]: [id, ...recent[kind].filter((it) => it !== id)].slice(0, RECENT_KEPT) });
}

/** Drops the ids of this kind that `exists` doesn't find, such as a deleted dagboard's. */
export function dropMissing(kind: RecentKind, exists: (id: string) => boolean) {
  const recent = readRecent();
  const kept = recent[kind].filter(exists);
  if (kept.length < recent[kind].length) {
    save({ ...recent, [kind]: kept });
  }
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

/** The record, which renders again when a page here or in another tab changes it. */
export function useRecent(): Recent {
  return useSyncExternalStore(subscribe, readRecent);
}

/** Records the dagboard's or the brick's page as it opens. A new one, which has no id yet, isn't recorded. */
export function useRecordOpened(kind: RecentKind, id: string | undefined) {
  useEffect(() => {
    if (id !== undefined) {
      recordOpened(kind, id);
    }
  }, [kind, id]);
}
