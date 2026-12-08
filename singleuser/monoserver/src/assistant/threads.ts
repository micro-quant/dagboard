// The assistant's threads, in the monoserver's memory, as the multi-user edition's ai-assistant
// keeps them, with its limits, for the one user. A thread holds
// its messages' text and the operations its answers made, never a vendor's state or the key. After
// a reload the monoserver has none, and the app resends a thread's text to rebuild it. Each saved
// thread is told to a listener, which keeps it in the browser (chats.ts), and restore() puts one back.

import { Code, RpcError } from '@microquant/contracts/rpc';
import type { ChatMessageJson, ChatOperationJson, ChatThreadJson } from '@microquant/contracts/shared/ai_chat_subset';
import { threadNotFound, threadTooLong } from './errors.ts';

export interface ThreadLimits {
  /**
   * Bound one thread: its number of messages, and their text in UTF-8 bytes. A question needs room
   * for itself and its answer in maxMessages, and for itself in maxBytes; its answer is kept even
   * when it takes the thread past maxBytes, and the next question is then refused.
   */
  maxMessages: number;
  maxBytes: number;
  /** Past this many threads, the least recently used is dropped. */
  maxThreads: number;
  /** A thread unused for this long is dropped. */
  idleTimeoutMs: number;
}

/** ai-assistant's default limits, with its per-user thread limit as the one user's. */
export const DEFAULT_THREAD_LIMITS: ThreadLimits = {
  maxMessages: 200,
  maxBytes: 256 * 1024,
  maxThreads: 20,
  idleTimeoutMs: 60 * 60 * 1000,
};

/** mq.ai_chat.ChatThread in the gateway's JSON, with every field set. */
export type ChatThread = Required<ChatThreadJson>;

/** mq.ai_chat.ChatOperation: something an answer made, such as a brick or a dagboard. */
export type ChatOperation = Required<ChatOperationJson>;

/** mq.ai_chat.ChatMessage in the gateway's JSON, with every field set. */
export type ChatMessage = Required<Omit<ChatMessageJson, 'operations'>> & { operations: ChatOperation[] };

/** A thread and its messages, oldest first. */
export interface ThreadState {
  thread: ChatThread;
  messages: ChatMessage[];
}

interface Stored {
  state: ThreadState;
  used: number;
}

export interface ThreadStoreOptions {
  limits?: Partial<ThreadLimits>;
  /** The time, in milliseconds since the epoch. */
  now?: () => number;
  newId?: () => string;
}

export class ThreadStore {
  readonly limits: ThreadLimits;
  private readonly now: () => number;
  private readonly newId: () => string;
  // By id, least recently used first
  private readonly threads = new Map<string, Stored>();
  private saved?: (state: ThreadState) => void;

  constructor({ limits, now = Date.now, newId = () => crypto.randomUUID() }: ThreadStoreOptions = {}) {
    this.limits = { ...DEFAULT_THREAD_LIMITS, ...limits };
    this.now = now;
    this.newId = newId;
  }

  /** A new thread, with its first message when there is one. Rejects with THREAD_TOO_LONG when that message is. */
  create(name: string, initialMessage: string): ChatThread {
    const messages = initialMessage === '' ? [] : [this.message('user', initialMessage)];
    if (this.exceeded(messages.length, textBytes(messages))) {
      throw threadTooLong();
    }
    const thread = this.thread(name);
    this.save({ thread, messages });
    return thread;
  }

  /** Calls `listener` with each thread as it is once it's saved. */
  onSave(listener: (state: ThreadState) => void): void {
    this.saved = listener;
  }

  /** Puts a thread back as it was saved, to ask in again, replacing any the store has under its id. */
  restore(state: ThreadState): void {
    this.dropIdle();
    this.threads.delete(state.thread.id);
    this.touch(state.thread.id, { state: { thread: state.thread, messages: [...state.messages] }, used: 0 });
    while (this.threads.size > this.limits.maxThreads) {
      this.threads.delete(this.threads.keys().next().value!);
    }
  }

  /** A copy of the thread with this id, or undefined when there's none. */
  get(threadId: string): ThreadState | undefined {
    this.dropIdle();
    const stored = this.threads.get(threadId);
    if (stored === undefined) {
      return undefined;
    }
    this.touch(threadId, stored);
    return { thread: stored.state.thread, messages: [...stored.state.messages] };
  }

  /** The thread with this id, or THREAD_NOT_FOUND. */
  history(threadId: string): ThreadState {
    const state = this.get(threadId);
    if (state === undefined) {
      throw threadNotFound();
    }
    return state;
  }

  /**
   * A new thread with the history's text, for a thread the store doesn't have. Nothing else from
   * the app is kept: the thread and its messages get new ids and times.
   */
  rebuild(history: readonly { role: string; content: string }[]): ThreadState {
    const messages = history.map(({ role, content }) => {
      if (role !== 'user' && role !== 'assistant') {
        throw new RpcError(Code.INVALID_ARGUMENT, 'a history message\'s role must be "user" or "assistant"');
      }
      return this.message(role, content);
    });
    return { thread: this.thread(''), messages };
  }

  /** Rejects with THREAD_TOO_LONG when the thread has no room for the question and its answer. */
  checkRoom({ messages }: ThreadState, question: string): void {
    if (this.exceeded(messages.length + 2, textBytes(messages) + byteLength(question))) {
      throw threadTooLong();
    }
  }

  /**
   * Stores the thread with `added` after its messages. When the store still has the thread, they go
   * after what it holds now, which may have grown since get(). Otherwise, as for a new or rebuilt
   * thread, or one dropped since, it stores `state` with them.
   */
  save(state: ThreadState, ...added: ChatMessage[]): void {
    this.dropIdle();
    const stored = this.threads.get(state.thread.id) ?? { state: { thread: state.thread, messages: [...state.messages] }, used: 0 };
    stored.state.messages.push(...added);
    this.touch(state.thread.id, stored);
    while (this.threads.size > this.limits.maxThreads) {
      this.threads.delete(this.threads.keys().next().value!);
    }
    this.saved?.({ thread: stored.state.thread, messages: [...stored.state.messages] });
  }

  /** A new message, with an id and the time. */
  message(role: string, content: string, operations: ChatOperation[] = []): ChatMessage {
    return { id: this.newId(), role, content, createdAt: this.timestamp(), operations };
  }

  private thread(name: string): ChatThread {
    return { id: this.newId(), name, createdAt: this.timestamp() };
  }

  private exceeded(messages: number, bytes: number): boolean {
    return messages > this.limits.maxMessages || bytes > this.limits.maxBytes;
  }

  private touch(threadId: string, stored: Stored): void {
    stored.used = this.now();
    this.threads.delete(threadId);
    this.threads.set(threadId, stored);
  }

  private dropIdle(): void {
    const idleSince = this.now() - this.limits.idleTimeoutMs;
    for (const [id, { used }] of this.threads) {
      if (used > idleSince) {
        return;
      }
      this.threads.delete(id);
    }
  }

  // A google.protobuf.Timestamp as protojson writes it: RFC 3339 in UTC, without zero milliseconds
  private timestamp(): string {
    return new Date(this.now()).toISOString().replace('.000Z', 'Z');
  }
}

const encoder = new TextEncoder();

const byteLength = (text: string): number => encoder.encode(text).length;

const textBytes = (messages: readonly ChatMessage[]): number => messages.reduce((n, { content }) => n + byteLength(content), 0);
