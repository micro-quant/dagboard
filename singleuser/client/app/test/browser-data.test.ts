// @vitest-environment jsdom
// What Settings → Privacy's Delete your data and Restore factory settings clear on the next load:
// nothing unless asked; the settings in local and session storage but the AI key with its vendor,
// the git hosts' tokens, the drives' sign-ins and the account's sign-in; or everything, the databases, the caches but the release's, the private
// files and both storages; and, while another tab keeps a database open, that it's blocked and
// asks again on the next load.
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { CLEAR_KEY, clearAsked, type ClearedBrowser } from '../src/browser-data.ts';

/** A browser's Cache Storage, with the caches named. */
function fakeCaches(names: string[]): CacheStorage & { names: string[] } {
  const caches = {
    names: [...names],
    keys: async () => [...caches.names],
    delete: async (name: string) => {
      caches.names = caches.names.filter((it) => it !== name);
      return true;
    },
  };
  return caches as unknown as CacheStorage & { names: string[] };
}

/** The origin's private file system, with these entries at its root. */
function fakeFiles(names: string[]): StorageManager & { names: string[] } {
  const files = {
    names: [...names],
    getDirectory: async () => ({
      async *keys() {
        yield* files.names;
      },
      removeEntry: async (name: string, options?: { recursive?: boolean }) => {
        expect(options?.recursive).toBe(true);
        files.names = files.names.filter((it) => it !== name);
      },
    }),
  };
  return files as unknown as StorageManager & { names: string[] };
}

/** Opens `name` in `factory` with a store and a record, and closes it unless `keepOpen`. */
function database(factory: IDBFactory, name: string, keepOpen = false): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('objects').put('kept', 'a');
    request.onsuccess = () => {
      if (!keepOpen) request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
}

const names = async (factory: IDBFactory) => (await factory.databases()).map(({ name }) => name).sort();

function browser(): ClearedBrowser & { indexedDB: IDBFactory; caches: CacheStorage & { names: string[] }; storage: StorageManager & { names: string[] } } {
  return {
    local: localStorage,
    session: sessionStorage,
    indexedDB: new IDBFactory(),
    caches: fakeCaches(['mq-release:app:' + 'a'.repeat(64), 'pyodide-packages', 'user-results']),
    storage: fakeFiles(['workspace', 'results.bin']),
  };
}

describe('clearing what Settings → Privacy asked', () => {
  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('clears nothing unless asked', async () => {
    const parts = browser();
    await database(parts.indexedDB, 'workspace');
    localStorage.setItem('microquant.home', '{"startPage":"recent"}');
    expect(await clearAsked(parts, 50)).toBe('nothing');
    expect(localStorage.getItem('microquant.home')).not.toBeNull();
    expect(await names(parts.indexedDB)).toEqual(['workspace']);
    expect(parts.caches.names).toHaveLength(3);
    expect(parts.storage.names).toEqual(['workspace', 'results.bin']);
  });

  it('restores the settings in local and session storage, keeping the AI key, the sign-in, the workspace and its files', async () => {
    const parts = browser();
    await database(parts.indexedDB, 'workspace');
    localStorage.setItem('microquant.home', '{"startPage":"recent"}');
    localStorage.setItem('microquant.errorReports', 'off');
    localStorage.setItem('dagboard.account.signed-in', '1');
    sessionStorage.setItem('microquant.assistant.key', 'sk-test');
    sessionStorage.setItem('share-dialog-tab', 'link');
    localStorage.setItem(CLEAR_KEY, 'settings');

    expect(await clearAsked(parts, 50)).toBe('cleared');
    expect(Object.keys(localStorage)).toEqual(['dagboard.account.signed-in']);
    expect(Object.keys(sessionStorage)).toEqual(['microquant.assistant.key']);
    expect(await names(parts.indexedDB)).toEqual(['workspace']);
    expect(parts.caches.names).toHaveLength(3);
    expect(parts.storage.names).toEqual(['workspace', 'results.bin']);
  });

  it("keeps another vendor's AI key that vendor's, with its id and settings, so it never reads as the default vendor's", async () => {
    const parts = browser();
    const key = { 'microquant.assistant.key': 'sk-proj-test', 'microquant.assistant.key-vendor': 'openai', 'microquant.assistant.key-id': 'id-1' };
    const settings = '{"vendor":"openai","model":"gpt-5.5","remember":true}';
    for (const [item, value] of Object.entries(key)) {
      localStorage.setItem(item, value);
      sessionStorage.setItem(item, value);
    }
    localStorage.setItem('microquant.assistant.settings', settings);
    localStorage.setItem('microquant.home', '{"startPage":"recent"}');
    localStorage.setItem(CLEAR_KEY, 'settings');

    expect(await clearAsked(parts, 50)).toBe('cleared');
    expect(Object.fromEntries(Object.entries(localStorage))).toEqual({ ...key, 'microquant.assistant.settings': settings });
    expect(Object.fromEntries(Object.entries(sessionStorage))).toEqual(key);
  });

  it("keeps the git hosts' and the private sources' tokens, their Remember and the drives' sign-ins, which the storage and sources need", async () => {
    const parts = browser();
    const kept = {
      'microquant.git.github.token': 'ghp-test',
      'microquant.git.https://git.example.com.token': 'server-test',
      'microquant.git.settings': '{"github":{"remember":true},"https://git.example.com":{"remember":true}}',
      'microquant.git.sources': '{"github/me/private":"ghp-source"}',
      'microquant.drive.google': '{"token":"drive-test"}',
    };
    for (const [item, value] of Object.entries(kept)) {
      localStorage.setItem(item, value);
    }
    sessionStorage.setItem('microquant.git.github.token', 'ghp-test');
    localStorage.setItem('microquant.home', '{"startPage":"recent"}');
    localStorage.setItem(CLEAR_KEY, 'settings');

    expect(await clearAsked(parts, 50)).toBe('cleared');
    expect(Object.fromEntries(Object.entries(localStorage))).toEqual(kept);
    expect(Object.keys(sessionStorage)).toEqual(['microquant.git.github.token']);
  });

  it("deletes everything: the databases, the caches but the release's, the private files and both storages, the AI key with them", async () => {
    const parts = browser();
    await database(parts.indexedDB, 'workspace');
    await database(parts.indexedDB, 'workspace-device');
    localStorage.setItem('microquant.home', '{"startPage":"recent"}');
    sessionStorage.setItem('microquant.assistant.key', 'sk-test');
    localStorage.setItem('microquant.git.github.token', 'ghp-test');
    localStorage.setItem(CLEAR_KEY, 'everything');

    expect(await clearAsked(parts, 50)).toBe('cleared');
    expect(await names(parts.indexedDB)).toEqual([]);
    expect(parts.caches.names).toEqual(['mq-release:app:' + 'a'.repeat(64)]);
    expect(parts.storage.names).toEqual([]);
    expect(Object.keys(localStorage)).toEqual([]);
    expect(Object.keys(sessionStorage)).toEqual([]);
    // Done, so the next load clears nothing
    expect(await clearAsked(parts, 50)).toBe('nothing');
  });

  it('is blocked while another tab keeps a database open, and asks again on the next load', async () => {
    const parts = browser();
    const open = await database(parts.indexedDB, 'workspace', true);
    localStorage.setItem(CLEAR_KEY, 'everything');

    expect(await clearAsked(parts, 50)).toBe('blocked');
    expect(localStorage.getItem(CLEAR_KEY)).toBe('everything');

    // Once the other tab lets go, the next load finishes
    open.close();
    expect(await clearAsked(parts, 50)).toBe('cleared');
    expect(await names(parts.indexedDB)).toEqual([]);
    expect(localStorage.getItem(CLEAR_KEY)).toBeNull();
  });
});
