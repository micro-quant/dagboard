// The engine for OpenAI's Chat Completions API, which xAI's API follows too, so one engine
// serves both, each vendor at its own URL. It's called from the monoserver's worker with the user's
// own key, as `Authorization: Bearer`, and the fetch it's given, with no SDK, and fetches nothing
// but its vendor's URL. Errors are the monoserver's own messages, with the vendor's message after
// them (vendor.ts), and the body tells a refused key, a used-up credit, an unknown model and a too
// long conversation from other refusals.

import { AI_PROVIDERS, type AiUsage } from '@microquant/contracts/assistant';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { AnswerTooLong, type Engine, type EngineMessage, type EnginePart, type EngineRequest } from './engine.ts';
import { abortableSleep, count, declined, isObject, NO_CREDIT, postToVendor } from './vendor.ts';

/** The one URL the engine fetches for OpenAI. */
export const OPENAI_COMPLETIONS_URL = `${AI_PROVIDERS.openai.api}/v1/chat/completions`;
/** The one URL the engine fetches for xAI. */
export const XAI_COMPLETIONS_URL = `${AI_PROVIDERS.xai.api}/v1/chat/completions`;

/**
 * The xAI models that take a request's effort as `reasoning_effort`, with low, medium and high as
 * the engine's own. Any other model gets none: Grok 4.3 stays at its own default, lower than the
 * medium the chat asks for, and a model the engine doesn't know may refuse the field.
 */
export const XAI_REASONING_EFFORT_MODELS: readonly string[] = ['grok-4.5', 'grok-4.6', 'grok-4.7'];

// Room for the model's reasoning, which counts toward it, and a long answer or a whole dagboard in
// one tool call, without streaming
const MAX_TOKENS = 32000;

export interface ChatCompletionsEngineOptions {
  /** The URL of the vendor's Chat Completions: OPENAI_COMPLETIONS_URL or XAI_COMPLETIONS_URL. */
  url: string;
  key: string;
  model: string;
  fetch: typeof fetch;
  /**
   * Whether the model takes a request's effort as `reasoning_effort`, whose low, medium and high
   * are the engine's own: OpenAI's reasoning models do, and xAI's in XAI_REASONING_EFFORT_MODELS.
   * Off, the request carries none, and the model thinks as much as its own default. Default: false.
   */
  reasoningEffort?: boolean;
  /** Waits between attempts, until the signal aborts. Default: a timer. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

type ChatMessage = { role: 'system' | 'user' | 'assistant' | 'tool'; [field: string]: unknown };

export class ChatCompletionsEngine implements Engine {
  private readonly url: string;
  private readonly key: string;
  private readonly model: string;
  private readonly fetch: typeof fetch;
  private readonly reasoningEffort: boolean;
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;

  constructor({ url, key, model, fetch, reasoningEffort = false, sleep = abortableSleep }: ChatCompletionsEngineOptions) {
    this.url = url;
    this.key = key;
    this.model = model;
    this.fetch = fetch;
    this.reasoningEffort = reasoningEffort;
    this.sleep = sleep;
  }

  async reply({ instructions, tools, messages, toolChoice, effort, signal }: EngineRequest): Promise<EngineMessage> {
    const body = {
      model: this.model,
      max_completion_tokens: MAX_TOKENS,
      messages: [...(instructions === '' ? [] : [{ role: 'system', content: instructions }]), ...toChat(messages)],
      ...(tools.length === 0
        ? {}
        : { tools: tools.map(({ name, description, inputSchema }) => ({ type: 'function', function: { name, description, parameters: inputSchema } })) }),
      ...(toolChoice === undefined ? {} : { tool_choice: { type: 'function', function: { name: toolChoice } } }),
      ...(effort === undefined || !this.reasoningEffort ? {} : { reasoning_effort: effort }),
    };
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${this.key}` };
    const response = await postToVendor({
      url: this.url, key: this.key, headers, body, model: this.model, fetch: this.fetch, sleep: this.sleep, signal, classify: classifyChatError,
    });
    return fromChat(response);
  }
}

/**
 * The status that an error answer means: OpenAI says a used-up quota with 429, and xAI a refused key
 * or a model it doesn't have with 400 and used-up credits with 403, which their bodies tell apart.
 */
export function classifyChatError(status: number, body: unknown): number {
  const said = JSON.stringify(body ?? '').toLowerCase();
  if (said.includes('insufficient_quota') || ((status === 400 || status === 403) && /credits|spending limit|billing/.test(said))) {
    return NO_CREDIT;
  }
  if (status === 400 && /incorrect api key|invalid api key|invalid_api_key/.test(said)) {
    return 401;
  }
  if (status === 400 && /context_length_exceeded|maximum context length|prompt is too long/.test(said)) {
    return 413;
  }
  if (status === 400 && /model_not_found|model [^"]* does not exist/.test(said)) {
    return 404;
  }
  return status;
}

// The conversation as Chat Completions messages: a tool's result is a `tool` message, which follows
// the assistant message that called it, and the user's text a `user` message after them.
function toChat(messages: readonly EngineMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const { role, parts } of messages) {
    if (role === 'assistant') {
      const text = parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n');
      const calls = parts.flatMap((part) =>
        part.type === 'tool_call' ? [{ id: part.id, type: 'function', function: { name: part.name, arguments: JSON.stringify(part.arguments ?? {}) } }] : [],
      );
      if (text === '' && calls.length === 0) {
        continue;
      }
      out.push({ role, content: text === '' ? null : text, ...(calls.length === 0 ? {} : { tool_calls: calls }) });
      continue;
    }
    for (const part of parts) {
      if (part.type === 'tool_result') {
        out.push({ role: 'tool', tool_call_id: part.callId, content: part.isError ? `Error: ${part.output}` : part.output });
      }
    }
    const text = parts.flatMap((part) => (part.type === 'text' && part.text !== '' ? [part.text] : [])).join('\n');
    if (text !== '') {
      out.push({ role: 'user', content: text });
    }
  }
  return out;
}

// The API's answer as the assistant's message: its text and tool calls
function fromChat(response: unknown): EngineMessage {
  const choice = isObject(response) && Array.isArray(response.choices) ? response.choices[0] : undefined;
  const message = isObject(choice) ? choice.message : undefined;
  if (!isObject(choice) || !isObject(message)) {
    throw new RpcError(Code.INTERNAL, "The AI vendor's answer couldn't be read");
  }
  if (choice.finish_reason === 'content_filter' || (typeof message.refusal === 'string' && message.refusal !== '')) {
    throw declined();
  }
  const parts: EnginePart[] = [];
  if (typeof message.content === 'string' && message.content !== '') {
    parts.push({ type: 'text', text: message.content });
  }
  for (const call of Array.isArray(message.tool_calls) ? (message.tool_calls as unknown[]) : []) {
    const fn = isObject(call) ? call.function : undefined;
    if (isObject(call) && typeof call.id === 'string' && isObject(fn) && typeof fn.name === 'string') {
      parts.push({ type: 'tool_call', id: call.id, name: fn.name, arguments: parsed(fn.arguments) });
    }
  }
  const usage = isObject(response) ? usageOf(response.usage) : undefined;
  // A tool call cut off at the token limit may have lost part of its arguments
  if (choice.finish_reason === 'length' && parts.some(({ type }) => type === 'tool_call')) {
    throw new AnswerTooLong(MAX_TOKENS, usage);
  }
  return { role: 'assistant', parts, ...(usage !== undefined && { usage }) };
}

// The answer's tokens: the prompt's count includes the tokens read from the cache, which the
// details give, and the completion's includes the reasoning
function usageOf(usage: unknown): AiUsage | undefined {
  if (!isObject(usage)) {
    return undefined;
  }
  const prompt = count(usage.prompt_tokens);
  const cached = Math.min(prompt, count(isObject(usage.prompt_tokens_details) ? usage.prompt_tokens_details.cached_tokens : undefined));
  return { input: prompt - cached, cacheRead: cached, cacheWrite: 0, output: count(usage.completion_tokens) };
}

// A tool call's arguments, which the API gives as JSON text: as they came when they aren't JSON,
// so the tool says what's wrong with them
function parsed(args: unknown): unknown {
  if (typeof args !== 'string') {
    return args ?? {};
  }
  if (args.trim() === '') {
    return {};
  }
  try {
    return JSON.parse(args) as unknown;
  } catch {
    return args;
  }
}
