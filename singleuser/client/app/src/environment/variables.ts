// The variables that the user's own Logic Bricks get as environment variables, such as REGION,
// which a Python brick reads with os.getenv("REGION") and an R brick with Sys.getenv("REGION").
// They're kept in this browser alone, in an IndexedDB database of their own at the app's origin,
// apart from the workspace's: so none of them goes in the workspace, its backups, a bundle, a
// folder or repo it syncs to, or the account service. Settings → Environments edits them, and the
// monoserver's worker reads them as each brick runs (monoserver.worker.ts), so a change applies
// to the next brick that runs, in every tab. Delete your data deletes the database with the rest.

/** A variable: its name, as the brick reads it from its environment, and its value. */
export interface Variable {
  name: string;
  value: string;
}

/** The database the variables are kept in, apart from the workspace's. */
export const ENVIRONMENT_DB = 'dagboard-environment';

/** Its store of variables, by name. */
const VARIABLES = 'variables';

/** The channel a change is said on, so each tab's Settings reads the variables again. */
export const ENVIRONMENT_CHANNEL = 'dagboard-environment';

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB failed'));
  });

/** Where the variables are kept: the database, in `factory`. */
export class VariableStore {
  private readonly factory: () => IDBFactory;

  /** `factory` is the scope's indexedDB by default, read when the store is first used. */
  constructor(factory: () => IDBFactory = () => indexedDB) {
    this.factory = factory;
  }

  /** Every variable, by name. */
  async list(): Promise<Variable[]> {
    return this.inStore('readonly', async (store) => {
      const all = (await done(store.getAll())) as Variable[];
      return all.map(({ name, value }) => ({ name, value })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    });
  }

  /** Saves `variable`, over any of its name. */
  async put(variable: Variable): Promise<void> {
    await this.inStore('readwrite', async (store) => {
      await done(store.put({ name: variable.name, value: variable.value }));
    });
    changed();
  }

  /** Deletes the variable named `name`; one that isn't there is no failure. */
  async delete(name: string): Promise<void> {
    await this.inStore('readwrite', async (store) => {
      await done(store.delete(name));
    });
    changed();
  }

  // Runs `work` on the store in a transaction of `mode`, and closes the database once it's done
  private async inStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => Promise<T>): Promise<T> {
    const opening = this.factory().open(ENVIRONMENT_DB, 1);
    opening.onupgradeneeded = () => {
      if (!opening.result.objectStoreNames.contains(VARIABLES)) {
        opening.result.createObjectStore(VARIABLES, { keyPath: 'name' });
      }
    };
    const db = await done(opening);
    // Another tab's Delete your data, or a later version, may need the database closed
    db.onversionchange = () => db.close();
    try {
      const tx = db.transaction(VARIABLES, mode);
      const completed = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB failed'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB aborted the transaction'));
      });
      const result = await work(tx.objectStore(VARIABLES));
      await completed;
      return result;
    } finally {
      db.close();
    }
  }
}

// Says on the channel that the variables changed, where the scope has one
function changed(): void {
  if (typeof BroadcastChannel !== 'function') return;
  const channel = new BroadcastChannel(ENVIRONMENT_CHANNEL);
  channel.postMessage('changed');
  channel.close();
}

/** Calls `listener` whenever another tab, or this one, changes the variables. Returns how to stop. */
export function onVariablesChange(listener: () => void): () => void {
  if (typeof BroadcastChannel !== 'function') return () => {};
  const channel = new BroadcastChannel(ENVIRONMENT_CHANNEL);
  channel.onmessage = () => listener();
  return () => channel.close();
}

