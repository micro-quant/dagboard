// The engine for Anthropic's Messages API, called from the monoserver's worker with the user's own
// key and the fetch it's given, with no SDK. Browsers may call the API directly only with the
// anthropic-dangerous-direct-browser-access header, which CORS then allows. It fetches nothing but
// ANTHROPIC_MESSAGES_URL. Errors are the monoserver's own messages, with the vendor's message after
// them (vendor.ts), and the body tells an empty credit balance and a too long conversation from
// other refusals, which Anthropic sends with 400. It never forces a tool: Anthropic's newer models
// refuse a tool_choice of `tool` or `any` with 400, so a request's toolChoice leaves the choice to
// the model, and the caller asks again when the model answers without the tool.

import type { AiUsage } from '@microquant/contracts/assistant';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { AnswerTooLong, type ClearToolResults, type Engine, type EngineMessage, type EnginePart, type EngineRequest } from './engine.ts';
import { abortableSleep, count, declined, isObject, NO_CREDIT, postToVendor } from './vendor.ts';

export { vendorError } from './vendor.ts';

/** The one URL the engine fetches. */
export const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages';

const ANTHROPIC_VERSION = '2023-06-01';
// Room for a long answer or a whole dagboard in one tool call, without streaming
const MAX_TOKENS = 16000;
// The models that take `fallbacks: "default"`: when the model declines a request, the API asks
// another model in the same call, chosen by why it declined
const FALLBACK_MODELS = new Set(['claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5']);
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
// Clearing old tool results on the API's side
const CONTEXT_MANAGEMENT_BETA = 'context-management-2025-06-27';

export interface AnthropicEngineOptions {
  key: string;
  model: string;
  fetch: typeof fetch;
  /** Waits between attempts, until the signal aborts. Default: a timer. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

type Block = { type: string; [field: string]: unknown };
type AnthropicMessage = { role: 'user' | 'assistant'; content: Block[] };

export class AnthropicEngine implements Engine {
  private readonly key: string;
  private readonly model: string;
  private readonly fetch: typeof fetch;
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;

  constructor({ key, model, fetch, sleep = abortableSleep }: AnthropicEngineOptions) {
    this.key = key;
    this.model = model;
    this.fetch = fetch;
    this.sleep = sleep;
  }

  async reply({ instructions, tools, messages, clearToolResults, effort, signal }: EngineRequest): Promise<EngineMessage> {
    const fallbacks = FALLBACK_MODELS.has(this.model);
    const body = {
      model: this.model,
      max_tokens: MAX_TOKENS,
      // Caches the instructions, the tools and the conversation so far, which every turn of a
      // tool loop sends again. The automatic breakpoint moves to the end of the conversation at
      // each turn, and finds an earlier entry only where the conversation came back unchanged, so
      // the instructions carry a breakpoint of their own: the tools and the instructions, the
      // largest part of every call, are read from the cache even when the conversation's start
      // differs, such as a chat's history replayed as text or old tool results cleared.
      cache_control: { type: 'ephemeral' },
      ...(instructions === '' ? {} : { system: [{ type: 'text', text: instructions, cache_control: { type: 'ephemeral' } }] }),
      ...(tools.length === 0 ? {} : { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, input_schema: inputSchema })) }),
      ...(effort === undefined ? {} : { output_config: { effort } }),
      messages: toAnthropic(messages),
      ...(fallbacks ? { fallbacks: 'default' } : {}),
      ...(clearToolResults === undefined ? {} : { context_management: { edits: [clearToolUses(clearToolResults)] } }),
    };
    const betas = [...(fallbacks ? [FALLBACK_BETA] : []), ...(clearToolResults === undefined ? [] : [CONTEXT_MANAGEMENT_BETA])];
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-api-key': this.key,
      'anthropic-version': ANTHROPIC_VERSION,
      'anthropic-dangerous-direct-browser-access': 'true',
      ...(betas.length === 0 ? {} : { 'anthropic-beta': betas.join(',') }),
    };
    const response = await postToVendor({
      url: ANTHROPIC_MESSAGES_URL, key: this.key, headers, body, model: this.model, fetch: this.fetch, sleep: this.sleep, signal, classify: classifyAnthropicError,
    });
    return fromAnthropic(response);
  }
}

// The context editing that clears old tool results, which the API does before the model reads the
// conversation, leaving a note in each cleared result's place
function clearToolUses({ trigger, keep, clearAtLeast, exclude }: ClearToolResults): Record<string, unknown> {
  return {
    type: 'clear_tool_uses_20250919',
    trigger: { type: 'input_tokens', value: trigger },
    keep: { type: 'tool_uses', value: keep },
    clear_at_least: { type: 'input_tokens', value: clearAtLeast },
    ...(exclude.length === 0 ? {} : { exclude_tools: exclude }),
  };
}

/**
 * The status that an error answer means: Anthropic says an empty credit balance, and a prompt
 * longer than the model's context, with 400 and an invalid_request_error, which its message tells
 * apart.
 */
export function classifyAnthropicError(status: number, body: unknown): number {
  const said = JSON.stringify(body ?? '').toLowerCase();
  if (status === 400 && /credit balance is too low|purchase credits/.test(said)) {
    return NO_CREDIT;
  }
  if (status === 400 && /prompt is too long/.test(said)) {
    return 413;
  }
  return status;
}

// The conversation as Messages API messages. Messages that come back from the API carry their own
// content, thinking blocks included, which goes back unchanged. Consecutive messages of one role
// become one, and a conversation that starts with the assistant gets a user turn first, as the
// API asks.
function toAnthropic(messages: readonly EngineMessage[]): AnthropicMessage[] {
  const out: AnthropicMessage[] = [];
  for (const message of messages) {
    const content = Array.isArray(message.vendorContent) ? (message.vendorContent as Block[]) : message.parts.flatMap(toBlock);
    if (content.length === 0) {
      continue;
    }
    const last = out.at(-1);
    if (last?.role === message.role) {
      last.content = [...last.content, ...content];
    } else {
      out.push({ role: message.role, content });
    }
  }
  if (out[0]?.role === 'assistant') {
    out.unshift({ role: 'user', content: [{ type: 'text', text: 'Continue our conversation.' }] });
  }
  return out;
}

function toBlock(part: EnginePart): Block[] {
  switch (part.type) {
    case 'text':
      // The API refuses empty text blocks
      return part.text === '' ? [] : [{ type: 'text', text: part.text }];
    case 'tool_call':
      return [{ type: 'tool_use', id: part.id, name: part.name, input: part.arguments }];
    case 'tool_result':
      return [{ type: 'tool_result', tool_use_id: part.callId, content: part.output, is_error: part.isError }];
  }
}

// The API's answer as the assistant's message: its text and tool calls, and its content as it came
function fromAnthropic(response: unknown): EngineMessage {
  const { content, stop_reason: stopReason } = (response ?? {}) as { content?: unknown; stop_reason?: unknown };
  if (!Array.isArray(content)) {
    throw new RpcError(Code.INTERNAL, "The AI vendor's answer couldn't be read");
  }
  if (stopReason === 'refusal') {
    throw declined();
  }
  const parts: EnginePart[] = [];
  for (const block of content as Block[]) {
    if (block?.type === 'text' && typeof block.text === 'string') {
      parts.push({ type: 'text', text: block.text });
    } else if (block?.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
      parts.push({ type: 'tool_call', id: block.id, name: block.name, arguments: block.input });
    }
  }
  const usage = usageOf((response as { usage?: unknown }).usage);
  // A tool call cut off at the token limit may have lost part of its arguments
  if (stopReason === 'max_tokens' && parts.some(({ type }) => type === 'tool_call')) {
    throw new AnswerTooLong(MAX_TOKENS, usage);
  }
  return { role: 'assistant', parts, vendorContent: content, ...(usage !== undefined && { usage }) };
}

// The answer's tokens: Anthropic counts cache reads and writes apart from the rest of the input
function usageOf(usage: unknown): AiUsage | undefined {
  if (!isObject(usage)) {
    return undefined;
  }
  return {
    input: count(usage.input_tokens), cacheRead: count(usage.cache_read_input_tokens), cacheWrite: count(usage.cache_creation_input_tokens), output: count(usage.output_tokens),
  };
}
