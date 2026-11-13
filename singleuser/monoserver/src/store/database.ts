// The IndexedDB database behind the object store: an `objects` store keyed by
// (type, id), and a `data` store of files kept as bytes, at a schema version that forward
// migrations bring every stored workspace up to.

import { Code, RpcError } from '@microquant/contracts/rpc';
import { BROWSER_STORAGE_ERROR_DOMAIN, isQuotaExceeded, STORAGE_FULL } from '@microquant/contracts/storage';
import { messageOf } from '../errors.ts';

/** The object store's records, keyed by [type, id]. */
export const OBJECTS = 'objects';

/** Data files, kept as bytes and keyed by path, such as a bundle's `data/`. */
export const DATA = 'data';

/**
 * One step of the schema: what upgrading from the version before it does. It runs in the
 * upgrade's versionchange transaction, so it can create stores and indexes, and rewrite records
 * with requests made from each other's callbacks.
 */
export type Migration = (db: IDBDatabase, tx: IDBTransaction) => void;

/** The schema, one step per version: a database's version is how many steps it has had. */
export const MIGRATIONS: readonly Migration[] = [
  // 1: the objects
  (db) => {
    db.createObjectStore(OBJECTS, { keyPath: ['type', 'id'] });
  },
  // 2: the data files
  (db) => {
    db.createObjectStore(DATA, { keyPath: 'path' });
  },
];

export const SCHEMA_VERSION = MIGRATIONS.length;

/**
 * Opens the database at the version `migrations` gives, running the steps it hasn't had. Fails
 * with a VersionError when a newer release has already upgraded it. While another tab holds it
 * open at an older version, the upgrade waits until that tab closes it, which the store does
 * when it's asked to (onversionchange).
 */
export function openDatabase(factory: IDBFactory, name: string, migrations: readonly Migration[] = MIGRATIONS): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, migrations.length);
    request.onupgradeneeded = (event) => {
      for (let version = event.oldVersion; version < migrations.length; version++) {
        migrations[version](request.result, request.transaction!);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Resolves to a request's result. In a transaction, make the next request when it resolves. */
export function settle<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Resolves once the transaction commits, and rejects if it aborts. */
export function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new DOMException('The transaction was aborted', 'AbortError'));
  });
}

/** What the store says when the browser refuses a write for want of storage, whose own message is often empty. */
export const STORAGE_FULL_MESSAGE = 'The browser has run out of storage for this site. Free up space on the device, or use a normal window instead of a private one, then try again.';

/**
 * IndexedDB's failure as the store's callers get it: RESOURCE_EXHAUSTED with STORAGE_FULL for a
 * write the browser refused for want of storage, so the app can say so in the user's language,
 * and INTERNAL with IndexedDB's own message for anything else.
 */
export function storageFailure(err: unknown): RpcError {
  if (isQuotaExceeded(err)) {
    return new RpcError(Code.RESOURCE_EXHAUSTED, STORAGE_FULL_MESSAGE, [
      { '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: STORAGE_FULL, domain: BROWSER_STORAGE_ERROR_DOMAIN, metadata: {} },
    ]);
  }
  return new RpcError(Code.INTERNAL, `IndexedDB: ${messageOf(err)}`);
}
