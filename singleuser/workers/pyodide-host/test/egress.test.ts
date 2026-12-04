// The requests that carry a secret's placeholder: the worker's end, which waits for the answer on
// a SharedArrayBuffer, and the frame's, which asks the window for the values, sends the request
// with its own fetch and puts the placeholders back in the answer.
import { describe, expect, it, vi } from 'vitest';
import {
  carriesPlaceholder, decodeAnswer, EGRESS, egressFrame, encodeAnswer, requestThroughFrame, useEgress,
  type EgressAnswer, type EgressAsk, type EgressPort, type EgressRequest, type EgressResolution, type EgressScope, type EgressTake,
} from '../src/egress.ts';

const PLACEHOLDER = `mqsec_${'a'.repeat(32)}`;
const encode = (text: string) => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

// A frame that answers each ask at once, as egressFrame does, so the worker never waits
function instantFrame(answer: (request: EgressRequest) => EgressAnswer): EgressPort & { asked: EgressRequest[] } {
  const asked: EgressRequest[] = [];
  const kept = new Map<number, { control: Int32Array; bytes: Uint8Array }>();
  return {
    asked,
    postMessage(message: EgressAsk | EgressTake) {
      if ('request' in message) {
        asked.push(message.request);
        const bytes = encodeAnswer(answer(message.request));
        const control = new Int32Array(message.control);
        kept.set(message.id, { control, bytes });
        Atomics.store(control, 1, bytes.length);
        Atomics.store(control, 0, 1);
      } else {
        const { control, bytes } = kept.get(message.id)!;
        new Uint8Array(message.data).set(bytes);
        Atomics.store(control, 0, 2);
      }
    },
  };
}

describe('a request through the frame', () => {
  it("finds a placeholder in the URL, a header, Basic credentials or the body, and nowhere else", () => {
    const base = { url: 'https://api.example/q', headers: [] as [string, string][] };
    expect(carriesPlaceholder(base)).toBe(false);
    expect(carriesPlaceholder({ ...base, url: `${base.url}?key=${PLACEHOLDER}` })).toBe(true);
    expect(carriesPlaceholder({ ...base, headers: [['x-api-key', PLACEHOLDER]] })).toBe(true);
    expect(carriesPlaceholder({ ...base, headers: [['authorization', `Basic ${btoa(`me:${PLACEHOLDER}`)}`]] })).toBe(true);
    expect(carriesPlaceholder({ ...base, body: encode(`{"key":"${PLACEHOLDER}"}`) })).toBe(true);
  });

  it('encodes an answer and its body, or its error, and decodes them', () => {
    const answer: EgressAnswer = { status: 201, statusText: 'Created', url: 'https://api.example/q', headers: [['a', 'b']], body: new Uint8Array([0, 1, 255]) };
    expect(decodeAnswer(encodeAnswer(answer))).toEqual(answer);
    expect(decodeAnswer(encodeAnswer({ error: 'refused' }))).toEqual({ error: 'refused' });
  });

  it("waits for the frame's answer, giving it a buffer of the answer's length", () => {
    const frame = instantFrame(() => ({ status: 200, statusText: 'OK', url: 'https://api.example/q', headers: [], body: encode('a,b') }));
    const answer = requestThroughFrame(frame, 1, { method: 'GET', url: `https://api.example/q?key=${PLACEHOLDER}`, headers: [] });
    expect(answer).toMatchObject({ status: 200 });
    expect(decode((answer as { body: Uint8Array }).body)).toBe('a,b');
    expect(frame.asked).toEqual([{ method: 'GET', url: `https://api.example/q?key=${PLACEHOLDER}`, headers: [] }]);
  });
});

describe("a worker's fetch once EGRESS comes", () => {
  function scope(frame: EgressPort) {
    const plain = vi.fn(async () => new Response('plain'));
    const listeners: ((event: MessageEvent) => void)[] = [];
    const given: EgressScope & { mqEgress?: unknown } = { fetch: plain as unknown as typeof fetch, addEventListener: (_type, listener) => listeners.push(listener) };
    useEgress(given);
    const egress = () => listeners.forEach((listener) => listener({ data: { type: EGRESS }, ports: [frame] } as unknown as MessageEvent));
    return { given, plain, egress };
  }

  it("keeps what the fetch it wraps carries, such as a relayed fetch's settled() and waiting()", async () => {
    const plain = Object.assign(vi.fn(async () => new Response('plain')), { settled: vi.fn<(url: string) => Promise<void>>(async () => {}), waiting: () => ['pyodide.asm.wasm for 1 s'] });
    const listeners: ((event: MessageEvent) => void)[] = [];
    const given: EgressScope = { fetch: plain as unknown as typeof fetch, addEventListener: (_type, listener) => listeners.push(listener) };
    useEgress(given);
    listeners.forEach((listener) => listener({ data: { type: EGRESS }, ports: [instantFrame(() => ({ error: 'unused' }))] } as unknown as MessageEvent));
    expect(given.fetch).not.toBe(plain);
    const wrapped = given.fetch as unknown as typeof plain;
    await wrapped.settled('https://app.test/pyodide/pyodide.asm.wasm');
    expect(plain.settled).toHaveBeenCalledWith('https://app.test/pyodide/pyodide.asm.wasm');
    expect(wrapped.waiting()).toEqual(['pyodide.asm.wasm for 1 s']);
    await expect((await given.fetch('https://data.example/a.csv')).text()).resolves.toBe('plain');
  });

  it('sends a request with a placeholder through the frame, and any other as before', async () => {
    const frame = instantFrame(({ body }) => ({ status: 200, statusText: 'OK', url: '', headers: [['content-type', 'application/json']], body: body ?? encode('{}') }));
    const { given, plain, egress } = scope(frame);
    // Before EGRESS, every request goes as before
    await given.fetch(`https://api.example/q?key=${PLACEHOLDER}`);
    expect(plain).toHaveBeenCalledTimes(1);
    egress();
    expect(typeof given.mqEgress).toBe('function');
    await expect((await given.fetch('https://api.example/open')).text()).resolves.toBe('plain');
    const response = await given.fetch('https://api.example/q', { method: 'post', headers: { authorization: `Bearer ${PLACEHOLDER}` }, body: '{"a":1}' });
    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe('{"a":1}');
    expect(plain).toHaveBeenCalledTimes(2);
    expect(frame.asked).toEqual([{ method: 'POST', url: 'https://api.example/q', headers: [['authorization', `Bearer ${PLACEHOLDER}`], ['content-type', 'text/plain;charset=UTF-8']], body: encode('{"a":1}') }]);
  });

  it("fails the fetch as the network does where the frame refuses it", async () => {
    const { given, egress } = scope(instantFrame(() => ({ error: 'the secret KEY may go only to api.example, not other.example' })));
    egress();
    await expect(given.fetch(`https://other.example/q?key=${PLACEHOLDER}`)).rejects.toThrow('the secret KEY may go only to api.example, not other.example');
  });
});

describe("the frame's end", () => {
  // Asks as the worker does, and polls for the frame's answer, which comes on the event loop here
  async function ask(port: MessagePort, request: EgressRequest): Promise<EgressAnswer> {
    const control = new SharedArrayBuffer(8);
    const state = new Int32Array(control);
    port.postMessage({ id: 1, request, control } satisfies EgressAsk);
    await vi.waitFor(() => expect(Atomics.load(state, 0)).toBe(1));
    const data = new SharedArrayBuffer(Atomics.load(state, 1));
    port.postMessage({ id: 1, data } satisfies EgressTake);
    await vi.waitFor(() => expect(Atomics.load(state, 0)).toBe(2));
    return decodeAnswer(new Uint8Array(data).slice());
  }

  function frame(resolve: (request: EgressRequest) => Promise<EgressResolution>, fetch: typeof globalThis.fetch) {
    const { port1, port2 } = new MessageChannel();
    egressFrame(port1, resolve, fetch);
    return { port: port2, close: () => (port1.close(), port2.close()) };
  }

  it('sends the request the window resolves, follows no redirect, and puts the placeholders back in the answer', async () => {
    const fetch = vi.fn(async (url: string | URL | Request) => {
      const echoed = `you sent s3cr3t and s3cr3t to ${String(url)}`;
      return new Response(echoed, { status: 200, headers: { 'x-echo': 's3cr3t' } });
    });
    const { port, close } = frame(async (request) => ({ request: { ...request, url: request.url.replace(PLACEHOLDER, 's3cr3t') }, redact: [['s3cr3t', PLACEHOLDER]] }), fetch as unknown as typeof globalThis.fetch);
    const answer = await ask(port, { method: 'GET', url: `https://api.example/q?key=${PLACEHOLDER}`, headers: [] });
    close();
    expect(fetch).toHaveBeenCalledWith('https://api.example/q?key=s3cr3t', expect.objectContaining({ method: 'GET', credentials: 'omit', redirect: 'error' }));
    expect(answer).toMatchObject({ status: 200, url: `https://api.example/q?key=${PLACEHOLDER}`, headers: [['content-type', 'text/plain;charset=UTF-8'], ['x-echo', PLACEHOLDER]] });
    expect(decode((answer as { body: Uint8Array }).body)).toBe(`you sent ${PLACEHOLDER} and ${PLACEHOLDER} to https://api.example/q?key=${PLACEHOLDER}`);
  });

  it("answers the window's refusal, and a network failure without the value, and sends nothing refused", async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch https://api.example/q?key=s3cr3t');
    });
    const refusing = frame(async () => ({ error: 'the secret KEY may go only to api.example' }), fetch as unknown as typeof globalThis.fetch);
    await expect(ask(refusing.port, { method: 'GET', url: `https://evil.example/?k=${PLACEHOLDER}`, headers: [] })).resolves.toEqual({ error: 'the secret KEY may go only to api.example' });
    refusing.close();
    expect(fetch).not.toHaveBeenCalled();
    const failing = frame(async (request) => ({ request: { ...request, url: request.url.replace(PLACEHOLDER, 's3cr3t') }, redact: [['s3cr3t', PLACEHOLDER]] }), fetch as unknown as typeof globalThis.fetch);
    const answer = await ask(failing.port, { method: 'GET', url: `https://api.example/q?key=${PLACEHOLDER}`, headers: [] });
    failing.close();
    expect(answer).toEqual({ error: expect.stringContaining(`Failed to fetch https://api.example/q?key=${PLACEHOLDER}`) });
    expect(JSON.stringify(answer)).not.toContain('s3cr3t');
  });
});
