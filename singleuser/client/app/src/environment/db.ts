// The database that keeps what the user's own Logic Bricks get from this browser, apart from the
// workspace's: the variables, the secrets, each value encrypted, and the vault, the key that
// encrypts them, wrapped by the passphrase and each passkey (variables.ts, secrets.ts).

/** The database, apart from the workspace's. */
export const ENVIRONMENT_DB = 'dagboard-environment';

/** Its stores: the variables and the secrets by name, and the vault's one record. */
export type EnvironmentStore = 'variables' | 'secrets' | 'vault';

const STORES: Record<EnvironmentStore, string | undefined> = { variables: 'name', secrets: 'name', vault: undefined };

/** The channel a change is said on, so each tab's Settings reads them again. */
export const ENVIRONMENT_CHANNEL = 'dagboard-environment';

/** A request's result, once it has succeeded. */
export const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB failed'));
  });

/** Runs `work` on `name`'s store in a transaction of `mode`, and closes the database once it's done. */
export async function inEnvironmentStore<T>(factory: IDBFactory, name: EnvironmentStore, mode: IDBTransactionMode, work: (store: IDBObjectStore) => Promise<T>): Promise<T> {
  const opening = factory.open(ENVIRONMENT_DB, 2);
  opening.onupgradeneeded = () => {
    for (const [store, keyPath] of Object.entries(STORES)) {
      if (!opening.result.objectStoreNames.contains(store)) {
        opening.result.createObjectStore(store, keyPath === undefined ? undefined : { keyPath });
      }
    }
  };
  const db = await done(opening);
  // Another tab's Delete your data, or a later version, may need the database closed
  db.onversionchange = () => db.close();
  try {
    const tx = db.transaction(name, mode);
    const completed = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB aborted the transaction'));
    });
    const result = await work(tx.objectStore(name));
    await completed;
    return result;
  } finally {
    db.close();
  }
}

/** Says on the channel that what the database keeps changed, where the scope has one. */
export function sayChanged(): void {
  if (typeof BroadcastChannel !== 'function') return;
  const channel = new BroadcastChannel(ENVIRONMENT_CHANNEL);
  channel.postMessage('changed');
  channel.close();
}

/** Calls `listener` whenever another tab, or this one, changes what the database keeps. Returns how to stop. */
export function onEnvironmentChange(listener: () => void): () => void {
  if (typeof BroadcastChannel !== 'function') return () => {};
  const channel = new BroadcastChannel(ENVIRONMENT_CHANNEL);
  channel.onmessage = () => listener();
  return () => channel.close();
}
