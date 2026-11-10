// @vitest-environment jsdom
// Where the browser keeps each dagboard's graph layout: apart for each org, bucket and name,
// a new dagboard's only while it's open, carried to the dagboard it's saved as, and the layout kept
// by name alone read once by the workspace's own bucket.
import { NEW_PAGE_ID } from '@microquant/ui-kit/core/utils/constants.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AdditionalNodeProps } from './graph-model.ts';
import {
  carryLayout,
  forgetLayout,
  forgetNewLayouts,
  legacyLayoutKey,
  readLayout,
  storedLayoutKey,
  writeLayout,
} from './layout-storage.ts';

const at = (x: number, y: number): Record<number, AdditionalNodeProps> => ({
  1: { position: { x, y }, targetPosition: 'left', sourcePosition: 'right' },
});

const SALES = { org: 'acme', bucket: 'mine', id: 'Sales' };
const NEW = { org: 'acme', bucket: 'mine', id: NEW_PAGE_ID };

afterEach(() => {
  localStorage.clear();
  forgetNewLayouts();
});

describe("a dagboard's graph layout", () => {
  it('is kept apart for dagboards of the same name in other buckets or orgs', () => {
    writeLayout(SALES, at(5000, 5000));
    expect(readLayout(SALES)).toEqual(at(5000, 5000));
    expect(readLayout({ ...SALES, bucket: 'repo' })).toBeUndefined();
    expect(readLayout({ ...SALES, org: 'other' })).toBeUndefined();
    expect(localStorage.getItem(storedLayoutKey(SALES))).not.toBeNull();
  });

  it("keeps a new dagboard's in memory only, until it closes", () => {
    writeLayout(NEW, at(5000, 5000));
    expect(readLayout(NEW)).toEqual(at(5000, 5000));
    expect(localStorage.length).toBe(0);
    forgetNewLayouts();
    expect(readLayout(NEW)).toBeUndefined();
  });

  it("carries a new dagboard's to the dagboard it's saved as, and forgets the new one's", () => {
    writeLayout(NEW, at(5000, 5000));
    carryLayout(NEW, SALES);
    expect(readLayout(SALES)).toEqual(at(5000, 5000));
    expect(readLayout(NEW)).toBeUndefined();
  });

  it('carries a saved one to the dagboard saved under another name, and keeps its own', () => {
    writeLayout(SALES, at(96, 48));
    const copy = { ...SALES, id: 'Sales 2' };
    carryLayout(SALES, copy);
    expect(readLayout(copy)).toEqual(at(96, 48));
    expect(readLayout(SALES)).toEqual(at(96, 48));
    // Saved where it was, it stays as it is
    carryLayout(SALES, { ...SALES });
    expect(readLayout(SALES)).toEqual(at(96, 48));
  });

  it('forgets the layout of the dagboard a save replaces, when the one saved has none', () => {
    const copy = { ...SALES, id: 'Sales 2' };
    writeLayout(copy, at(96, 48));
    carryLayout(SALES, copy);
    expect(readLayout(copy)).toBeUndefined();
    expect(readLayout(SALES)).toBeUndefined();
    // Nor does a new dagboard saved over it keep it
    writeLayout(copy, at(96, 48));
    carryLayout(NEW, copy);
    expect(readLayout(copy)).toBeUndefined();
    // One saved from a dagboard with a layout has that one
    writeLayout(copy, at(96, 48));
    writeLayout(SALES, at(5, 5));
    carryLayout(SALES, copy);
    expect(readLayout(copy)).toEqual(at(5, 5));
  });

  it("forgets the replaced one's kept by name alone, and carries the saved one's, in the workspace's own bucket", () => {
    const repo = { ...SALES, bucket: 'repo' };
    localStorage.setItem(legacyLayoutKey('Sales'), JSON.stringify(at(1, 2)));
    carryLayout(repo, SALES, 'mine');
    expect(readLayout(SALES, true)).toBeUndefined();
    expect(localStorage.getItem(legacyLayoutKey('Sales'))).toBeNull();
    // Saved from a dagboard whose layout is kept by its name alone, the saved one has it
    localStorage.setItem(legacyLayoutKey('Sales'), JSON.stringify(at(7, 8)));
    carryLayout(SALES, repo, 'mine');
    expect(readLayout(repo)).toEqual(at(7, 8));
    expect(readLayout(SALES)).toEqual(at(7, 8));
  });

  it("reads the one kept by name alone once, for the workspace's own bucket only", () => {
    localStorage.setItem(legacyLayoutKey('Sales'), JSON.stringify(at(7, 8)));
    expect(readLayout({ ...SALES, bucket: 'repo' })).toBeUndefined();
    expect(readLayout(SALES, true)).toEqual(at(7, 8));
    // Moved to its own key
    expect(localStorage.getItem(legacyLayoutKey('Sales'))).toBeNull();
    expect(readLayout(SALES)).toEqual(at(7, 8));
    // A dagboard's own layout wins, and the old one goes all the same
    localStorage.setItem(legacyLayoutKey('Sales'), JSON.stringify(at(1, 2)));
    expect(readLayout(SALES, true)).toEqual(at(7, 8));
    expect(localStorage.getItem(legacyLayoutKey('Sales'))).toBeNull();
  });

  it('forgets it, and the one kept by name alone for the workspace bucket', () => {
    writeLayout(SALES, at(1, 1));
    localStorage.setItem(legacyLayoutKey('Sales'), JSON.stringify(at(1, 2)));
    forgetLayout(SALES, true);
    expect(readLayout(SALES)).toBeUndefined();
    expect(localStorage.getItem(legacyLayoutKey('Sales'))).toBeNull();
  });
});

describe("a dagboard's graph layout, where the browser's storage is full", () => {
  // Every write the browser refuses, as it does once the site's storage is full
  const full = () =>
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    });

  afterEach(() => {
    vi.restoreAllMocks();
    forgetLayout(SALES);
    forgetLayout({ ...SALES, id: 'Sales 2' });
  });

  it('is kept for as long as the page is open, and nothing throws', () => {
    full();
    expect(() => writeLayout(SALES, at(5, 5))).not.toThrow();
    expect(readLayout(SALES)).toEqual(at(5, 5));
  });

  it("is carried to the dagboard it's saved as, so the save goes on", () => {
    writeLayout(NEW, at(5, 5));
    full();
    expect(() => carryLayout(NEW, SALES)).not.toThrow();
    expect(readLayout(SALES)).toEqual(at(5, 5));
    expect(() => carryLayout(SALES, { ...SALES, id: 'Sales 2' })).not.toThrow();
    expect(readLayout({ ...SALES, id: 'Sales 2' })).toEqual(at(5, 5));
  });

  it('keeps the one kept by name alone where it is, until it can move', () => {
    localStorage.setItem(legacyLayoutKey('Sales'), JSON.stringify(at(7, 8)));
    full();
    expect(readLayout(SALES, true)).toEqual(at(7, 8));
    expect(localStorage.getItem(legacyLayoutKey('Sales'))).not.toBeNull();
    vi.restoreAllMocks();
    expect(readLayout(SALES, true)).toEqual(at(7, 8));
    expect(localStorage.getItem(legacyLayoutKey('Sales'))).toBeNull();
  });

  it('is replaced by a later one the browser keeps, and forgotten as a reset does', () => {
    full();
    writeLayout(SALES, at(5, 5));
    vi.restoreAllMocks();
    writeLayout(SALES, at(6, 6));
    expect(readLayout(SALES)).toEqual(at(6, 6));
    full();
    writeLayout(SALES, at(7, 7));
    forgetLayout(SALES);
    expect(readLayout(SALES)).toBeUndefined();
  });
});
