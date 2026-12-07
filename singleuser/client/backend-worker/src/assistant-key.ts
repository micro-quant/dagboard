// The user's own AI key for the single-user assistant, kept in the window and nowhere
// else: in sessionStorage for this tab's session, and in localStorage too while "Remember on this
// device" is on, which is the default. backend-worker adds it to the metadata of the two calls
// that need it (KEYED_METHODS), and the monoserver keeps no copy, so it is never in IndexedDB, a
// bundle, a Python worker or a log. The vendor, the model and Remember are kept in localStorage,
// with the source the user chose and the credits' model, which aren't secret either. Each
// copy of the key has its vendor beside it, so that a key is sent only to its own vendor, and the
// id of the key it is a copy of, which the device keeps for the key set last, so that a tab never
// sends a key that another tab replaced.

import { Code, errorResponse, type AiSource, type AssistantKey, type AssistantKeyStatus, type AssistantKeyUpdate } from '@microquant/api-core';
import {
  AI_KEY_METADATA, AI_MODEL_METADATA, AI_SPEND_LIMIT_METADATA, AI_VENDOR_METADATA, AI_VENDORS, DEFAULT_AI_MODELS, DEFAULT_AI_VENDOR, DEFAULT_SPEND_LIMIT,
  MAX_SPEND_LIMIT, MIN_SPEND_LIMIT, type AiVendor,
} from '@microquant/contracts/assistant';

/** A Storage, such as sessionStorage, or a fake. */
export type KeyStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Where the key is kept. */
export interface KeyStorage {
  /** This tab's session: sessionStorage. */
  session: KeyStore;
  /** The device: localStorage. */
  local: KeyStore;
  /** What delivers the other tabs' changes to `local` as `storage` events: the window. */
  events?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
}

const KEY = 'microquant.assistant.key';
// The vendor of the key beside it: none is Anthropic's, the only vendor before keys kept their vendor
const KEY_VENDOR = 'microquant.assistant.key-vendor';
// A random id of each key set, not derived from it: beside a copy, the id of the key it is a copy
// of; in localStorage, that of the key set last, which stays while Remember is off. A copy with
// another id is of a key since replaced. None, on both, is a key kept before keys had an id
const KEY_ID = 'microquant.assistant.key-id';
const SETTINGS = 'microquant.assistant.settings';
// Set and removed by clear(), and by set() with another vendor, so that the other tabs drop their
// session's copy: with Remember off, no change to the device's copy tells them
const CLEARED = 'microquant.assistant.cleared';

interface Settings {
  vendor: AiVendor;
  /** The model the user chose, if any. */
  model?: string;
  remember: boolean;
  source?: AiSource;
  creditsModel?: string;
  /** The most a conversion may spend with the key, in US dollars, if the user set it. */
  spendLimit?: number;
}

const SOURCES: readonly AiSource[] = ['credits', 'key'];

/** The source and the credits' model the user chose, which the managed AI's calls follow (managed-ai.ts). */
export interface AiChoice {
  source?: AiSource;
  creditsModel?: string;
}

export class WindowAssistantKey implements AssistantKey {
  private readonly storage?: KeyStorage;
  private readonly events?: KeyStorage['events'];
  private readonly onStorage = (event: Event) => this.changedElsewhere(event as Event & { key: string | null; newValue: string | null });

  /** Keeps the key in `storage`, or else in the window's sessionStorage and localStorage. */
  constructor(storage?: KeyStorage) {
    this.storage = storage;
    this.events = storage ? storage.events : windowEvents();
    this.events?.addEventListener('storage', this.onStorage);
  }

  async status(): Promise<AssistantKeyStatus> {
    const storage = this.stores();
    const settings = storage && readSettings(storage.local);
    return statusOf(settings, storage !== undefined && keyOf(storage, settings!.vendor) !== undefined);
  }

  async set(update: AssistantKeyUpdate): Promise<AssistantKeyStatus> {
    checkUpdate(update);
    const storage = this.stores();
    if (storage === undefined) {
      throw failure(Code.FAILED_PRECONDITION, "The browser doesn't let the app keep your AI key. Allow this site to store data, and try again.");
    }
    const { key, vendor } = update;
    const settings = readSettings(storage.local);
    const switched = vendor !== undefined && vendor !== settings.vendor;
    const next = nextSettings(settings, update, switched);
    // A key is its vendor's: another vendor without a key of its own drops it, so it never goes to
    // that vendor, and the other tabs drop their session's copy too
    const kept = key?.trim() ?? (switched ? undefined : keyOf(storage, settings.vendor));
    // A new key has a new id, which the other tabs' copies of the one it replaces then lack
    const id = key !== undefined ? newKeyId() : storage.local.getItem(KEY_ID);
    try {
      write(storage, next, kept, id, switched);
    } catch {
      throw failure(Code.FAILED_PRECONDITION, "The browser didn't let the app keep your AI key. Allow this site to store data, and try again.");
    }
    return statusOf(next, kept !== undefined);
  }

  async clear(): Promise<void> {
    const storage = this.stores();
    if (storage === undefined) {
      return;
    }
    dropEverywhere(storage);
  }

  /** The metadata that carries the key, its vendor, its model and the spend limit to the monoserver: none without a key. */
  metadata(): Record<string, string> {
    const storage = this.stores();
    const settings = storage && readSettings(storage.local);
    const key = storage && keyOf(storage, settings!.vendor);
    if (storage === undefined || key === undefined) {
      return {};
    }
    const { vendor, model, spendLimit } = statusOf(settings, true);
    return { [AI_KEY_METADATA]: key, [AI_VENDOR_METADATA]: vendor, [AI_MODEL_METADATA]: model, [AI_SPEND_LIMIT_METADATA]: String(spendLimit) };
  }

  /** The source and the credits' model the user chose. */
  choice(): AiChoice {
    const storage = this.stores();
    if (storage === undefined) {
      return {};
    }
    const { source, creditsModel } = readSettings(storage.local);
    return { ...(source !== undefined && { source }), ...(creditsModel !== undefined && { creditsModel }) };
  }

  /** Stops following the other tabs. */
  close(): void {
    this.events?.removeEventListener('storage', this.onStorage);
  }

  // Another tab set a key it remembers, with its vendor, or cleared the key
  private changedElsewhere({ key, newValue }: { key: string | null; newValue: string | null }): void {
    const storage = this.stores();
    if (storage === undefined) {
      return;
    }
    const remembered = storage.local.getItem(KEY);
    if ((key === KEY || key === KEY_VENDOR) && newValue !== null && remembered !== null) {
      keep(storage.session, remembered, vendorOf(storage.local), storage.local.getItem(KEY_ID));
    } else if (key === CLEARED || key === null) {
      drop(storage.session);
    }
  }

  private stores(): KeyStorage | undefined {
    return this.storage ?? windowStorage();
  }
}

// Refuses an update with an empty key or model, or a vendor or a source the assistant doesn't know
function checkUpdate({ key, vendor, model, source, creditsModel, spendLimit }: AssistantKeyUpdate): void {
  if (key !== undefined && key.trim() === '') {
    throw failure(Code.INVALID_ARGUMENT, 'The AI key is empty');
  }
  if (vendor !== undefined && !AI_VENDORS.includes(vendor)) {
    throw failure(Code.INVALID_ARGUMENT, `The assistant doesn't know the AI vendor ${JSON.stringify(vendor)}`);
  }
  if ((model !== undefined && model.trim() === '') || creditsModel?.trim() === '') {
    throw failure(Code.INVALID_ARGUMENT, 'The model is empty');
  }
  if (source !== undefined && !SOURCES.includes(source)) {
    throw failure(Code.INVALID_ARGUMENT, `The assistant doesn't know the AI source ${JSON.stringify(source)}`);
  }
  if (spendLimit !== undefined && !validSpendLimit(spendLimit)) {
    throw failure(Code.INVALID_ARGUMENT, `The spend limit must be between $${MIN_SPEND_LIMIT.toFixed(2)} and $${MAX_SPEND_LIMIT.toFixed(2)}`);
  }
}

const validSpendLimit = (limit: unknown): limit is number =>
  typeof limit === 'number' && Number.isFinite(limit) && limit >= MIN_SPEND_LIMIT && limit <= MAX_SPEND_LIMIT;

// The settings after the update: what it names, and the rest as they were
function nextSettings(settings: Settings, { vendor, model, remember, source, creditsModel, spendLimit }: AssistantKeyUpdate, switched: boolean): Settings {
  return {
    vendor: vendor ?? settings.vendor,
    // Another vendor's model is the one named, or its default
    model: model?.trim() ?? (switched ? undefined : settings.model),
    remember: remember ?? settings.remember,
    source: source ?? settings.source,
    creditsModel: creditsModel === null ? undefined : creditsModel?.trim() ?? settings.creditsModel,
    spendLimit: spendLimit ?? settings.spendLimit,
  };
}

// Writes the settings, and the key with its id: in this tab's session, and on the device too
// while Remember is on. Another vendor drops every copy of the old key first
function write(storage: KeyStorage, next: Settings, kept: string | undefined, id: string | null, switched: boolean): void {
  storage.local.setItem(SETTINGS, JSON.stringify(next));
  if (switched) {
    dropEverywhere(storage);
  }
  if (kept !== undefined) {
    setId(storage.local, id);
    keep(storage.session, kept, next.vendor, id);
  }
  if (kept !== undefined && next.remember) {
    keep(storage.local, kept, next.vendor, id);
  } else {
    // The id stays, so the tabs that kept this key for their session keep it
    dropCopy(storage.local);
  }
}

// Drops the key from this tab's session and the device, and marks it cleared, so that the other
// tabs drop their session's copy: with Remember off, no change to the device's copy tells them
function dropEverywhere({ session, local }: KeyStorage): void {
  drop(session);
  drop(local);
  local.setItem(CLEARED, '1');
  local.removeItem(CLEARED);
}

// The window's storage, looked up at each use: a browser that blocks the site's storage throws
function windowStorage(): KeyStorage | undefined {
  try {
    const { sessionStorage, localStorage } = globalThis;
    return sessionStorage && localStorage ? { session: sessionStorage, local: localStorage } : undefined;
  } catch {
    return undefined;
  }
}

function windowEvents(): KeyStorage['events'] {
  return typeof globalThis.addEventListener === 'function' ? globalThis : undefined;
}

// This tab's copy of `vendor`'s key, or else the device's, which this tab then keeps for its
// session should Remember be turned off in another tab. A copy of another vendor's key, or of a key
// since replaced, is dropped, such as one a tab kept while it missed the change, being discarded or
// closed, or with Remember off, which leaves the device no copy to replace this tab's
function keyOf({ session, local }: KeyStorage, vendor: AiVendor): string | undefined {
  const kept = session.getItem(KEY);
  const id = local.getItem(KEY_ID);
  if (kept !== null && vendorOf(session) === vendor && session.getItem(KEY_ID) === id) {
    return kept;
  }
  if (kept !== null) {
    drop(session);
  }
  const remembered = local.getItem(KEY);
  if (remembered === null) {
    return undefined;
  }
  if (vendorOf(local) !== vendor) {
    drop(local);
    return undefined;
  }
  keep(session, remembered, vendor, id);
  return remembered;
}

// The vendor of the key in `store`
function vendorOf(store: KeyStore): AiVendor | undefined {
  const named = store.getItem(KEY_VENDOR);
  return named === null ? DEFAULT_AI_VENDOR : AI_VENDORS.find((vendor) => vendor === named);
}

// Its vendor and its id first, so that a tab that hears the key reads the key's own
function keep(store: KeyStore, key: string, vendor: AiVendor | undefined, id: string | null): void {
  if (vendor === undefined) {
    return;
  }
  store.setItem(KEY_VENDOR, vendor);
  setId(store, id);
  store.setItem(KEY, key);
}

function setId(store: KeyStore, id: string | null): void {
  if (id === null) {
    store.removeItem(KEY_ID);
  } else {
    store.setItem(KEY_ID, id);
  }
}

// The key, with its vendor and its id
function drop(store: KeyStore): void {
  dropCopy(store);
  store.removeItem(KEY_ID);
}

// The key and its vendor, which leaves the device's id of the key set last
function dropCopy(store: KeyStore): void {
  store.removeItem(KEY);
  store.removeItem(KEY_VENDOR);
}

// A random id, which says nothing of the key
const newKeyId = (): string => globalThis.crypto.randomUUID();

function readSettings(local: KeyStore): Settings {
  let kept: Partial<Record<keyof Settings, unknown>> = {};
  try {
    kept = JSON.parse(local.getItem(SETTINGS) ?? '{}') as typeof kept;
  } catch {
    // Settings the app can't read are the defaults
  }
  return {
    vendor: AI_VENDORS.find((vendor) => vendor === kept.vendor) ?? DEFAULT_AI_VENDOR,
    model: typeof kept.model === 'string' && kept.model !== '' ? kept.model : undefined,
    remember: typeof kept.remember === 'boolean' ? kept.remember : true,
    source: SOURCES.find((source) => source === kept.source),
    creditsModel: typeof kept.creditsModel === 'string' && kept.creditsModel !== '' ? kept.creditsModel : undefined,
    spendLimit: validSpendLimit(kept.spendLimit) ? kept.spendLimit : undefined,
  };
}

function statusOf(settings: Settings | undefined, set: boolean): AssistantKeyStatus {
  const { vendor, model, remember, source, creditsModel, spendLimit } = settings ?? { vendor: DEFAULT_AI_VENDOR, remember: true };
  return {
    vendor, model: model ?? DEFAULT_AI_MODELS[vendor], set, remember, spendLimit: spendLimit ?? DEFAULT_SPEND_LIMIT,
    ...(source !== undefined && { source }), ...(creditsModel !== undefined && { creditsModel }),
  };
}

const failure = (code: number, message: string) => errorResponse({ code, message, details: [] });
