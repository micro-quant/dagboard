// The engine interface: an adapter for one AI vendor's API. It takes the conversation, the
// tools the model may call and the instructions, and gives back the model's next message, with
// its text and the tool calls it asks for. The assistant runs the tool loop over it (service.ts),
// so a vendor adds an adapter, not a loop. An engine is made for one call, with that call's key,
// and dropped when the call ends.

import type { AiUsage, AiVendor } from '@microquant/contracts/assistant';
import { Code, RpcError } from '@microquant/contracts/rpc';

/** A tool the model may call: an AI operation's name, description and input schema. */
export interface EngineTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** Part of a message: text, a tool call the model made, or a tool's result sent back to it. */
export type EnginePart =
  | { type: 'text'; text: string }
  | { type: 'tool_call'; id: string; name: string; arguments: unknown }
  | { type: 'tool_result'; callId: string; output: string; isError: boolean };

export interface EngineMessage {
  role: 'user' | 'assistant';
  parts: EnginePart[];
  /**
   * The vendor's own content for a message the engine gave back, such as Anthropic's thinking
   * blocks. The engine sends it back unchanged in place of `parts`, since some vendors check that
   * a tool loop's earlier turns come back as they were. Only the engine that made it reads it.
   */
  vendorContent?: unknown;
  /** The tokens the answer took, as the vendor counted them, on a message an engine gave back. */
  usage?: AiUsage;
}

/** How much a model may think and write before it answers, from least to most. */
export type Effort = 'low' | 'medium' | 'high';

export interface EngineRequest {
  /** The system prompt: the AI instructions (common/contracts/ai/README.md). */
  instructions: string;
  tools: readonly EngineTool[];
  /** The conversation, oldest first. It starts with a user message. */
  messages: readonly EngineMessage[];
  /**
   * The tool the model must call, by name, such as the one that gives a feature's answer. An engine
   * whose vendor refuses a forced tool leaves the choice to the model, so the caller still checks
   * that the answer calls it. Default: the model chooses.
   */
  toolChoice?: string;
  /**
   * Lets the vendor clear old tool results on its side once the conversation grows, for a long tool
   * loop whose earlier results are done with. An engine whose vendor can't sends them all. Default:
   * none cleared.
   */
  clearToolResults?: ClearToolResults;
  /**
   * How much the model may think and write before it answers, where its vendor lets the caller say:
   * a lower effort costs fewer output tokens. Default: the model's own.
   */
  effort?: Effort;
  /** What makes the call, such as "The assistant", for the log of AI calls (calls.ts). Default: the assistant. */
  agent?: string;
  /** Aborts the vendor's request. */
  signal: AbortSignal;
}

/**
 * Which old tool results the vendor may clear: once a request passes `trigger` input tokens, the
 * results of all but the latest `keep` tool calls, if that clears at least `clearAtLeast` tokens,
 * since each clear costs a new cache of the conversation from that point. The vendor clears them
 * on its side, so the conversation the engine sends stays as it was: models that check their
 * earlier thinking refuse a conversation whose earlier turns changed.
 */
export interface ClearToolResults {
  trigger: number;
  keep: number;
  clearAtLeast: number;
  /** The tools whose results are never cleared, by name. */
  exclude: readonly string[];
}

export interface Engine {
  /**
   * The model's next message, an assistant message: its text, and the tool calls it asks for,
   * if any. Rejects with an RpcError whose message is the monoserver's own, never the vendor's.
   */
  reply(request: EngineRequest): Promise<EngineMessage>;
}

/**
 * The model's answer reached the vendor's token limit in the middle of a tool call, whose
 * arguments may be cut short, so none of its calls can run: RESOURCE_EXHAUSTED, with the tokens the
 * answer took, which are billed all the same. The tool loop asks the model again for smaller steps.
 */
export class AnswerTooLong extends RpcError {
  readonly usage?: AiUsage;

  constructor(limit: number, usage?: AiUsage) {
    super(Code.RESOURCE_EXHAUSTED, `The model's answer was longer than ${limit} tokens`);
    this.name = 'AnswerTooLong';
    if (usage !== undefined) {
      this.usage = usage;
    }
  }
}

/** What a call with the user's own key carries: the vendor, the model and the key. */
export interface KeyCredentials {
  vendor: AiVendor;
  model: string;
  key: string;
}

/**
 * What a subscriber's call carries in place of a key: the account service's origin,
 * the subscriber's Firebase ID token, and the model picked, by its id on the rate card, if any.
 */
export interface ManagedCredentials {
  managed: { service: string; token: string };
  model?: string;
}

/** What a keyed call carries: the user's own key, or a subscriber's sign-in. */
export type EngineCredentials = KeyCredentials | ManagedCredentials;

/** Makes the engine for one call. */
export type EngineFactory = (credentials: EngineCredentials) => Engine;

/** The text of a message's text parts, one per line. */
export const textOf = (message: EngineMessage): string =>
  message.parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');

/** A message's tool calls, in order. */
export const toolCallsOf = (message: EngineMessage) =>
  message.parts.filter((part): part is Extract<EnginePart, { type: 'tool_call' }> => part.type === 'tool_call');
