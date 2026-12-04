// The variables that the user's own Logic Bricks get as environment variables, such as REGION,
// which a Python brick reads with os.getenv("REGION") and an R brick with Sys.getenv("REGION").
// They're kept in this browser alone, in an IndexedDB database of their own at the app's origin,
// apart from the workspace's: so none of them goes in the workspace, its backups, a bundle, a
// folder or repo it syncs to, or the account service. Settings → Environments edits them, and the
// monoserver's worker reads them as each brick runs (monoserver.worker.ts), so a change applies
// to the next brick that runs, in every tab. Delete your data deletes the database with the rest.

import { done, inEnvironmentStore, onEnvironmentChange, sayChanged } from './db.ts';

export { ENVIRONMENT_DB } from './db.ts';

/** A variable: its name, as the brick reads it from its environment, and its value. */
export interface Variable {
  name: string;
  value: string;
}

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
    sayChanged();
  }

  /** Deletes the variable named `name`; one that isn't there is no failure. */
  async delete(name: string): Promise<void> {
    await this.inStore('readwrite', async (store) => {
      await done(store.delete(name));
    });
    sayChanged();
  }

  private inStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => Promise<T>): Promise<T> {
    return inEnvironmentStore(this.factory(), 'variables', mode, work);
  }
}

/** Calls `listener` whenever another tab, or this one, changes the variables or the secrets. Returns how to stop. */
export const onVariablesChange = onEnvironmentChange;
