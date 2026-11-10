// @vitest-environment jsdom
// The check a load runs before the app starts: a browser that blocks the site from storing data,
// whose local storage throws on reading or is turned off, or that has no IndexedDB, is blocked;
// and the page that says so, in the app's place and the splash's, with a button that tries again.
import { IDBFactory } from 'fake-indexeddb';
import { SPLASH_ID } from '@microquant/ui-kit/core/common/common-loaders/brand-loader.ts';
import { afterEach, describe, expect, it } from 'vitest';
import { showStorageBlocked, storageBlocked, type StorageScope } from '../src/storage-blocked.ts';

/** A page whose `localStorage` throws on reading, as a browser that blocks the site's storage does. */
function blockedScope(): StorageScope {
  return Object.defineProperties({}, {
    localStorage: {
      get: () => {
        throw new DOMException("Failed to read the 'localStorage' property from 'Window': Access is denied for this document.", 'SecurityError');
      },
    },
    indexedDB: { value: new IDBFactory() },
  }) as StorageScope;
}

describe('storageBlocked', () => {
  it("isn't for a browser that lets the site store data", () => {
    expect(storageBlocked({ localStorage, indexedDB: new IDBFactory() })).toBe(false);
  });

  it('is for a browser whose local storage throws on reading', () => {
    expect(storageBlocked(blockedScope())).toBe(true);
  });

  it('is for a browser with local storage turned off', () => {
    expect(storageBlocked({ localStorage: null, indexedDB: new IDBFactory() })).toBe(true);
  });

  it('is for a browser with no IndexedDB', () => {
    expect(storageBlocked({ localStorage })).toBe(true);
    expect(storageBlocked({ localStorage, indexedDB: null })).toBe(true);
  });
});

describe('showStorageBlocked', () => {
  afterEach(() => document.body.replaceChildren());

  it("says, in the app's place, what's blocked and what to do, with a button that tries again", () => {
    const splash = Object.assign(document.createElement('div'), { id: SPLASH_ID });
    const root = document.createElement('div');
    root.append(document.createElement('main'));
    document.body.append(splash, root);
    showStorageBlocked(root);
    expect(document.getElementById(SPLASH_ID)).toBeNull();
    const alert = root.querySelector('[role="alert"]');
    expect(root.children).toHaveLength(1);
    expect(alert?.textContent).toContain('This browser blocks the site from storing data');
    expect(alert?.textContent).toContain("Allow this site to save cookies and site data in the browser's settings");
    expect(alert?.querySelector('button')?.textContent).toBe('Try again');
  });

  it('does nothing without a root', () => {
    expect(() => showStorageBlocked(null)).not.toThrow();
  });
});
