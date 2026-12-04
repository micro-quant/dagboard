// A brick's requests that carry the placeholders of the user's secrets, which go out through the
// frame rather than from the brick's worker, so that a secret's value never enters the worker.
//
// The user's own bricks see a placeholder in place of each secret, `mqsec_` and 32 letters and
// digits, as the multi-user edition's bricks do. A request whose URL, headers or body holds one
// goes, from the host's worker, to the frame that started it, on the port EGRESS brings: the frame
// asks the window to put each secret's value in place of its placeholder, which the window does
// only where the request's host is one the secret may go to, sends the request with the frame's
// own fetch, and puts the placeholders back wherever a value shows in the answer's URL, headers or
// body. The worker gets only that answer.
//
// - **Synchronous.** Python's requests, through urllib3, wait for their answer, so the worker
//   waits on a SharedArrayBuffer, which needs the frame to be cross-origin isolated. The frame
//   first writes the answer's length, the worker then gives a buffer of that length, and the frame
//   writes the answer into it (egressFrame, requestThroughFrame).
// - **No redirects.** The frame follows no redirect of a request with a secret's value, since the
//   browser would send its headers on to wherever the host redirects it.
// - **Only the user's own bricks.** The frame gives EGRESS only to the workers the window says run
//   them, never to a sandbox's or an untrusted source's.
//
// egressFrame is the frame's end, part of its program (frame.ts), so it must use only its
// arguments and the frame's globals.

/** What the frame posts a host's worker that may send requests through it, with the port they go on. */
export const EGRESS = 'mq-egress';

/** What a secret's placeholder starts with, as the multi-user edition's do. */
export const PLACEHOLDER_PREFIX = 'mqsec_';

/** A secret's placeholder anywhere in a text: its prefix and 32 letters and digits. */
export const PLACEHOLDER = /mqsec_[A-Za-z0-9]{32}/g;

/** A request through the frame: its method, URL, headers in order and body. */
export interface EgressRequest {
  method: string;
  url: string;
  headers: [string, string][];
  body?: Uint8Array;
  /** How long it may take, in milliseconds. Default: the frame's. */
  timeoutMs?: number;
}

/** Its answer, with the placeholders back in place of the values, or why it couldn't be sent. */
export type EgressAnswer =
  | { status: number; statusText: string; url: string; headers: [string, string][]; body: Uint8Array }
  | { error: string };

/**
 * What the window answers for a request: the request with the values in place of the placeholders,
 * and each text to put a placeholder back in place of in the answer, or why it refuses.
 */
export type EgressResolution = { request: EgressRequest; redact: [string, string][] } | { error: string };

/** What the worker posts the frame for a request: its id, the request, and the control buffer it waits on. */
export interface EgressAsk {
  id: number;
  request: EgressRequest;
  control: SharedArrayBuffer;
}

/** What the worker posts the frame once it knows the answer's length: the buffer to write the answer to. */
export interface EgressTake {
  id: number;
  data: SharedArrayBuffer;
}

/** How long a request through the frame may take, by default, in milliseconds. */
export const EGRESS_TIMEOUT_MS = 300_000;

/** Whether a text holds a secret's placeholder. */
export const holdsPlaceholder = (text: string): boolean => text.includes(PLACEHOLDER_PREFIX);

/** Whether a request holds a placeholder anywhere: its URL, a header or its body. */
export function carriesPlaceholder(request: Pick<EgressRequest, 'url' | 'headers' | 'body'>): boolean {
  if (holdsPlaceholder(request.url) || request.headers.some(([, value]) => holdsPlaceholder(value) || holdsPlaceholder(basicDecoded(value)))) {
    return true;
  }
  return request.body !== undefined && holdsPlaceholder(new TextDecoder('latin1').decode(request.body));
}

// The credentials of a Basic Authorization header, decoded, where the value is one, or ''
function basicDecoded(value: string): string {
  const [scheme, encoded] = value.split(' ', 2);
  if (scheme?.toLowerCase() !== 'basic' || encoded === undefined) return '';
  try {
    return atob(encoded.trim());
  } catch {
    return '';
  }
}

/**
 * The answer's bytes, as the frame writes them: the length of its JSON part in 4 bytes, little
 * endian, its JSON part, without the body, then the body.
 */
export function encodeAnswer(answer: EgressAnswer): Uint8Array {
  const body = 'error' in answer ? new Uint8Array(0) : answer.body;
  const head = new TextEncoder().encode(JSON.stringify('error' in answer ? answer : { ...answer, body: undefined }));
  const bytes = new Uint8Array(4 + head.length + body.length);
  new DataView(bytes.buffer).setUint32(0, head.length, true);
  bytes.set(head, 4);
  bytes.set(body, 4 + head.length);
  return bytes;
}

/** The answer that encodeAnswer wrote. */
export function decodeAnswer(bytes: Uint8Array): EgressAnswer {
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length))) as EgressAnswer;
  return 'error' in head ? head : { ...head, body: bytes.slice(4 + length) };
}

// The control buffer's states, at its index 0, as egressFrame writes them: waiting, then the
// answer's length at index 1, then the answer written
const WAITING = 0;
const LENGTH = 1;

/** The worker's end of the port EGRESS brings. */
export interface EgressPort {
  postMessage(message: EgressAsk | EgressTake): void;
}

/**
 * Sends `request` through the frame on `port`, and waits for its answer, synchronously: the worker
 * blocks until the frame has written it, or `request.timeoutMs` and a minute more have passed.
 */
export function requestThroughFrame(port: EgressPort, id: number, request: EgressRequest): EgressAnswer {
  const control = new SharedArrayBuffer(8);
  const state = new Int32Array(control);
  const wait = (request.timeoutMs ?? EGRESS_TIMEOUT_MS) + 60_000;
  port.postMessage({ id, request, control });
  if (Atomics.wait(state, 0, WAITING, wait) === 'timed-out') {
    return { error: 'the request through the frame timed out' };
  }
  const length = Atomics.load(state, 1);
  const data = new SharedArrayBuffer(length);
  port.postMessage({ id, data });
  if (Atomics.wait(state, 0, LENGTH, wait) === 'timed-out') {
    return { error: "the request's answer through the frame timed out" };
  }
  return decodeAnswer(new Uint8Array(data).slice());
}

/** What a worker's scope needs for sendThroughFrame: its fetch, which it wraps, and its messages. */
export interface EgressScope {
  fetch: typeof globalThis.fetch;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
}

/**
 * Waits for EGRESS on `scope`, and once it comes, gives the scope `mqEgress`, which Python's
 * requests call (pyodide_host/fetch.py), and wraps its fetch, so that a request that carries a
 * placeholder goes through the frame, as pyodide.http.pyfetch's do. Any other request goes as before.
 * A worker that never gets EGRESS sends every request as before, placeholders and all. The wrapped
 * fetch keeps the properties of the one it wraps.
 */
export function useEgress(scope: EgressScope): void {
  let next = 1;
  scope.addEventListener('message', (event) => {
    const data = event.data as { type?: unknown } | undefined;
    if (data?.type !== EGRESS || event.ports.length !== 1 || 'mqEgress' in scope) {
      return;
    }
    const port = event.ports[0]!;
    const send = (request: EgressRequest): EgressAnswer => requestThroughFrame(port, next++, request);
    Object.assign(scope, { mqEgress: send });
    const fetch = scope.fetch;
    // The wrapper keeps what the fetch it wraps carries, such as the relayed fetch's settled() and
    // waiting(), which the worker calls on its scope's fetch while Pyodide starts
    scope.fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = await egressRequestOf(input, init);
      if (request === undefined || !carriesPlaceholder(request)) {
        return fetch(input, init);
      }
      const answer = send(request);
      if ('error' in answer) {
        throw new TypeError(answer.error);
      }
      // A status that has no body takes none
      const empty = [101, 103, 204, 205, 304].includes(answer.status);
      return new Response(empty ? null : (answer.body as Uint8Array<ArrayBuffer>), { status: answer.status, statusText: answer.statusText, headers: answer.headers });
    }, fetch);
  });
}

// The request a fetch of `input` with `init` makes, or undefined for one whose body it can't read
// at once, such as a stream, which then goes as it is
async function egressRequestOf(input: RequestInfo | URL, init: RequestInit | undefined): Promise<EgressRequest | undefined> {
  const request = input instanceof Request ? input : undefined;
  const url = request?.url ?? (input instanceof URL ? input.href : String(input));
  const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
  const headers: [string, string][] = [];
  new Headers(init?.headers ?? request?.headers).forEach((value, name) => headers.push([name, value]));
  let body: Uint8Array | undefined;
  const given = init?.body ?? undefined;
  if (typeof given === 'string' || given instanceof URLSearchParams) {
    body = new TextEncoder().encode(String(given));
    // The content type a fetch gives such a body
    if (!headers.some(([name]) => name === 'content-type')) {
      headers.push(['content-type', typeof given === 'string' ? 'text/plain;charset=UTF-8' : 'application/x-www-form-urlencoded;charset=UTF-8']);
    }
  } else if (given instanceof ArrayBuffer) {
    body = new Uint8Array(given);
  } else if (ArrayBuffer.isView(given)) {
    body = new Uint8Array(given.buffer, given.byteOffset, given.byteLength);
  } else if (given instanceof Blob) {
    body = new Uint8Array(await given.arrayBuffer());
  } else if (given !== undefined) {
    return undefined;
  } else if (request !== undefined && request.body !== null) {
    body = new Uint8Array(await request.clone().arrayBuffer());
  }
  return { method, url, headers, ...(body !== undefined && { body }) };
}

/**
 * The frame's end of a worker's EGRESS port: answers each request the worker asks on `port`, with
 * `resolve`, which asks the window for the values, and `fetch`, the frame's. Part of the frame's
 * program, so it uses only its arguments and the frame's globals.
 */
export function egressFrame(
  port: MessagePort,
  resolve: (request: EgressRequest) => Promise<EgressResolution>,
  fetch: typeof globalThis.fetch,
  defaultTimeoutMs = 300_000,
): void {
  const answers = new Map<number, { control: Int32Array; bytes: Uint8Array }>();

  const toBytes = (answer: EgressAnswer): Uint8Array => {
    const body = 'error' in answer ? new Uint8Array(0) : answer.body;
    const head = new TextEncoder().encode(JSON.stringify('error' in answer ? answer : { ...answer, body: undefined }));
    const bytes = new Uint8Array(4 + head.length + body.length);
    new DataView(bytes.buffer).setUint32(0, head.length, true);
    bytes.set(head, 4);
    bytes.set(body, 4 + head.length);
    return bytes;
  };

  // `bytes` with each of `pairs`' texts replaced by its placeholder
  const redactBytes = (bytes: Uint8Array, pairs: readonly [Uint8Array, Uint8Array][]): Uint8Array => {
    let out = bytes;
    for (const [from, to] of pairs) {
      if (from.length === 0) continue;
      const parts: Uint8Array[] = [];
      let start = 0;
      for (let at = 0; at <= out.length - from.length; ) {
        let match = true;
        for (let k = 0; k < from.length; k++) {
          if (out[at + k] !== from[k]) {
            match = false;
            break;
          }
        }
        if (match) {
          parts.push(out.subarray(start, at), to);
          at += from.length;
          start = at;
        } else {
          at++;
        }
      }
      if (parts.length === 0) continue;
      parts.push(out.subarray(start));
      const joined = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
      let offset = 0;
      for (const part of parts) {
        joined.set(part, offset);
        offset += part.length;
      }
      out = joined;
    }
    return out;
  };

  const redactText = (text: string, pairs: readonly [string, string][]): string => pairs.reduce((t, [from, to]) => (from === '' ? t : t.split(from).join(to)), text);

  const answer = async (request: EgressRequest): Promise<EgressAnswer> => {
    let resolved: EgressResolution;
    try {
      resolved = await resolve(request);
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
    if ('error' in resolved) return resolved;
    const { request: out, redact } = resolved;
    const encoder = new TextEncoder();
    const pairs = redact.map(([from, to]) => [encoder.encode(from), encoder.encode(to)] as [Uint8Array, Uint8Array]);
    try {
      const response = await fetch(out.url, {
        method: out.method,
        headers: out.headers,
        ...(out.body !== undefined && out.method !== 'GET' && out.method !== 'HEAD' && { body: out.body as Uint8Array<ArrayBuffer> }),
        credentials: 'omit',
        cache: 'no-store',
        // A redirect would carry a header that holds a value to wherever the host sends it, which
        // may be a host the secret may not go to, so a request with values follows none
        redirect: 'error',
        signal: AbortSignal.timeout(out.timeoutMs ?? defaultTimeoutMs),
      });
      const body = redactBytes(new Uint8Array(await response.arrayBuffer()), pairs);
      const headers: [string, string][] = [];
      response.headers.forEach((value, name) => headers.push([name, redactText(value, redact)]));
      return {
        status: response.status,
        statusText: redactText(response.statusText, redact),
        url: redactText(response.url || out.url, redact),
        headers,
        body,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { error: `A network error occurred: ${redactText(message, redact)}; its host may be unreachable, or not let other sites read its answers (CORS)` };
    }
  };

  port.onmessage = ({ data }: MessageEvent<EgressAsk | EgressTake | null>) => {
    if (data !== null && 'request' in data && data.control instanceof SharedArrayBuffer) {
      const control = new Int32Array(data.control);
      void answer(data.request).then((result) => {
        const bytes = toBytes(result);
        answers.set(data.id, { control, bytes });
        Atomics.store(control, 1, bytes.length);
        Atomics.store(control, 0, 1);
        Atomics.notify(control, 0);
      });
    } else if (data !== null && 'data' in data && data.data instanceof SharedArrayBuffer) {
      const kept = answers.get(data.id);
      answers.delete(data.id);
      if (kept === undefined) return;
      new Uint8Array(data.data).set(kept.bytes);
      Atomics.store(kept.control, 0, 2);
      Atomics.notify(kept.control, 0);
    }
  };
}
