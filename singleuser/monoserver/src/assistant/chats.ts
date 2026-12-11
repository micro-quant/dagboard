// The assistant's chats, kept in the browser so that they outlive a reload: each thread the
// assistant answers in is saved, with its messages' text and the operations its answers made,
// never a vendor's state or the key. The app lists them, opens one to ask in again, and deletes
// one. They're kept in a database of their own, outside the workspace, so a chat never goes in a
// bundle, a folder or a cloud copy of the workspace.

import { CHATS_DELETE, CHATS_LIST, CHATS_OPEN, type SavedChat } from '@microquant/contracts/assistant';
import { Code, RpcError } from '@microquant/contracts/rpc';
import type { ThreadState, ThreadStore } from './threads.ts';

/** How many chats are kept: past this, the one that changed longest ago goes. */
export const MAX_CHATS = 50;
/** The most of a chat's first question its title gives. */
const TITLE_CHARS = 80;

/** Where the chats are kept, by thread id. */
export interface ChatStorage {
  list(): Promise<ThreadState[]>;
  get(id: string): Promise<ThreadState | undefined>;
  put(state: ThreadState): Promise<void>;
  delete(id: string): Promise<void>;
}

/** Keeps the chats in memory, for tests and where there's no IndexedDB. */
export class MemoryChatStorage implements ChatStorage {
  private readonly chats = new Map<string, ThreadState>();

  async list(): Promise<ThreadState[]> {
    return [...this.chats.values()];
  }

  async get(id: string): Promise<ThreadState | undefined> {
    return this.chats.get(id);
  }

  async put(state: ThreadState): Promise<void> {
    this.chats.set(state.thread.id, state);
  }

  async delete(id: string): Promise<void> {
    this.chats.delete(id);
  }
}

const STORE = 'chats';

/** Keeps the chats in the origin's IndexedDB, in a database of their own. */
export class IndexedDBChatStorage implements ChatStorage {
  private readonly factory: IDBFactory;
  private readonly name: string;
  private db?: Promise<IDBDatabase>;

  constructor({ indexedDB = globalThis.indexedDB, name = 'microquant-chats' }: { indexedDB?: IDBFactory; name?: string } = {}) {
    this.factory = indexedDB;
    this.name = name;
  }

  list(): Promise<ThreadState[]> {
    return this.run('readonly', (store) => store.getAll() as IDBRequest<ThreadState[]>);
  }

  get(id: string): Promise<ThreadState | undefined> {
    return this.run('readonly', (store) => store.get(id) as IDBRequest<ThreadState | undefined>);
  }

  async put(state: ThreadState): Promise<void> {
    await this.run('readwrite', (store) => store.put(state, state.thread.id));
  }

  async delete(id: string): Promise<void> {
    await this.run('readwrite', (store) => store.delete(id));
  }

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((resolve, reject) => {
      const request = this.factory.open(this.name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error(`couldn't open ${this.name}`));
    });
    return this.db;
  }

  private async run<T>(mode: IDBTransactionMode, ask: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = ask(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error ?? new Error(`couldn't use ${this.name}`));
      tx.onabort = () => reject(tx.error ?? new Error(`couldn't use ${this.name}`));
    });
  }
}

/** The saved chats, and the methods that list, open and delete them. */
export class Chats {
  private readonly storage: ChatStorage;
  private readonly threads: ThreadStore;
  private readonly max: number;
  // Saves one after another, so a chat's later state never lands before an earlier one
  private saving: Promise<void> = Promise.resolve();

  constructor({ storage, threads, max = MAX_CHATS }: { storage: ChatStorage; threads: ThreadStore; max?: number }) {
    this.storage = storage;
    this.threads = threads;
    this.max = max;
  }

  /** Saves a thread as it is now, once it has a message, and drops the oldest chats past the most kept. */
  save(state: ThreadState): Promise<void> {
    if (state.messages.length === 0) {
      return this.saving;
    }
    const copy: ThreadState = { thread: { ...state.thread }, messages: state.messages.map((message) => ({ ...message, operations: [...message.operations] })) };
    this.saving = this.saving.then(async () => {
      await this.storage.put(copy);
      const all = await this.storage.list();
      if (all.length > this.max) {
        const oldest = all.sort((a, b) => updatedAt(a).localeCompare(updatedAt(b))).slice(0, all.length - this.max);
        for (const { thread } of oldest) {
          await this.storage.delete(thread.id);
        }
      }
    }).catch((error: unknown) => {
      console.warn("[chats] couldn't save a chat:", error);
    });
    return this.saving;
  }

  /** The saved chats, the latest first. */
  async list(): Promise<SavedChat[]> {
    await this.saving;
    const all = await this.storage.list();
    return all
      .map((state) => ({ id: state.thread.id, title: titleOf(state), updatedAt: updatedAt(state), messages: state.messages.length }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** Puts a saved chat back in the assistant's threads, to ask in again, and gives its thread. */
  async open(id: string): Promise<ThreadState['thread']> {
    await this.saving;
    const state = await this.storage.get(id);
    if (state === undefined) {
      throw new RpcError(Code.NOT_FOUND, 'That chat is no longer saved');
    }
    this.threads.restore(state);
    return state.thread;
  }

  async delete(id: string): Promise<void> {
    await this.saving;
    await this.storage.delete(id);
  }

  /** The methods, for the port router. */
  methods(): Record<string, (body: unknown) => Promise<unknown>> {
    return {
      [CHATS_LIST]: async () => ({ chats: await this.list() }),
      [CHATS_OPEN]: async (body) => ({ thread: await this.open(idOf(body)) }),
      [CHATS_DELETE]: async (body) => {
        await this.delete(idOf(body));
        return {};
      },
    };
  }
}

function idOf(body: unknown): string {
  const id = (body as { id?: unknown } | null)?.id;
  if (typeof id !== 'string' || id === '') {
    throw new RpcError(Code.INVALID_ARGUMENT, "a chat's id must be text");
  }
  return id;
}

// When the chat last changed: its last message's time, or the thread's
const updatedAt = ({ thread, messages }: ThreadState): string => messages.at(-1)?.createdAt ?? thread.createdAt;

// The thread's name, or its first question on one line, cut short
function titleOf({ thread, messages }: ThreadState): string {
  const text = (thread.name || (messages.find(({ role }) => role === 'user')?.content ?? '')).trim().replace(/\s+/g, ' ');
  return text.length <= TITLE_CHARS ? text : `${text.slice(0, TITLE_CHARS - 1)}…`;
}
