// The secrets that the user's own Logic Bricks use, such as an API key: kept in this browser
// alone, in the environment's database (db.ts), apart from the workspace, each value encrypted by
// the vault (vault.ts). The monoserver's worker reads their placeholders here, never their values.
//
// - **What a brick sees.** Each secret has a placeholder, `mqsec_` and 32 random letters and
//   digits, as the multi-user edition's secrets do, which the brick gets in its environment
//   variable in place of the value (monoserver.worker.ts). A request that carries it goes out
//   through the hosts' frame, and the window puts the value in only where the request's host is
//   one of the secret's allowed hosts (egress-window.ts).

import { done, inEnvironmentStore, sayChanged } from './db.ts';

/** What a secret's placeholder starts with, as the multi-user edition's do. */
export const PLACEHOLDER_PREFIX = 'mqsec_';

/** What the browser keeps of a secret that it may read without the vault: its name, its allowed hosts and its placeholder. */
export interface SecretInfo {
  name: string;
  hosts: string[];
  placeholder: string;
}

/** A secret as it's stored: with its value encrypted. */
export interface SecretRecord extends SecretInfo {
  iv: Uint8Array;
  value: Uint8Array;
}

/** The vault's key, encrypted under another. */
export interface Wrapped {
  iv: Uint8Array;
  key: Uint8Array;
}

/** The vault's record: its key, wrapped by the passphrase and by each passkey. */
export interface VaultRecord {
  passphrase: Wrapped & { salt: Uint8Array; iterations: number };
  passkeys: (Wrapped & { id: Uint8Array; salt: Uint8Array })[];
}

/** The vault's one record's key in its store. */
const VAULT = 'vault';

/** Where the secrets and the vault are kept: the environment's database, in `factory`. */
export class SecretStore {
  private readonly factory: () => IDBFactory;

  /** `factory` is the scope's indexedDB by default, read when the store is first used. */
  constructor(factory: () => IDBFactory = () => indexedDB) {
    this.factory = factory;
  }

  /** Every secret's name, allowed hosts and placeholder, by name, without its value. */
  async list(): Promise<SecretInfo[]> {
    return (await this.records()).map(({ name, hosts, placeholder }) => ({ name, hosts: [...hosts], placeholder }));
  }

  /** Every secret as it's stored, by name. */
  async records(): Promise<SecretRecord[]> {
    const all = await inEnvironmentStore(this.factory(), 'secrets', 'readonly', async (store) => (await done(store.getAll())) as SecretRecord[]);
    return all.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  /** Saves a secret as it's stored, over any of its name. */
  async put(record: SecretRecord): Promise<void> {
    await inEnvironmentStore(this.factory(), 'secrets', 'readwrite', async (store) => void (await done(store.put(record))));
    sayChanged();
  }

  /** Deletes the secret named `name`; one that isn't there is no failure. */
  async delete(name: string): Promise<void> {
    await inEnvironmentStore(this.factory(), 'secrets', 'readwrite', async (store) => void (await done(store.delete(name))));
    sayChanged();
  }

  /** The vault's record, or undefined before the first secret. */
  async vault(): Promise<VaultRecord | undefined> {
    return inEnvironmentStore(this.factory(), 'vault', 'readonly', async (store) => (await done(store.get(VAULT))) as VaultRecord | undefined);
  }

  /** Saves the vault's record. */
  async putVault(record: VaultRecord): Promise<void> {
    await inEnvironmentStore(this.factory(), 'vault', 'readwrite', async (store) => void (await done(store.put(record, VAULT))));
    sayChanged();
  }
}

/** A new placeholder: the prefix and 32 random letters and digits. */
export function newPlaceholder(random: Pick<Crypto, 'getRandomValues'> = globalThis.crypto): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  while (out.length < 32) {
    for (const byte of random.getRandomValues(new Uint8Array(48))) {
      // 248 is the largest multiple of 62 below 256, so each letter is as likely
      if (byte < 248 && out.length < 32) out += alphabet[byte % 62];
    }
  }
  return `${PLACEHOLDER_PREFIX}${out}`;
}
