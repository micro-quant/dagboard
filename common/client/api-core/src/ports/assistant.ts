// The AI assistant, and the user's own AI key it may call the vendor with.

import type { AiVendor, SavedChat } from '@microquant/contracts/assistant';
import type {
  AskQuestionResponseJson, ChatThreadJson, CreateThreadResponseJson, GetChatHistoryResponseJson, HistoryMessageJson,
} from '@microquant/contracts/shared/ai_chat_subset';
import type { FunctionCodeJson } from '@microquant/contracts/shared/faasd';
import type { AssistantCredits } from './credits.ts';
import type { RuntimeEnvironmentId } from './runtimes.ts';

export interface Assistant {
  /** Starts a conversation with its first message. */
  createThread(initialMessage: string): Promise<CreateThreadResponseJson>;
  /**
   * Asks a question in the conversation, about the org the user works in, and resolves with the answer
   * and its thread, the one to ask in next. When the backend doesn't know the thread (NOT_FOUND, reason
   * THREAD_NOT_FOUND in mq.ai_chat) and `history` isn't empty, it asks again with `history`, the
   * conversation so far, from which the backend starts a new thread. Only each message's role and text
   * are sent.
   */
  ask(threadId: string, question: string, org: string, history: HistoryMessageJson[], model?: string): Promise<AskQuestionResponseJson>;
  history(threadId: string): Promise<GetChatHistoryResponseJson>;
  /** Writes brick code for the prompt, for the runtime the brick will run in. */
  suggestCode(prompt: string, runtimeEnvId: RuntimeEnvironmentId): Promise<FunctionCodeJson>;
  /**
   * The managed AI credits that the questions asked in `org`, as `ask` takes it, are charged to, or null when they aren't, as for an org with its own AI engine. A user who can't read
   * whether the org has one reads the credits all the same. With credits, `ask`
   * takes the `model` to answer with, by its id on the edition's rate card: one
   * that the credits' plan includes, or the plan's first without one. Default: no credits, and `ask`
   * leaves `model` out.
   */
  credits?(org: string): Promise<AssistantCredits | null>;
  /**
   * The signed-in subscriber's managed AI credits, whichever source the assistant uses, so Settings
   * can offer them beside the user's own key: null with no one signed in. Only where the
   * edition offers credits.
   */
  accountCredits?(): Promise<AssistantCredits | null>;
}

/** Where the assistant's AI comes from: a subscriber's managed AI credits, or the user's own key. */
export type AiSource = 'credits' | 'key';

/** The assistant's key settings, without the key. */
export interface AssistantKeyStatus {
  vendor: AiVendor;
  model: string;
  /** Whether a key is set. */
  set: boolean;
  /** Whether "Remember on this device" is on, so the key outlasts the browser session. */
  remember: boolean;
  /**
   * The source the user chose, if any. Without one, the key is used once it's set, and
   * the credits until then. Either way, a source that can't answer, such as credits with no one
   * signed in, gives way to the other.
   */
  source?: AiSource;
  /** The model the user chose for the credits, by its id on the rate card, if any: else the plan's first. */
  creditsModel?: string;
  /** The most, in US dollars, that one conversion of code may spend with the key, where the backend has a limit. */
  spendLimit?: number;
}

/** What `AssistantKey.set` changes. A field left out keeps its value. */
export interface AssistantKeyUpdate {
  key?: string;
  vendor?: AiVendor;
  model?: string;
  remember?: boolean;
  source?: AiSource;
  /** The credits' model, or null for the plan's first. */
  creditsModel?: string | null;
  /** The most, in US dollars, that one conversion of code may spend with the key. */
  spendLimit?: number;
}

/**
 * The user's own AI key, which the single-user assistant calls the vendor with. Only
 * the single-user edition has it: backend-http has none. The key is kept in the window, and
 * travels to the backend only with the calls that need it, `Assistant.ask`,
 * `Assistant.suggestCode`, `CodeImport.convert` and `CodeReview.review`. Nothing here gives the key
 * back.
 */
export interface AssistantKey {
  status(): Promise<AssistantKeyStatus>;
  /**
   * Sets the key, the vendor, the model or "Remember on this device", and resolves with the new
   * status. Turning "Remember" off forgets the key on this device once the session ends, and keeps
   * it for this session. An empty key or model, or an unknown vendor, rejects with INVALID_ARGUMENT.
   */
  set(update: AssistantKeyUpdate): Promise<AssistantKeyStatus>;
  /** Removes the key, from every tab of the app, and keeps the other settings. */
  clear(): Promise<void>;
}

/** One model call that the backend made for the user, with what it took and cost, never the key or the conversation's text. */
export interface AiCall {
  /** When the answer came, or the call failed, as an ISO 8601 time. */
  at: string;
  /** What made the call, such as "The assistant" or "The notebook specialist". */
  agent: string;
  /** The vendor, such as anthropic, or managed for credits. */
  vendor: string;
  model: string;
  /** The answer's tokens, as the vendor counted them, where it said. */
  tokens?: { input: number; cacheRead: number; cacheWrite: number; output: number };
  /** The estimated cost at the model's list prices, in US dollars. Absent for credits. */
  cost?: number;
  /** The request's size, in characters: its instructions, its tools' definitions and its conversation. */
  sent: { instructions: number; tools: number; conversation: number };
  /** Why the call failed, when it did. */
  error?: string;
}

/** The latest AI calls the backend made, which only the single-user edition keeps. */
export interface AiCalls {
  /** The calls since the app opened, up to the latest few hundred, oldest first. */
  list(): Promise<AiCall[]>;
}

/** The assistant's past chats, kept in the browser, which only the single-user edition keeps. */
export interface SavedChats {
  /** The saved chats, the latest first. */
  list(): Promise<SavedChat[]>;
  /** Puts a saved chat back in the backend to ask in again, and resolves with its thread. NOT_FOUND when it's no longer saved. */
  open(id: string): Promise<ChatThreadJson>;
  remove(id: string): Promise<void>;
}
