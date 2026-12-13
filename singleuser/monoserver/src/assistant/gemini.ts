// The engine for Google's Gemini API, generateContent on the Generative Language API, called
// from the monoserver's worker with the user's own key, in the `x-goog-api-key` header, and the
// fetch it's given, with no SDK. It fetches nothing but geminiUrl(model). As the account service's
// Gemini engine on Vertex AI, a model message goes back as it came, with its
// thought signatures, which Gemini checks within a tool loop, and a function call that came without
// an id gets one, and its response goes back without it. Errors are the monoserver's own messages,
// with the vendor's message after them (vendor.ts), and the body tells a refused key and a too long
// conversation from other refusals.

import { AI_PROVIDERS, type AiUsage } from '@microquant/contracts/assistant';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { AnswerTooLong, type Engine, type EngineMessage, type EnginePart, type EngineRequest } from './engine.ts';
import { abortableSleep, count, declined, isObject, postToVendor } from './vendor.ts';

/** The one URL the engine fetches, for the model. */
export const geminiUrl = (model: string): string => `${AI_PROVIDERS.gemini.api}/v1beta/models/${encodeURIComponent(model)}:generateContent`;

// Room for the model's thoughts, which count toward it, and a long answer or a whole dagboard in
// one tool call, without streaming
const MAX_TOKENS = 32000;
/** The fields of Gemini's parts that go back to it as they came. */
const GEMINI_FIELDS = new Set(['text', 'thought', 'thoughtSignature', 'functionCall']);
/** The finish reasons of an answer that Gemini's safety settings stopped. */
const GEMINI_REFUSALS = new Set(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY']);
/** Starts the ids given to the function calls Gemini made without one, numbered on from the conversation's calls. */
export const GEMINI_CALL = 'gemini-call-';

export interface GeminiEngineOptions {
  key: string;
  model: string;
  fetch: typeof fetch;
  /** Waits between attempts, until the signal aborts. Default: a timer. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

type Fields = Record<string, unknown>;

export class GeminiEngine implements Engine {
  private readonly key: string;
  private readonly model: string;
  private readonly fetch: typeof fetch;
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;

  constructor({ key, model, fetch, sleep = abortableSleep }: GeminiEngineOptions) {
    this.key = key;
    this.model = model;
    this.fetch = fetch;
    this.sleep = sleep;
  }

  async reply({ instructions, tools, messages, toolChoice, effort, signal }: EngineRequest): Promise<EngineMessage> {
    const body = {
      contents: toContents(messages),
      // Gemini's thinking levels low, medium and high are the engine's own efforts
      generationConfig: { maxOutputTokens: MAX_TOKENS, ...(effort === undefined ? {} : { thinkingConfig: { thinkingLevel: effort } }) },
      ...(instructions === '' ? {} : { systemInstruction: { parts: [{ text: instructions }] } }),
      ...(tools.length === 0
        ? {}
        : { tools: [{ functionDeclarations: tools.map(({ name, description, inputSchema }) => ({ name, description, parametersJsonSchema: inputSchema })) }] }),
      ...(toolChoice === undefined ? {} : { toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [toolChoice] } } }),
    };
    const headers = { 'content-type': 'application/json', 'x-goog-api-key': this.key };
    const response = await postToVendor({
      url: geminiUrl(this.model), key: this.key, headers, body, model: this.model, fetch: this.fetch, sleep: this.sleep, signal, classify: classifyGeminiError,
    });
    return fromGemini(response, messages);
  }
}

/** The status that an error answer means: Gemini says a refused key with 400 and API_KEY_INVALID. */
export function classifyGeminiError(status: number, body: unknown): number {
  const said = JSON.stringify(body ?? '');
  if (status === 400 && /API_KEY_INVALID|API key not valid/i.test(said)) {
    return 401;
  }
  if (status === 400 && /exceeds the maximum number of tokens|input token count/i.test(said)) {
    return 413;
  }
  return status;
}

// The conversation as Gemini's contents: a model message as it came, when it holds only the fields
// that go back, and its parts otherwise. A function's response names its function, which the call
// it answers gives. A conversation that starts with the model gets a user turn first.
function toContents(messages: readonly EngineMessage[]): unknown[] {
  const names = new Map<string, string>();
  for (const part of messages.flatMap(({ parts }) => parts)) {
    if (part.type === 'tool_call') {
      names.set(part.id, part.name);
    }
  }
  const own = (id: string) => (id.startsWith(GEMINI_CALL) ? {} : { id });
  const contents: { role: string; parts: unknown[] }[] = [];
  for (const message of messages) {
    const answered = asItCame(message);
    if (answered !== undefined) {
      contents.push(answered);
      continue;
    }
    const parts = message.parts.flatMap((part): Fields[] => {
      switch (part.type) {
        case 'text':
          return part.text === '' ? [] : [{ text: part.text }];
        case 'tool_call':
          return [{ functionCall: { ...own(part.id), name: part.name, args: isObject(part.arguments) ? part.arguments : {} } }];
        case 'tool_result':
          return [{
            functionResponse: { ...own(part.callId), name: names.get(part.callId) ?? '', response: part.isError ? { error: part.output } : { output: part.output } },
          }];
      }
    });
    if (parts.length > 0) {
      contents.push({ role: message.role === 'assistant' ? 'model' : 'user', parts });
    }
  }
  if (contents[0]?.role === 'model') {
    contents.unshift({ role: 'user', parts: [{ text: 'Continue our conversation.' }] });
  }
  return contents;
}

// A model message's content as it came, when its parts hold only fields that go back
function asItCame(message: EngineMessage): { role: string; parts: unknown[] } | undefined {
  const content = message.vendorContent;
  if (message.role !== 'assistant' || !isObject(content) || content.role !== 'model' || !Array.isArray(content.parts) || content.parts.length === 0) {
    return undefined;
  }
  return content.parts.every((part) => isObject(part) && Object.keys(part).every((key) => GEMINI_FIELDS.has(key)))
    ? (content as { role: string; parts: unknown[] })
    : undefined;
}

// The API's answer as the assistant's message: its text, without the thoughts, and function calls,
// and its content as it came
function fromGemini(response: unknown, messages: readonly EngineMessage[]): EngineMessage {
  if (!isObject(response)) {
    throw new RpcError(Code.INTERNAL, "The AI vendor's answer couldn't be read");
  }
  const candidate = Array.isArray(response.candidates) && isObject(response.candidates[0]) ? response.candidates[0] : undefined;
  // No candidate: the prompt was blocked
  if (candidate === undefined || GEMINI_REFUSALS.has(candidate.finishReason as string)) {
    throw declined();
  }
  const content = isObject(candidate.content) ? candidate.content : {};
  const earlier = messages.flatMap(({ parts }) => parts).filter(({ type }) => type === 'tool_call').length;
  const parts: EnginePart[] = [];
  let calls = 0;
  for (const part of Array.isArray(content.parts) ? (content.parts as unknown[]) : []) {
    if (!isObject(part)) {
      continue;
    }
    const call = part.functionCall;
    if (isObject(call) && typeof call.name === 'string') {
      const id = typeof call.id === 'string' && call.id !== '' ? call.id : `${GEMINI_CALL}${earlier + calls}`;
      calls++;
      parts.push({ type: 'tool_call', id, name: call.name, arguments: isObject(call.args) ? call.args : {} });
    } else if (typeof part.text === 'string' && part.text !== '' && part.thought !== true) {
      parts.push({ type: 'text', text: part.text });
    }
  }
  const usage = usageOf(response.usageMetadata);
  // A function call cut off at the token limit may have lost part of its arguments
  if (candidate.finishReason === 'MAX_TOKENS' && calls > 0) {
    throw new AnswerTooLong(MAX_TOKENS, usage);
  }
  return { role: 'assistant', parts, ...(isObject(candidate.content) ? { vendorContent: candidate.content } : {}), ...(usage !== undefined && { usage }) };
}

// The answer's tokens: the prompt's count includes the cached content's, and the thoughts are
// counted apart from the candidates, though both are billed as output
function usageOf(usage: unknown): AiUsage | undefined {
  if (!isObject(usage)) {
    return undefined;
  }
  const prompt = count(usage.promptTokenCount);
  const cached = Math.min(prompt, count(usage.cachedContentTokenCount));
  return { input: prompt - cached, cacheRead: cached, cacheWrite: 0, output: count(usage.candidatesTokenCount) + count(usage.thoughtsTokenCount) };
}
