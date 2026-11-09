// Settings → Privacy's Delete your data and Restore factory settings. The workers and the app's
// other tabs keep the workspace's databases open, and an open database can't be deleted, so the
// page only marks what to clear and reloads. The next page load clears it first, before it starts a
// worker or reads a setting (main.tsx).
//
// Delete your data clears everything this browser keeps for the app's origin: its databases, its
// private files (the origin's file system), its caches but the app's own release, and its local and
// session storage, the AI key with them. A folder or repo the workspace syncs to is the user's own,
// and stays as it is. Restore factory settings clears only the settings this browser keeps in
// local and session storage, and keeps the AI key and the account's sign-in: the workspace, its
// storage and its sources stay as they are, with the tokens their syncs and reads send.

/** Where a page leaves what the next one clears. */
export const CLEAR_KEY = 'dagboard.clear';

/** What a page can ask the next one to clear. */
type Clear = 'everything' | 'settings';

/** The caches of the app's own releases, which hold the app's files and none of the user's. */
const RELEASE_CACHE = /^mq-release:/;

/**
 * What Restore factory settings keeps: the AI key, with the vendor, id and settings beside it, since
 * a key without its vendor reads as the default vendor's and would be sent there; and the account's
 * sign-in.
 */
const KEPT_ON_RESTORE = [
  'microquant.assistant.key', 'microquant.assistant.key-vendor', 'microquant.assistant.key-id', 'microquant.assistant.settings',
  'dagboard.account.signed-in', 'dagboard.fake-account',
];

/**
 * What else it keeps, by prefix: the git hosts' tokens, their Remember and the private sources'
 * tokens, and the drives' sign-ins, which the workspace's storage and sources need.
 */
const KEPT_PREFIXES_ON_RESTORE = ['microquant.git.', 'microquant.drive.'];

/** Whether Restore factory settings keeps the item `key`. */
const keptOnRestore = (key: string): boolean => KEPT_ON_RESTORE.includes(key) || KEPT_PREFIXES_ON_RESTORE.some((prefix) => key.startsWith(prefix));

/** How long a database the app's other tabs keep open is waited for. */
const BLOCKED_WAIT_MS = 5_000;

/** How the page reloads, which tests replace, since a test's page can't reload. */
export const pageReload = { reload: (): void => location.reload() };

/** Asks the next page load to clear `what`, and reloads. */
export function clearOnReload(what: Clear): void {
  try {
    localStorage.setItem(CLEAR_KEY, what);
  } catch {
    // A browser that blocks the site's storage keeps nothing to clear
  }
  pageReload.reload();
}

/** What the page before asked to clear, if anything. */
function asked(): Clear | undefined {
  try {
    const value = localStorage.getItem(CLEAR_KEY);
    return value === 'everything' || value === 'settings' ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The outcome of a clear: done, or blocked by the app's other tabs, which keep a database open. */
type Cleared = 'nothing' | 'cleared' | 'blocked';

/**
 * Clears what the page before asked to, before the app starts. It's `blocked` while another tab
 * of the app keeps a database open: the request stays, so the next load tries again.
 */
export async function clearAsked(browser: Partial<ClearedBrowser> = {}, blockedWaitMs = BLOCKED_WAIT_MS): Promise<Cleared> {
  const what = asked();
  if (what === undefined) {
    return 'nothing';
  }
  const { local, session, indexedDB: databases, caches: cacheStorage, storage } = { ...defaultBrowser(), ...browser };
  if (what === 'settings') {
    clearStorage(local, keptOnRestore);
    clearStorage(session, keptOnRestore);
    return 'cleared';
  }
  const deleted = await deleteDatabases(databases, blockedWaitMs);
  await Promise.all([clearCaches(cacheStorage), clearFiles(storage)]);
  if (deleted === 'blocked') {
    return 'blocked';
  }
  clearStorage(session, () => false);
  // Last, since it holds the request
  clearStorage(local, () => false);
  return 'cleared';
}

/** The parts of the browser a clear touches, which tests replace. */
export interface ClearedBrowser {
  local: Storage | undefined;
  session: Storage | undefined;
  indexedDB: IDBFactory | undefined;
  caches: CacheStorage | undefined;
  storage: StorageManager | undefined;
}

function defaultBrowser(): ClearedBrowser {
  const get = <T>(read: () => T): T | undefined => {
    try {
      return read();
    } catch {
      return undefined;
    }
  };
  return {
    local: get(() => localStorage),
    session: get(() => sessionStorage),
    indexedDB: get(() => indexedDB),
    caches: get(() => caches),
    storage: get(() => navigator.storage),
  };
}

/** Removes every key of `storage` but those `kept` says to keep. */
function clearStorage(storage: Storage | undefined, kept: (key: string) => boolean): void {
  if (storage === undefined) return;
  try {
    for (const key of Object.keys(storage)) {
      if (!kept(key)) {
        storage.removeItem(key);
      }
    }
  } catch {
    // A browser that blocks the site's storage has nothing in it to clear
  }
}

/** Deletes every database of the origin, or says one is blocked by another tab. */
async function deleteDatabases(factory: IDBFactory | undefined, waitMs: number): Promise<'deleted' | 'blocked'> {
  if (factory === undefined) return 'deleted';
  let names: string[];
  try {
    names = (await factory.databases()).flatMap(({ name }) => (name === undefined ? [] : [name]));
  } catch {
    return 'deleted';
  }
  const outcomes = await Promise.all(names.map((name) => deleteDatabase(factory, name, waitMs)));
  return outcomes.includes('blocked') ? 'blocked' : 'deleted';
}

function deleteDatabase(factory: IDBFactory, name: string, waitMs: number): Promise<'deleted' | 'blocked'> {
  return new Promise((resolve) => {
    const request = factory.deleteDatabase(name);
    // It's deleted once the tab that keeps it open closes it, unless that takes too long
    const timer = setTimeout(() => resolve('blocked'), waitMs);
    const done = (outcome: 'deleted' | 'blocked') => {
      clearTimeout(timer);
      resolve(outcome);
    };
    request.onsuccess = () => done('deleted');
    request.onerror = () => done('deleted');
    request.onblocked = () => {
      // Wait for the success that follows when the other tab lets go
    };
  });
}

/** Deletes the origin's caches, but the app's own release. */
async function clearCaches(cacheStorage: CacheStorage | undefined): Promise<void> {
  if (cacheStorage === undefined) return;
  try {
    const names = await cacheStorage.keys();
    await Promise.all(names.filter((name) => !RELEASE_CACHE.test(name)).map((name) => cacheStorage.delete(name)));
  } catch {
    // Caches the browser won't list hold nothing to clear
  }
}

/** Deletes the files of the origin's private file system. */
async function clearFiles(storage: StorageManager | undefined): Promise<void> {
  if (storage?.getDirectory === undefined) return;
  try {
    const root = await storage.getDirectory();
    const names: string[] = [];
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) {
      names.push(name);
    }
    await Promise.all(names.map((name) => root.removeEntry(name, { recursive: true })));
  } catch {
    // A browser without one, or one that won't list it, keeps no files of the app's
  }
}
