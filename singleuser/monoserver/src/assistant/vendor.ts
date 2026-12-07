// What the engines for the vendors' own APIs share: one POST of JSON to the vendor's one
// URL, with the user's key in its headers and without the page's credentials, tried three times on
// a failed connection, a timeout, a conflict or a server error, five times on the rate limit or
// overload, and the monoserver's own errors for the vendor's HTTP status. An error adds the
// vendor's own message after the monoserver's hint, so the user sees the vendor's reason too, such
// as an empty credit balance: only that message, on one line, capped, and with the user's key and
// anything shaped like a key taken out, since a vendor may quote the key it refused.

import { AI_KEY_ERROR_DOMAIN, AI_KEY_REFUSED } from '@microquant/contracts/assistant';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { AI_CHAT_DOMAIN, errorInfo, THREAD_TOO_LONG } from './errors.ts';

// As ai-assistant retries OpenAI: three attempts, on a timeout, a conflict, the rate limit, a
// server error or a failed connection
const BACKOFFS_MS = [500, 1500];
// The rate limit and overload (429, and Anthropic's 529) last longer, and a long tool loop such as a
// conversion meets them often on a new account: four more attempts, each after the vendor's
// retry-after when it gives one, at most MAX_WAIT_MS, so that the work done so far isn't lost
const BUSY_BACKOFFS_MS = [2000, 5000, 15000, 30000];
const MAX_WAIT_MS = 60_000;
const busy = (status: number): boolean => status === 429 || status === 529;

/** The vendor's credit or quota is used up: not retried, unlike the rate limit. */
export const NO_CREDIT = 402;

interface VendorPost {
  url: string;
  /** The user's key, which the vendor's message never repeats. */
  key: string;
  headers: Record<string, string>;
  body: unknown;
  /** The model the call names, which the errors name. */
  model: string;
  fetch: typeof fetch;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  signal: AbortSignal;
  /**
   * The status to answer for an error response, from its status and its body, for a vendor whose
   * status alone doesn't say a refused key (401) or a used-up credit (NO_CREDIT). Default: the
   * status.
   */
  classify?: (status: number, body: unknown) => number;
}

/** The vendor's answer, parsed, or the monoserver's error for its failure. Rejects with the signal's reason when it aborts. */
export async function postToVendor({ url, key, headers, body, model, fetch, sleep, signal, classify }: VendorPost): Promise<unknown> {
  const text = JSON.stringify(body);
  // The retries so far: on the rate limit or overload, and on anything else retriable
  let busyRetries = 0;
  let retries = 0;
  for (;;) {
    let response: Response;
    try {
      response = await fetch(url, { method: 'POST', headers, body: text, signal, credentials: 'omit' });
    } catch {
      if (signal.aborted) {
        throw signal.reason;
      }
      if (retries < BACKOFFS_MS.length) {
        await sleep(BACKOFFS_MS[retries++]!, signal);
        continue;
      }
      throw new RpcError(Code.UNAVAILABLE, "Couldn't reach the AI vendor. Check the connection, and try again.");
    }
    if (response.ok) {
      try {
        return await response.json();
      } catch {
        if (signal.aborted) {
          throw signal.reason;
        }
        throw new RpcError(Code.INTERNAL, "The AI vendor's answer couldn't be read");
      }
    }
    const answer = await errorBody(response);
    const status = classify === undefined ? response.status : classify(response.status, answer);
    if (busy(status) && busyRetries < BUSY_BACKOFFS_MS.length) {
      await sleep(waitOf(response.headers, BUSY_BACKOFFS_MS[busyRetries++]!), signal);
      continue;
    }
    if (!busy(status) && retriable(status) && retries < BACKOFFS_MS.length) {
      await sleep(BACKOFFS_MS[retries++]!, signal);
      continue;
    }
    throw vendorError(status, model, vendorSaid(answer, key));
  }
}

/**
 * How long to wait before trying again: the vendor's retry-after-ms or retry-after, in seconds, or
 * `backoff` when it gives neither, at most MAX_WAIT_MS.
 */
export function waitOf(headers: Headers, backoff: number): number {
  const ms = Number(headers.get('retry-after-ms') ?? '');
  const seconds = Number(headers.get('retry-after') ?? '');
  const asked = headers.has('retry-after-ms') && Number.isFinite(ms) && ms >= 0
    ? ms
    : headers.has('retry-after') && Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : backoff;
  return Math.min(asked, MAX_WAIT_MS);
}

const retriable = (status: number): boolean => status === 408 || status === 409 || status === 429 || status >= 500;

/** An error response's body, parsed as JSON, or undefined when it isn't JSON. */
async function errorBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

/** The longest the vendor's message gets, after which it's cut with an ellipsis. */
export const MAX_VENDOR_SAID = 300;

// What stands in the vendor's message for the user's key, or anything shaped like one
const KEY_MARK = '[key]';
// Keys as the vendors give them, or quote them partly masked: OpenAI's sk-, Anthropic's
// sk-ant-, xAI's xai- and Google's AIza, followed by the key's characters or a mask's asterisks
const KEY_SHAPED = /(?:sk-|xai-|AIza)[\w*-]{4,}/g;
// A run long enough to be part of a key, which is taken out when the user's key holds it
const KEY_PART = /[\w-]{8,}/g;

/**
 * The vendor's own message in an error body, on one line and at most MAX_VENDOR_SAID long, with the
 * user's key, any part of it eight characters or longer and anything shaped like a key taken out.
 * Reads `error.message`, as Anthropic, OpenAI and Gemini send it, `error` when it's a string, as
 * xAI's may be, and a top-level `message`, from the body or from the first item of a list, as
 * Gemini sometimes sends. Undefined when the body has none.
 */
export function vendorSaid(body: unknown, key: string): string | undefined {
  const found = messageOf(Array.isArray(body) ? body[0] : body);
  if (found === undefined) {
    return undefined;
  }
  const said = found
    .replace(KEY_SHAPED, KEY_MARK)
    .replace(KEY_PART, (part) => (key !== '' && key.includes(part) ? KEY_MARK : part))
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim();
  if (said === '') {
    return undefined;
  }
  return said.length > MAX_VENDOR_SAID ? `${said.slice(0, MAX_VENDOR_SAID - 1).trimEnd()}…` : said;
}

function messageOf(body: unknown): string | undefined {
  if (!isObject(body)) {
    return undefined;
  }
  const { error, message } = body;
  if (typeof error === 'string') {
    return error;
  }
  if (isObject(error) && typeof error.message === 'string') {
    return error.message;
  }
  return typeof message === 'string' ? message : undefined;
}

/**
 * The monoserver's error for the vendor's HTTP status: its hint, and the vendor's own message after
 * it when there is one.
 */
export function vendorError(status: number, model: string, said?: string): RpcError {
  const error = hintFor(status, model);
  if (said === undefined) {
    return error;
  }
  return new RpcError(error.code, `${error.message} The vendor said: "${said}"`, error.details);
}

function hintFor(status: number, model: string): RpcError {
  switch (status) {
    case 401:
      return new RpcError(Code.UNAUTHENTICATED, 'The AI vendor refused the key. Check it, or set another.', [errorInfo(AI_KEY_REFUSED, AI_KEY_ERROR_DOMAIN)]);
    case NO_CREDIT:
      return new RpcError(Code.FAILED_PRECONDITION, "The AI vendor refused the request: your account with the vendor is out of credit or quota. Check its billing.");
    case 403:
      return new RpcError(Code.PERMISSION_DENIED, `The AI vendor refused the key for this request: it may not be allowed to use ${model}.`, [
        errorInfo(AI_KEY_REFUSED, AI_KEY_ERROR_DOMAIN),
      ]);
    case 404:
      return new RpcError(Code.FAILED_PRECONDITION, `The AI vendor doesn't know the model ${model}. Choose another in the assistant's settings.`);
    case 400:
      return new RpcError(Code.FAILED_PRECONDITION, "The AI vendor refused the request (HTTP 400). Check the model, and your account's credit with the vendor.");
    case 413:
      // THREAD_TOO_LONG, so the app's next question starts a new conversation
      return new RpcError(Code.RESOURCE_EXHAUSTED, 'The conversation is too large for the AI vendor. Start a new one.', [
        errorInfo(THREAD_TOO_LONG, AI_CHAT_DOMAIN),
      ]);
    case 429:
      return new RpcError(Code.RESOURCE_EXHAUSTED, "The AI vendor's rate limit was reached. Try again in a moment.");
  }
  if (retriable(status)) {
    return new RpcError(Code.UNAVAILABLE, `The AI vendor is unavailable or overloaded (HTTP ${status}). Try again in a moment.`);
  }
  if (status >= 400 && status < 500) {
    // FAILED_PRECONDITION, whose message the app shows, as it does for the statuses above
    return new RpcError(Code.FAILED_PRECONDITION, `The AI vendor refused the request (HTTP ${status}).`);
  }
  return new RpcError(Code.UNKNOWN, `The AI vendor answered HTTP ${status}`);
}

/** The model declined to answer, or the vendor's moderation stopped the prompt or the answer. */
export const declined = (): RpcError =>
  new RpcError(Code.FAILED_PRECONDITION, 'The model declined to answer. Rephrase the request, or choose another model.');

export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    const abort = (): void => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener('abort', abort, { once: true });
  });
}

/** Whether `value` is a plain object. */
export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A token count a vendor reported: 0 for anything but a non-negative number. */
export const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);
