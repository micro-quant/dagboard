// Where the browser keeps each dagboard's graph layout: by its org, bucket and name, and a
// new dagboard's in memory only while it's open. Apart from the layout's hook, so the dagboard page,
// its save and its deletion use it without the graph's code.
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';

import type { AdditionalNodeProps } from './graph-model.ts';

/** A dagboard, as its layout is kept: by its org, its bucket (its source) and its name */
export interface LayoutPlace {
  org: string;
  bucket: string;
  id: string;
}

/** Where the browser keeps a dagboard's layout */
export const storedLayoutKey = ({ org, bucket, id }: LayoutPlace) =>
  `${org}/${bucket}/${id}-additional-node-props`;

/**
 * Where the browser kept a dagboard's layout by its name alone in earlier versions, which the dagboards of
 * the workspace's own bucket read once
 */
export const legacyLayoutKey = (dashboardId: string) =>
  `${dashboardId}-additional-node-props`;

type Layout = Record<number, AdditionalNodeProps>;

// A new dagboard's layout, kept in memory only while it's open: it's a new one each time it opens,
// as it is after a reload
const newLayouts = new Map<string, Layout>();

// A saved dagboard's layout the browser refused to keep, as it does once the site's storage is
// full, kept in memory for as long as the page is open, so the graph keeps its places. A later
// write the browser keeps, or a reset, replaces it.
const unkept = new Map<string, Layout>();

const isNew = (place: LayoutPlace) => place.id === NEW_PAGE_ID;

function storage(): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

// Keeps `value` at `key`, and whether the browser kept it: a full or blocked storage keeps nothing
function keep(key: string, value: string): boolean {
  try {
    const kept = storage();
    kept?.setItem(key, value);
    return kept !== undefined;
  } catch {
    return false;
  }
}

/**
 * The dagboard's layout, if it has one: a new dagboard's while it's open, else as the browser keeps
 * it, or, for a dagboard of the workspace's own bucket (`legacy`), as it kept it by its name alone,
 * which moves to its own key
 */
export function readLayout(place: LayoutPlace, legacy = false): Layout | undefined {
  if (isNew(place)) {
    return newLayouts.get(storedLayoutKey(place));
  }
  const page = unkept.get(storedLayoutKey(place));
  if (page !== undefined) {
    return page;
  }
  const kept = storage();
  let value = kept?.getItem(storedLayoutKey(place)) ?? null;
  const old = legacy ? (kept?.getItem(legacyLayoutKey(place.id)) ?? null) : null;
  if (kept && old !== null) {
    if (value === null) {
      value = old;
      // Moved only once its own key has it, so it's never lost
      if (!keep(storedLayoutKey(place), old)) {
        return JSON.parse(value) as Layout;
      }
    }
    kept.removeItem(legacyLayoutKey(place.id));
  }
  return value === null ? undefined : (JSON.parse(value) as Layout);
}

/**
 * Keeps the dagboard's layout: in the browser's storage, or, where the browser refuses it, for as
 * long as the page is open. It never throws, since the layout is only where the graph puts things.
 */
export function writeLayout(place: LayoutPlace, layout: Layout) {
  const key = storedLayoutKey(place);
  if (isNew(place)) {
    newLayouts.set(key, layout);
  } else if (keep(key, JSON.stringify(layout))) {
    unkept.delete(key);
  } else {
    unkept.set(key, layout);
  }
}

/** Forgets the dagboard's layout, as a Reset layout does, and as it's deleted */
export function forgetLayout(place: LayoutPlace, legacy = false) {
  if (isNew(place)) {
    newLayouts.delete(storedLayoutKey(place));
    return;
  }
  unkept.delete(storedLayoutKey(place));
  storage()?.removeItem(storedLayoutKey(place));
  if (legacy) {
    storage()?.removeItem(legacyLayoutKey(place.id));
  }
}

/**
 * Gives the dagboard saved as `to` the layout of `from`, the dagboard it was saved from, as a save,
 * a save under another name or a duplicate does. A new dagboard's goes, since it's saved.
 * The layout kept for `to` before goes in any case: it's a dagboard the save replaced, whose node
 * ids say nothing of the saved one's nodes, so a dagboard saved from one with no layout gets the
 * automatic one. A dagboard of the workspace's own bucket, `ownBucket`, may have its layout kept by
 * its name alone, which counts as its own.
 */
export function carryLayout(
  from: LayoutPlace,
  to: LayoutPlace,
  ownBucket?: string
) {
  if (storedLayoutKey(from) === storedLayoutKey(to)) {
    return;
  }
  const layout = readLayout(from, from.bucket === ownBucket);
  forgetLayout(to, to.bucket === ownBucket);
  if (layout !== undefined) {
    writeLayout(to, layout);
  }
  if (isNew(from)) {
    forgetLayout(from);
  }
}

/** Forgets the new dagboards' layouts, as a new dagboard closes: it's a new one each time it opens */
export function forgetNewLayouts() {
  newLayouts.clear();
}
