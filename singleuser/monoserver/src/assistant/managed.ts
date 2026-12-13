// The engine for a subscriber's managed AI: one POST /v1/ai/reply to the
// account service per model turn, with the subscriber's Firebase ID token, which the service checks
// before it asks microQuant's models and charges the subscriber's credits. The tool loop stays the
// assistant's (service.ts), as with the user's own key. It fetches nothing but the service's route.
// Errors are the monoserver's own messages, with the reasons the multi-user assistant gives for the credits, so the
// assistant's panel offers a top-up or the user's own key when none are left.

import {
  AI_SUSPENDED, CREDITS_EXHAUSTED, MANAGED_REPLY_PATH, MODEL_NOT_IN_PLAN, RATE_LIMITED, ManagedShapeError, readManagedRefusal, readManagedReply,
  type ManagedMessage, type ManagedRefusal, type ManagedReplyRequest,
} from '@microquant/contracts/managed-ai';
import { Code, RpcError } from '@microquant/contracts/rpc';
import type { Engine, EngineMessage, EngineRequest } from './engine.ts';
import { abortableSleep } from './vendor.ts';
import { AI_CHAT_DOMAIN, errorInfo, THREAD_TOO_LONG } from './errors.ts';

// Three attempts, on a failed connection or an unavailable service, which charged nothing. Not on a
// 502, which may follow a charged call: the service has already retried the provider.
const BACKOFFS_MS = [500, 1500];

export interface ManagedEngineOptions {
  /** The account service's origin, such as https://api.dagboard.ai. */
  service: string;
  /** The subscriber's Firebase ID token. */
  token: string;
  /** The model, by its id on the rate card. Default: the plan's first. */
  model?: string;
  fetch: typeof fetch;
  /** Waits between attempts, until the signal aborts. Default: a timer. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export class ManagedEngine implements Engine {
  private readonly url: string;
  private readonly token: string;
  private readonly model?: string;
  private readonly fetch: typeof fetch;
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;

  constructor({ service, token, model, fetch, sleep = abortableSleep }: ManagedEngineOptions) {
    this.url = managedReplyUrl(service);
    this.token = token;
    this.model = model;
    this.fetch = fetch;
    this.sleep = sleep;
  }

  async reply({ instructions, tools, messages, toolChoice, effort, signal }: EngineRequest): Promise<EngineMessage> {
    const request: ManagedReplyRequest = {
      ...(this.model === undefined ? {} : { model: this.model }),
      instructions,
      tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
      ...(toolChoice === undefined ? {} : { toolChoice }),
      messages: messages.map(toManaged),
      // The service passes it on to the provider; one that doesn't know it yet leaves it out
      ...(effort === undefined ? {} : { effort }),
    };
    const headers = { 'content-type': 'application/json', authorization: `Bearer ${this.token}` };
    const body = JSON.stringify(request);
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await this.fetch(this.url, { method: 'POST', headers, body, signal, credentials: 'omit' });
      } catch {
        if (signal.aborted) {
          throw signal.reason;
        }
        if (attempt < BACKOFFS_MS.length) {
          await this.sleep(BACKOFFS_MS[attempt], signal);
          continue;
        }
        throw new RpcError(Code.UNAVAILABLE, "Couldn't reach the AI service. Check the connection, and try again.");
      }
      let answer: unknown;
      try {
        answer = await response.json();
      } catch {
        if (signal.aborted) {
          throw signal.reason;
        }
        answer = undefined;
      }
      if (response.ok) {
        return fromManaged(answer);
      }
      if (retriable(response.status) && attempt < BACKOFFS_MS.length) {
        await this.sleep(BACKOFFS_MS[attempt], signal);
        continue;
      }
      throw managedError(response.status, readManagedRefusal(answer));
    }
  }
}

/** The route's URL on the service's origin, which must be https, or http on localhost. */
export function managedReplyUrl(service: string): string {
  let url: URL;
  try {
    url = new URL(MANAGED_REPLY_PATH, service);
  } catch {
    throw new RpcError(Code.INVALID_ARGUMENT, "The account service's address isn't a URL");
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new RpcError(Code.INVALID_ARGUMENT, "The account service's address must be https");
  }
  return url.href;
}

const retriable = (status: number): boolean => status === 503;

/**
 * The monoserver's error for the service's refusal. What the user does next, waiting or their own
 * key, is FAILED_PRECONDITION, whose message the assistant's panel shows.
 */
export function managedError(status: number, { reason, retryAfterSeconds }: Partial<ManagedRefusal>): RpcError {
  if (reason === CREDITS_EXHAUSTED) {
    return new RpcError(Code.RESOURCE_EXHAUSTED, 'Your AI credits have run out', [errorInfo(CREDITS_EXHAUSTED, AI_CHAT_DOMAIN)]);
  }
  if (reason === MODEL_NOT_IN_PLAN) {
    return new RpcError(Code.PERMISSION_DENIED, "Your plan doesn't include this AI model", [errorInfo(MODEL_NOT_IN_PLAN, AI_CHAT_DOMAIN)]);
  }
  if (reason === RATE_LIMITED) {
    const wait = retryAfterSeconds === undefined ? 'a minute' : retryAfterSeconds === 1 ? '1 second' : `${retryAfterSeconds} seconds`;
    return new RpcError(Code.FAILED_PRECONDITION, `You've asked the assistant a lot in the last minute. Try again in ${wait}.`);
  }
  if (reason === AI_SUSPENDED) {
    return new RpcError(Code.FAILED_PRECONDITION, 'Your managed AI is suspended. Settings → Account says why, and how to appeal. Your own AI key still works.');
  }
  switch (status) {
    case 401:
      return new RpcError(Code.FAILED_PRECONDITION, 'Your sign-in has expired. Sign in again in Settings → Account, or link your own AI key.');
    case 403:
      return new RpcError(Code.PERMISSION_DENIED, "The AI service refused the request from this page");
    case 413:
      // THREAD_TOO_LONG, so the app's next question starts a new conversation
      return new RpcError(Code.RESOURCE_EXHAUSTED, 'The conversation is too large for the AI service. Start a new one.', [
        errorInfo(THREAD_TOO_LONG, AI_CHAT_DOMAIN),
      ]);
    case 429:
      return new RpcError(Code.RESOURCE_EXHAUSTED, 'Too many questions are being answered at once. Wait for one to finish, then try again.');
    case 502:
      return new RpcError(Code.UNAVAILABLE, "The AI model didn't answer. Try again in a moment.");
  }
  if (status >= 500) {
    return new RpcError(Code.UNAVAILABLE, `The AI service is unavailable (HTTP ${status}). Try again in a moment.`);
  }
  return new RpcError(Code.UNKNOWN, `The AI service answered HTTP ${status}`);
}

// The engine's message as the route takes it: the provider's own content, which only a managed
// reply gives, goes back as it came
function toManaged({ role, parts, vendorContent }: EngineMessage): ManagedMessage {
  return { role, parts, ...(typeof vendorContent === 'string' && { providerContent: vendorContent }) };
}

function fromManaged(answer: unknown): EngineMessage {
  try {
    const { message } = readManagedReply(answer);
    return { role: 'assistant', parts: message.parts, ...(message.providerContent === undefined ? {} : { vendorContent: message.providerContent }) };
  } catch (error) {
    if (error instanceof ManagedShapeError) {
      throw new RpcError(Code.INTERNAL, "The AI service's answer couldn't be read");
    }
    throw error;
  }
}
