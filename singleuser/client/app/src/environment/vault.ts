// This tab's vault of the user's secrets (secrets.ts), locked or unlocked, which Settings' Secrets
// tab and the bricks' requests share, so that unlocking it in either unlocks it for both:
// - **Encrypted at rest.** Each value is encrypted with AES-GCM, under a random key, the vault's,
//   with the secret's name as its additional data. The vault keeps that key wrapped, encrypted
//   with AES-GCM too, under a key derived from the user's passphrase, with PBKDF2-SHA-256, and
//   under a key from each passkey the user adds, from its PRF extension, with HKDF-SHA-256.
// - **Unlocked per session.** The vault's key is unwrapped once, by passkey or passphrase, and
//   kept in this tab's memory only, until the tab closes, the user locks it, or it has gone
//   unused for an hour. Nothing of it is stored unwrapped, or sent anywhere.
// - **A backup.** Export writes the secrets as they're stored, with the key wrapped by the
//   passphrase alone, since a passkey belongs to its device; Import reads such a file with its
//   passphrase.
import { newPlaceholder, SecretStore, type SecretRecord, type VaultRecord, type Wrapped } from './secrets.ts';

/** PBKDF2's iterations for a new passphrase, as OWASP advises for PBKDF2-HMAC-SHA256. */
export const PBKDF2_ITERATIONS = 600_000;

/** The shortest passphrase the vault takes. */
export const MIN_PASSPHRASE = 10;

/** How long the vault stays unlocked without use. */
export const IDLE_LOCK_MS = 60 * 60 * 1000;

/** The HKDF info that a passkey's PRF output is turned into a key with. */
const PASSKEY_INFO = 'dagboard.ai secrets';

/** The format of a file of secrets alone, which Export wrote before it took the variables too. */
export const SECRETS_FORMAT = 'dagboard-secrets';

/** Why a passphrase didn't unlock the vault. */
export class WrongPassphrase extends Error {
  constructor() {
    super("The passphrase doesn't unlock the secrets.");
    this.name = 'WrongPassphrase';
  }
}

/** The parts of the browser's WebAuthn that a passkey needs. */
export type Credentials = Pick<CredentialsContainer, 'create' | 'get'>;

// A PRF extension's results, which the DOM's types may not have yet
interface PrfResults {
  prf?: { enabled?: boolean; results?: { first?: BufferSource } };
}

const bytes = (data: BufferSource): Uint8Array =>
  data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

const base64url = (data: Uint8Array): string => btoa(String.fromCharCode(...data)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** The user's secrets in this tab: the vault, locked or unlocked, over the store. */
export class SecretVault {
  private readonly store: SecretStore;
  private readonly crypto: Crypto;
  private readonly idleMs: number;
  private readonly iterations: number;
  // The vault's key, while it's unlocked
  private key: CryptoKey | undefined;
  private idle: ReturnType<typeof setTimeout> | undefined;
  private readonly listeners = new Set<() => void>();

  /** `iterations` is PBKDF2's for a new passphrase: PBKDF2_ITERATIONS but in tests. */
  constructor({ store = new SecretStore(), crypto = globalThis.crypto, idleMs = IDLE_LOCK_MS, iterations = PBKDF2_ITERATIONS }: {
    store?: SecretStore; crypto?: Crypto; idleMs?: number; iterations?: number;
  } = {}) {
    this.store = store;
    this.crypto = crypto;
    this.idleMs = idleMs;
    this.iterations = iterations;
  }

  /** Whether the vault's key is in memory. */
  get unlocked(): boolean {
    return this.key !== undefined;
  }

  /** Calls `listener` whenever the vault locks or unlocks. Returns how to stop. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Whether the vault has been set up, with a passphrase, and how many passkeys unlock it. */
  async state(): Promise<{ exists: boolean; passkeys: number }> {
    const vault = await this.store.vault();
    return { exists: vault !== undefined, passkeys: vault?.passkeys.length ?? 0 };
  }

  /** Sets the vault up with a new key, wrapped by `passphrase`, and unlocks it. Fails where it exists already. */
  async create(passphrase: string): Promise<void> {
    if ((await this.store.vault()) !== undefined) {
      throw new Error('The secrets have a passphrase already.');
    }
    checkPassphrase(passphrase);
    const raw = this.crypto.getRandomValues(new Uint8Array(32));
    const key = await this.importKey(raw);
    await this.store.putVault({ passphrase: await this.wrapByPassphrase(raw, passphrase), passkeys: [] });
    this.unlockWith(key);
  }

  /** Unlocks the vault with `passphrase`; a wrong one throws WrongPassphrase. */
  async unlockWithPassphrase(passphrase: string): Promise<void> {
    const vault = await this.required();
    this.unlockWith(await this.importKey(await this.unwrapByPassphrase(vault.passphrase, passphrase)));
  }

  /** Unlocks the vault with one of its passkeys, which the browser asks the user for. */
  async unlockWithPasskey(credentials: Credentials = navigator.credentials): Promise<void> {
    const vault = await this.required();
    if (vault.passkeys.length === 0) throw new Error('No passkey unlocks the secrets yet.');
    const evalByCredential = Object.fromEntries(vault.passkeys.map(({ id, salt }) => [base64url(id), { first: salt }]));
    const credential = (await credentials.get({
      publicKey: {
        challenge: this.crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: vault.passkeys.map(({ id }) => ({ type: 'public-key', id: id as Uint8Array<ArrayBuffer> })),
        userVerification: 'required',
        extensions: { prf: { evalByCredential } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;
    if (credential === null) throw new Error('No passkey was used.');
    const id = new Uint8Array(credential.rawId);
    const passkey = vault.passkeys.find((each) => base64url(each.id) === base64url(id));
    const first = (credential.getClientExtensionResults() as PrfResults).prf?.results?.first;
    if (passkey === undefined || first === undefined) throw new Error("That passkey can't unlock the secrets.");
    const raw = await this.unwrap(passkey, await this.passkeyKey(bytes(first)));
    this.unlockWith(await this.importKey(raw));
  }

  /**
   * Adds a passkey that unlocks the vault, which the browser makes, where it supports the PRF
   * extension that gives the key. The vault must be unlocked.
   */
  async addPasskey(credentials: Credentials = navigator.credentials): Promise<void> {
    const vault = await this.required();
    const raw = await this.rawKey();
    const salt = this.crypto.getRandomValues(new Uint8Array(32));
    const created = (await credentials.create({
      publicKey: {
        rp: { name: 'dagboard.ai' },
        user: { id: this.crypto.getRandomValues(new Uint8Array(16)), name: 'dagboard.ai secrets', displayName: 'dagboard.ai secrets' },
        challenge: this.crypto.getRandomValues(new Uint8Array(32)),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' },
        extensions: { prf: { eval: { first: salt } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;
    if (created === null) throw new Error('No passkey was made.');
    const id = new Uint8Array(created.rawId);
    const made = created.getClientExtensionResults() as PrfResults;
    if (made.prf?.enabled === false) throw new Error("This browser or passkey can't unlock secrets: it lacks the PRF extension.");
    // Some authenticators give the PRF's output only when the passkey is used
    let first = made.prf?.results?.first;
    if (first === undefined) {
      const used = (await credentials.get({
        publicKey: {
          challenge: this.crypto.getRandomValues(new Uint8Array(32)),
          allowCredentials: [{ type: 'public-key', id: id as Uint8Array<ArrayBuffer> }],
          userVerification: 'required',
          extensions: { prf: { eval: { first: salt } } } as AuthenticationExtensionsClientInputs,
        },
      })) as PublicKeyCredential | null;
      first = (used?.getClientExtensionResults() as PrfResults | undefined)?.prf?.results?.first;
    }
    if (first === undefined) throw new Error("This browser or passkey can't unlock secrets: it lacks the PRF extension.");
    const wrapped = await this.wrap(raw, await this.passkeyKey(bytes(first)));
    await this.store.putVault({ ...vault, passkeys: [...vault.passkeys, { ...wrapped, id, salt }] });
  }

  /** Forgets the vault's key, so the secrets need unlocking again. */
  lock(): void {
    clearTimeout(this.idle);
    if (this.key === undefined) return;
    this.key = undefined;
    this.listeners.forEach((listener) => listener());
  }

  /**
   * Saves a secret, with its value encrypted, keeping its placeholder where it exists already, so
   * the bricks that have it go on working. The vault must be unlocked.
   */
  async save(name: string, value: string, hosts: readonly string[]): Promise<void> {
    const key = this.use();
    const kept = (await this.store.list()).find((secret) => secret.name === name);
    const iv = this.crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await this.crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(name) }, key, new TextEncoder().encode(value));
    await this.store.put({ name, hosts: [...hosts], placeholder: kept?.placeholder ?? newPlaceholder(this.crypto), iv, value: new Uint8Array(encrypted) });
  }

  /** Deletes a secret, which needs no unlocking. */
  delete(name: string): Promise<void> {
    return this.store.delete(name);
  }

  /** The values of the secrets named `names`, decrypted. The vault must be unlocked. */
  async values(names: readonly string[]): Promise<Map<string, string>> {
    const key = this.use();
    const values = new Map<string, string>();
    for (const record of await this.store.records()) {
      if (names.includes(record.name)) values.set(record.name, await this.decrypt(key, record));
    }
    return values;
  }

  /**
   * The secrets as they're stored, for a file to keep, with the vault's key wrapped by its
   * passphrase alone, since a passkey belongs to its device: only the passphrase opens them.
   */
  async exported(): Promise<ExportedSecrets> {
    const vault = await this.required();
    const records = (await this.store.records()).map(({ name, hosts, placeholder, iv, value }) => ({ name, hosts, placeholder, iv: toBase64(iv), value: toBase64(value) }));
    const { salt, iterations, iv, key } = vault.passphrase;
    return { passphrase: { salt: toBase64(salt), iterations, iv: toBase64(iv), key: toBase64(key) }, secrets: records };
  }

  /** The secrets as a file to keep, on their own: exported()'s, as JSON. */
  async export(): Promise<Blob> {
    const file = { format: SECRETS_FORMAT, version: 1, ...(await this.exported()) };
    return new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
  }

  /**
   * The secrets that `exported` holds, decrypted with `passphrase`, without saving them. A wrong
   * passphrase throws WrongPassphrase.
   */
  async open(exported: ExportedSecrets, passphrase: string): Promise<OpenedSecret[]> {
    const { salt, iterations, iv, key } = exported.passphrase;
    const raw = await this.unwrapByPassphrase({ salt: fromBase64(salt), iterations: Number(iterations), iv: fromBase64(iv), key: fromBase64(key) }, passphrase);
    const theirs = await this.importKey(raw);
    const opened: OpenedSecret[] = [];
    for (const secret of exported.secrets) {
      const name = String(secret.name);
      const value = await this.decrypt(theirs, { name, iv: fromBase64(secret.iv), value: fromBase64(secret.value) });
      opened.push({ name, value, hosts: Array.isArray(secret.hosts) ? secret.hosts.map(String) : [] });
    }
    return opened;
  }

  /**
   * Adds the secrets of an exported file, which `passphrase` unlocks, over any of the same names,
   * and gives their names. Where the vault isn't set up yet, the passphrase becomes its own. The
   * vault must be unlocked otherwise.
   */
  async import(text: string, passphrase: string): Promise<string[]> {
    const opened = await this.open(secretsOfFile(text), passphrase);
    await this.ensure(passphrase);
    for (const { name, value, hosts } of opened) await this.save(name, value, hosts);
    return opened.map(({ name }) => name);
  }

  /** Sets the vault up with `passphrase` where it isn't set up yet. */
  async ensure(passphrase: string): Promise<void> {
    if ((await this.store.vault()) === undefined) await this.create(passphrase);
  }

  // The vault's record, which must exist
  private async required(): Promise<VaultRecord> {
    const vault = await this.store.vault();
    if (vault === undefined) throw new Error('The secrets have no passphrase yet.');
    return vault;
  }

  // The key, while unlocked, which a use keeps unlocked for another idle period
  private use(): CryptoKey {
    if (this.key === undefined) throw new Error('The secrets are locked.');
    this.arm();
    return this.key;
  }

  private unlockWith(key: CryptoKey): void {
    this.key = key;
    this.arm();
    this.listeners.forEach((listener) => listener());
  }

  private arm(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.lock(), this.idleMs);
  }

  private importKey(raw: Uint8Array): Promise<CryptoKey> {
    // Extractable, so that a passkey added later can wrap it too; it never leaves this tab's memory
    return this.crypto.subtle.importKey('raw', raw as Uint8Array<ArrayBuffer>, 'AES-GCM', true, ['encrypt', 'decrypt']);
  }

  private async rawKey(): Promise<Uint8Array> {
    return new Uint8Array(await this.crypto.subtle.exportKey('raw', this.use()));
  }

  private async decrypt(key: CryptoKey, { name, iv, value }: Pick<SecretRecord, 'name' | 'iv' | 'value'>): Promise<string> {
    const plain = await this.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as Uint8Array<ArrayBuffer>, additionalData: new TextEncoder().encode(name) }, key, value as Uint8Array<ArrayBuffer>,
    );
    return new TextDecoder().decode(plain);
  }

  private async passphraseKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
    const material = await this.crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
    return this.crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt: salt as Uint8Array<ArrayBuffer>, iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
    );
  }

  private async passkeyKey(prf: Uint8Array): Promise<CryptoKey> {
    const material = await this.crypto.subtle.importKey('raw', prf as Uint8Array<ArrayBuffer>, 'HKDF', false, ['deriveKey']);
    return this.crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode(PASSKEY_INFO) }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
    );
  }

  private async wrap(raw: Uint8Array, by: CryptoKey): Promise<Wrapped> {
    const iv = this.crypto.getRandomValues(new Uint8Array(12));
    return { iv, key: new Uint8Array(await this.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, by, raw as Uint8Array<ArrayBuffer>)) };
  }

  private async unwrap({ iv, key }: Wrapped, by: CryptoKey): Promise<Uint8Array> {
    return new Uint8Array(await this.crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as Uint8Array<ArrayBuffer> }, by, key as Uint8Array<ArrayBuffer>));
  }

  private async wrapByPassphrase(raw: Uint8Array, passphrase: string): Promise<VaultRecord['passphrase']> {
    const salt = this.crypto.getRandomValues(new Uint8Array(16));
    return { ...(await this.wrap(raw, await this.passphraseKey(passphrase, salt, this.iterations))), salt, iterations: this.iterations };
  }

  private async unwrapByPassphrase({ salt, iterations, ...wrapped }: VaultRecord['passphrase'], passphrase: string): Promise<Uint8Array> {
    try {
      return await this.unwrap(wrapped, await this.passphraseKey(passphrase, salt, iterations));
    } catch {
      throw new WrongPassphrase();
    }
  }
}

/** Throws where `passphrase` is too short to protect the secrets. */
export function checkPassphrase(passphrase: string): void {
  if ([...passphrase].length < MIN_PASSPHRASE) {
    throw new Error(`Use a passphrase of at least ${MIN_PASSPHRASE} characters.`);
  }
}

let vault: SecretVault | undefined;

/** This tab's vault, made when first asked for. */
export const secretVault = (): SecretVault => (vault ??= new SecretVault());

/** Secrets as an export holds them: encrypted, with the key that the passphrase unwraps. */
export interface ExportedSecrets {
  passphrase: { salt: string; iterations: number; iv: string; key: string };
  secrets: { name: string; hosts: string[]; placeholder: string; iv: string; value: string }[];
}

/** A secret of an export, decrypted. */
export interface OpenedSecret {
  name: string;
  value: string;
  hosts: string[];
}

const toBase64 = (data: Uint8Array): string => btoa(String.fromCharCode(...data));

const fromBase64 = (data: unknown): Uint8Array => Uint8Array.from(atob(String(data)), (char) => char.charCodeAt(0));

/** Whether `value` has the shape of ExportedSecrets. */
export function isExportedSecrets(value: unknown): value is ExportedSecrets {
  const part = value as Partial<ExportedSecrets> | null;
  return typeof part === 'object' && part !== null && typeof part.passphrase === 'object' && part.passphrase !== null && Array.isArray(part.secrets);
}

/** The secrets of a file of secrets alone, or why it isn't one. */
function secretsOfFile(text: string): ExportedSecrets {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error("This file isn't an export of secrets.");
  }
  if ((file as { format?: unknown } | null)?.format !== SECRETS_FORMAT || !isExportedSecrets(file)) {
    throw new Error("This file isn't an export of secrets.");
  }
  return file;
}
