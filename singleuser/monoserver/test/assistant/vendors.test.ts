// OpenAI's, xAI's and Gemini's engines, on fakes of their APIs: the request each posts, how
// each reads the answer, the conversation each sends back in a tool loop, a refused key, a used-up
// credit, the rate limit and an outage, with the vendor's own message after the monoserver's hint
// and never the key, cancellation, and that each fetches only its vendor's URL.
// And a whole conversation with tool calls through the monoserver, for each vendor.

import { AI_KEY_ERROR_DOMAIN, AI_KEY_METADATA, AI_KEY_REFUSED, AI_MODEL_METADATA, AI_VENDOR_METADATA, type AiVendor } from '@microquant/contracts/assistant';
import { Code, RpcError, type RpcStatus } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import {
  ChatCompletionsEngine, GEMINI_CALL, GeminiEngine, geminiUrl, MAX_VENDOR_SAID, OPENAI_COMPLETIONS_URL, vendorEngines, vendorSaid,
  XAI_COMPLETIONS_URL, type Engine, type EngineMessage, type EngineRequest,
} from '../../src/assistant/index.ts';
import { ASK, CREATE_THREAD, failure, monoserver, text } from './setup.ts';

const KEY = 'placeholder-vendor-key';
const TOOL = { name: 'list_dagboards', description: 'Lists the dagboards.', inputSchema: { type: 'object', properties: {} } };

const ask = (messages: EngineMessage[], signal = new AbortController().signal): EngineRequest => ({
  instructions: 'Be brief.', tools: [TOOL], messages, signal,
});
const user = (text: string): EngineMessage => ({ role: 'user', parts: [{ type: 'text', text }] });
const results = (...parts: [string, string, boolean?][]): EngineMessage => ({
  role: 'user', parts: parts.map(([callId, output, isError = false]) => ({ type: 'tool_result', callId, output, isError })),
});

type Turn = unknown | (() => Response);

/** A fake vendor API: each request gets the next turn, a JSON answer or a response. */
class FakeApi {
  readonly requests: { url: string; init: RequestInit; body: Record<string, unknown> }[] = [];
  private readonly turns: Turn[];

  constructor(turns: Turn[]) {
    this.turns = [...turns];
  }

  readonly fetch: typeof fetch = async (input, init = {}) => {
    this.requests.push({ url: String(input), init, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    init.signal?.throwIfAborted();
    if (this.turns.length === 0) {
      throw new Error('the fake API has no turn left');
    }
    const turn = this.turns.shift();
    return typeof turn === 'function' ? (turn as () => Response)() : Response.json(turn);
  };
}

const statusOf = (call: Promise<unknown>): Promise<RpcStatus> =>
  call.then(
    () => expect.unreachable('the call should have failed'),
    (err: unknown) => {
      expect(err).toBeInstanceOf(RpcError);
      return (err as RpcError).status;
    },
  );

const noWait = async (_: number, signal: AbortSignal) => signal.throwIfAborted();

// Chat Completions' answers
const chat = (message: Record<string, unknown>, finishReason = 'stop') => ({ id: 'chatcmpl-1', choices: [{ index: 0, message: { role: 'assistant', ...message }, finish_reason: finishReason }] });
const says = (content: string) => chat({ content });
const calls = (...called: [string, string, unknown][]) =>
  chat({ content: null, tool_calls: called.map(([id, name, args]) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } })) }, 'tool_calls');

// Gemini's answers
const gemini = (parts: unknown[], finishReason = 'STOP') => ({ candidates: [{ content: { role: 'model', parts }, finishReason }] });

const vendorError = (status: number, body: unknown = { error: { message: `the vendor's own words, with ${KEY}` } }) => () => Response.json(body, { status });
const refused = [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: AI_KEY_REFUSED, domain: AI_KEY_ERROR_DOMAIN, metadata: {} }];
const SAID = ' The vendor said: "the vendor\'s own words, with [key]"';

describe("the vendor's message in an error", () => {
  it("reads each vendor's error body: error.message, an error that's a string, a top-level message, or the first of a list", () => {
    expect(vendorSaid({ type: 'error', error: { type: 'invalid_request_error', message: 'Anthropic says.' } }, KEY)).toBe('Anthropic says.');
    expect(vendorSaid({ code: 'Client specified an invalid argument', error: 'xAI says.' }, KEY)).toBe('xAI says.');
    expect(vendorSaid({ message: 'Plainly said.' }, KEY)).toBe('Plainly said.');
    expect(vendorSaid([{ error: { code: 400, message: 'Gemini says.' } }], KEY)).toBe('Gemini says.');
    for (const body of [undefined, null, 'text', 42, {}, { error: {} }, { error: { message: 7 } }, [], { error: { message: ' \n ' } }]) {
      expect(vendorSaid(body, KEY)).toBeUndefined();
    }
  });

  it('takes out the key, any long part of it and anything shaped like a key', () => {
    const key = 'sk-ant-api03-Abcdefghijklmnop_qrstuvwxyz0123456789';
    const said = vendorSaid({ error: { message: `bad ${key}, Abcdefghijklmnop, xai-0123456789abcdef, AIzaSyA-0123456789, sk-proj-****wxyz and sk-ant-…` } }, key);
    expect(said).toBe('bad [key], [key], [key], [key], [key] and [key]…');
  });

  it('keeps the message on one line, and cuts a long one', () => {
    expect(vendorSaid({ error: { message: 'one\n\ttwo\u0000 three' } }, KEY)).toBe('one two three');
    const long = vendorSaid({ error: { message: 'word '.repeat(200) } }, KEY);
    expect(long).toHaveLength(MAX_VENDOR_SAID);
    expect(long?.endsWith('…')).toBe(true);
  });
});

describe.each([
  ['OpenAI', OPENAI_COMPLETIONS_URL, true, true],
  ['xAI', XAI_COMPLETIONS_URL, false, false],
])("ChatCompletionsEngine, for %s", (_, url, reasoningEffort, promptCacheKey) => {
  const engine = (api: FakeApi, model = 'gpt-test'): Engine =>
    new ChatCompletionsEngine({
      url, key: KEY, model, fetch: api.fetch, sleep: noWait, ...(reasoningEffort && { reasoningEffort }), ...(promptCacheKey && { promptCacheKey }),
    });

  it("gives each answer's tokens, the ones read from the cache apart from the rest of the prompt", async () => {
    const api = new FakeApi([{ ...says('Hello.'), usage: { prompt_tokens: 1000, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 800 } } }]);
    await expect(engine(api).reply(ask([user('Hi')]))).resolves.toMatchObject({ usage: { input: 200, cacheRead: 800, cacheWrite: 0, output: 50 } });
  });

  it("posts the model, the instructions, the tools and the conversation to the vendor's Chat Completions only, with the key as a bearer token", async () => {
    const api = new FakeApi([says('Hello.')]);
    await expect(engine(api).reply(ask([user('Hi')]))).resolves.toEqual({ role: 'assistant', parts: [{ type: 'text', text: 'Hello.' }] });
    const [{ url: fetched, init, body }] = api.requests;
    expect(fetched).toBe(url);
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit' });
    expect(init.headers).toEqual({ 'content-type': 'application/json', authorization: `Bearer ${KEY}` });
    expect(body).toEqual({
      model: 'gpt-test', max_completion_tokens: 32000,
      messages: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Hi' }],
      tools: [{ type: 'function', function: { name: 'list_dagboards', description: 'Lists the dagboards.', parameters: { type: 'object', properties: {} } } }],
      ...(promptCacheKey && { prompt_cache_key: expect.stringMatching(/^[0-9a-f]{32}$/) }),
    });
    expect(text(body)).not.toContain(KEY);
  });

  if (promptCacheKey) {
    const keyOf = async (request: EngineRequest): Promise<unknown> => {
      const api = new FakeApi([says('Hello.')]);
      await engine(api).reply(request);
      return api.requests[0].body.prompt_cache_key;
    };

    it('sends one prompt_cache_key for every request with the same system prompt and tools, whatever their conversation', async () => {
      const api = new FakeApi([calls(['call_1', 'list_dagboards', {}]), says('None.')]);
      const llm = engine(api);
      const reply = await llm.reply(ask([user('Any dagboards?')]));
      await llm.reply({ ...ask([user('Any dagboards?'), reply, results(['call_1', '{"dagboards":[]}'])]), toolChoice: 'list_dagboards', effort: 'high' });
      const [first, second] = api.requests.map(({ body }) => body.prompt_cache_key);
      expect(first).toEqual(expect.any(String));
      expect(second).toBe(first);
      await expect(keyOf(ask([user('Something else entirely')]))).resolves.toBe(first);
      await expect(keyOf(ask([]))).resolves.toBe(first);
    });

    it('sends another prompt_cache_key when the system prompt or the tools differ', async () => {
      const base = await keyOf(ask([user('Hi')]));
      const others = await Promise.all([
        keyOf({ ...ask([user('Hi')]), instructions: 'Be thorough.' }),
        keyOf({ ...ask([user('Hi')]), instructions: '' }),
        keyOf({ ...ask([user('Hi')]), tools: [] }),
        keyOf({ ...ask([user('Hi')]), tools: [TOOL, { ...TOOL, name: 'get_dagboard' }] }),
        keyOf({ ...ask([user('Hi')]), tools: [{ ...TOOL, description: 'Lists every dagboard.' }] }),
        keyOf({ ...ask([user('Hi')]), tools: [{ ...TOOL, inputSchema: { type: 'object', properties: { limit: { type: 'integer' } } } }] }),
      ]);
      expect(new Set([base, ...others]).size).toBe(others.length + 1);
    });

    it('makes the prompt_cache_key a short hash of the prefix, holding nothing of the key, the instructions, the tools or the conversation', async () => {
      const secret = 'My workspace Acme, user Jane Doe';
      const cacheKey = await keyOf({ ...ask([user(secret)]), instructions: `You help ${secret}.`, tools: [{ ...TOOL, description: secret }] });
      expect(cacheKey).toMatch(/^[0-9a-f]+$/);
      // Chat Completions takes a key of up to 64 characters
      expect((cacheKey as string).length).toBeLessThanOrEqual(64);
      for (const word of [KEY, ...secret.split(/[ ,]+/), 'list_dagboards']) {
        expect(cacheKey).not.toContain(word.toLowerCase());
      }
    });
  } else {
    it("sends no prompt_cache_key, which the vendor's API isn't documented to take", async () => {
      const api = new FakeApi([says('Hello.')]);
      await engine(api).reply({ ...ask([user('Hi')]), toolChoice: 'list_dagboards', effort: 'high' });
      expect(api.requests[0].body).not.toHaveProperty('prompt_cache_key');
    });
  }

  it.each(['low', 'medium', 'high'] as const)(
    reasoningEffort ? "sends a request's %s effort as the same reasoning_effort" : "sends no reasoning_effort for a request's %s effort, which the vendor's models don't all take",
    async (effort) => {
      const api = new FakeApi([says('Hello.')]);
      await engine(api).reply({ ...ask([user('Hi')]), effort });
      if (reasoningEffort) {
        expect(api.requests[0].body).toMatchObject({ reasoning_effort: effort });
      } else {
        expect(api.requests[0].body).not.toHaveProperty('reasoning_effort');
      }
    },
  );

  it('sends no reasoning_effort for a request without an effort, so the model thinks as much as its own default', async () => {
    const api = new FakeApi([says('Hello.')]);
    await engine(api).reply(ask([user('Hi')]));
    expect(api.requests[0].body).not.toHaveProperty('reasoning_effort');
  });

  it('makes the model call the tool a request names', async () => {
    const api = new FakeApi([calls(['call_1', 'list_dagboards', {}])]);
    await engine(api).reply({ ...ask([user('Hi')]), toolChoice: 'list_dagboards' });
    expect(api.requests[0].body).toMatchObject({ tool_choice: { type: 'function', function: { name: 'list_dagboards' } } });
  });

  it('reads the tool calls, and sends them back with their results as tool messages', async () => {
    const api = new FakeApi([calls(['call_1', 'list_dagboards', {}], ['call_2', 'get_dagboard', { resource_id: 'x' }]), says('None.')]);
    const llm = engine(api);
    const reply = await llm.reply(ask([user('Any dagboards?')]));
    expect(reply.parts).toEqual([
      { type: 'tool_call', id: 'call_1', name: 'list_dagboards', arguments: {} },
      { type: 'tool_call', id: 'call_2', name: 'get_dagboard', arguments: { resource_id: 'x' } },
    ]);
    await llm.reply(ask([user('Any dagboards?'), reply, results(['call_1', '{"dagboards":[]}'], ['call_2', 'not found', true])]));
    expect(api.requests[1].body.messages).toEqual([
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'Any dagboards?' },
      {
        role: 'assistant', content: null, tool_calls: [
          { id: 'call_1', type: 'function', function: { name: 'list_dagboards', arguments: '{}' } },
          { id: 'call_2', type: 'function', function: { name: 'get_dagboard', arguments: '{"resource_id":"x"}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'call_1', content: '{"dagboards":[]}' },
      { role: 'tool', tool_call_id: 'call_2', content: 'Error: not found' },
    ]);
  });

  it('gives arguments that are not JSON to the tool as they came, so it says what is wrong', async () => {
    const api = new FakeApi([chat({ tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'list_dagboards', arguments: '{"a":' } }] }, 'tool_calls')]);
    await expect(engine(api).reply(ask([user('Hi')]))).resolves.toMatchObject({ parts: [{ type: 'tool_call', arguments: '{"a":' }] });
  });

  it('tries three times on a failed connection or a server error, and five on the rate limit', async () => {
    const offline = () => {
      throw new TypeError('Failed to fetch');
    };
    const api = new FakeApi([offline, vendorError(503), says('At last.')]);
    await expect(engine(api).reply(ask([user('Hi')]))).resolves.toMatchObject({ parts: [{ type: 'text', text: 'At last.' }] });

    const limited = new FakeApi([vendorError(429), vendorError(429), vendorError(429), vendorError(429), vendorError(429)]);
    await expect(statusOf(engine(limited).reply(ask([user('Hi')])))).resolves.toMatchObject({
      code: Code.RESOURCE_EXHAUSTED, message: `The AI vendor's rate limit was reached. Try again in a moment.${SAID}`,
    });
    expect(limited.requests).toHaveLength(5);

    const down = new FakeApi([vendorError(500), vendorError(502), vendorError(503)]);
    await expect(statusOf(engine(down).reply(ask([user('Hi')])))).resolves.toMatchObject({ code: Code.UNAVAILABLE });
  });

  it("answers its own errors, a refused key, a used-up credit and a too long conversation among them, with the vendor's message and never the key", async () => {
    const tooLong = [expect.objectContaining({ reason: 'THREAD_TOO_LONG' })];
    const cases: [() => Response, Partial<RpcStatus>][] = [
      [vendorError(401), { code: Code.UNAUTHENTICATED, message: `The AI vendor refused the key. Check it, or set another.${SAID}`, details: refused }],
      // xAI's refused key, which quotes the key
      [vendorError(400, { code: 'Client specified an invalid argument', error: `Incorrect API key provided: ${KEY}` }), {
        code: Code.UNAUTHENTICATED, message: 'The AI vendor refused the key. Check it, or set another. The vendor said: "Incorrect API key provided: [key]"', details: refused,
      }],
      // OpenAI's, which quotes it masked
      [vendorError(401, { error: { message: 'Incorrect API key provided: sk-proj-********************wxyz. You can find your API key at https://platform.openai.com/account/api-keys.', code: 'invalid_api_key' } }), {
        code: Code.UNAUTHENTICATED,
        message: 'The AI vendor refused the key. Check it, or set another. The vendor said: "Incorrect API key provided: [key]. You can find your API key at https://platform.openai.com/account/api-keys."',
      }],
      // OpenAI's used-up quota, which isn't retried
      [vendorError(429, { error: { code: 'insufficient_quota', message: 'You exceeded your current quota, please check your plan and billing details.' } }), {
        code: Code.FAILED_PRECONDITION,
        message: 'The AI vendor refused the request: your account with the vendor is out of credit or quota. Check its billing. The vendor said: "You exceeded your current quota, please check your plan and billing details."',
      }],
      // xAI's
      [vendorError(403, { error: 'Your team does not have any credits or licenses yet' }), {
        code: Code.FAILED_PRECONDITION, message: expect.stringContaining('out of credit or quota. Check its billing. The vendor said: "Your team does not have any credits or licenses yet"'),
      }],
      [vendorError(400, { error: { code: 'context_length_exceeded', message: KEY } }), { code: Code.RESOURCE_EXHAUSTED, details: tooLong }],
      [vendorError(404), { code: Code.FAILED_PRECONDITION, message: `The AI vendor doesn't know the model gpt-test. Choose another in the assistant's settings.${SAID}` }],
      // xAI's unknown model, which it says with 400
      [vendorError(400, { code: 'Some requested entity was not found', error: 'The model gpt-test does not exist or your team does not have access to it.' }), {
        code: Code.FAILED_PRECONDITION, message: expect.stringContaining("The AI vendor doesn't know the model gpt-test."),
      }],
      [vendorError(400), { code: Code.FAILED_PRECONDITION, message: `The AI vendor refused the request (HTTP 400). Check the model, and your account's credit with the vendor.${SAID}` }],
      [() => new Response('<html>', { status: 403 }), { code: Code.PERMISSION_DENIED, message: 'The AI vendor refused the key for this request: it may not be allowed to use gpt-test.', details: refused }],
    ];
    for (const [answer, expected] of cases) {
      const api = new FakeApi([answer]);
      const status = await statusOf(engine(api).reply(ask([user('Hi')])));
      expect(status).toMatchObject(expected);
      expect(text(status)).not.toContain(KEY);
      expect(api.requests).toHaveLength(1);
    }
  });

  it('a refusal or a filtered answer is FAILED_PRECONDITION, a tool call cut off RESOURCE_EXHAUSTED, and an unreadable answer INTERNAL', async () => {
    const api = new FakeApi([
      chat({ content: null, refusal: "I can't help with that." }),
      chat({ content: '' }, 'content_filter'),
      { ...calls(['call_1', 'save_dagboard', {}]), choices: [{ ...calls(['call_1', 'save_dagboard', {}]).choices[0], finish_reason: 'length' }] },
      { choices: [] },
      () => new Response('<html>', { status: 200 }),
    ]);
    const llm = engine(api);
    await expect(statusOf(llm.reply(ask([user('Hi')])))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION, message: expect.stringContaining('declined') });
    await expect(statusOf(llm.reply(ask([user('Hi')])))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION, message: expect.stringContaining('declined') });
    await expect(statusOf(llm.reply(ask([user('Hi')])))).resolves.toMatchObject({ code: Code.RESOURCE_EXHAUSTED });
    await expect(statusOf(llm.reply(ask([user('Hi')])))).resolves.toMatchObject({ code: Code.INTERNAL });
    await expect(statusOf(llm.reply(ask([user('Hi')])))).resolves.toMatchObject({ code: Code.INTERNAL });
  });

  it("stops with the signal's reason when the call is cancelled", async () => {
    const controller = new AbortController();
    controller.abort(new Error('stopped'));
    await expect(engine(new FakeApi([says('unreachable')])).reply(ask([user('Hi')], controller.signal))).rejects.toThrow('stopped');

    const during = new AbortController();
    const hanging = new ChatCompletionsEngine({
      url, key: KEY, model: 'gpt-test',
      fetch: (_, init) => new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
    });
    const call = hanging.reply(ask([user('Hi')], during.signal));
    during.abort(new Error('stopped during'));
    await expect(call).rejects.toThrow('stopped during');
  });
});

describe('GeminiEngine', () => {
  const engine = (api: FakeApi, model = 'gemini-test'): Engine => new GeminiEngine({ key: KEY, model, fetch: api.fetch, sleep: noWait });

  it("gives each answer's tokens, the cached content's apart from the rest of the prompt, and the thoughts as output", async () => {
    const usageMetadata = { promptTokenCount: 1000, cachedContentTokenCount: 600, candidatesTokenCount: 40, thoughtsTokenCount: 60 };
    const api = new FakeApi([{ ...gemini([{ text: 'Hello.' }]), usageMetadata }]);
    await expect(engine(api).reply(ask([user('Hi')]))).resolves.toMatchObject({ usage: { input: 400, cacheRead: 600, cacheWrite: 0, output: 100 } });
  });

  it("posts the instructions, the tools and the conversation to the model's generateContent only, with the key in its header", async () => {
    const api = new FakeApi([gemini([{ text: 'Hello.' }])]);
    await expect(engine(api).reply(ask([user('Hi')]))).resolves.toEqual({
      role: 'assistant', parts: [{ type: 'text', text: 'Hello.' }], vendorContent: { role: 'model', parts: [{ text: 'Hello.' }] },
    });
    const [{ url, init, body }] = api.requests;
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent');
    expect(url).toBe(geminiUrl('gemini-test'));
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit' });
    expect(init.headers).toEqual({ 'content-type': 'application/json', 'x-goog-api-key': KEY });
    expect(body).toEqual({
      contents: [{ role: 'user', parts: [{ text: 'Hi' }] }],
      generationConfig: { maxOutputTokens: 32000 },
      systemInstruction: { parts: [{ text: 'Be brief.' }] },
      tools: [{ functionDeclarations: [{ name: 'list_dagboards', description: 'Lists the dagboards.', parametersJsonSchema: { type: 'object', properties: {} } }] }],
    });
    expect(text(body)).not.toContain(KEY);
    // A model's name can't reach another path
    expect(geminiUrl('../../x?y')).toBe('https://generativelanguage.googleapis.com/v1beta/models/..%2F..%2Fx%3Fy:generateContent');
  });

  it.each(['low', 'medium', 'high'] as const)("sends a request's %s effort as the same thinking level, beside the output's limit", async (effort) => {
    const api = new FakeApi([gemini([{ text: 'Hello.' }])]);
    await engine(api).reply({ ...ask([user('Hi')]), effort });
    expect(api.requests[0].body.generationConfig).toEqual({ maxOutputTokens: 32000, thinkingConfig: { thinkingLevel: effort } });
  });

  it('sends no thinking level for a request without an effort, so the model thinks as much as its own default', async () => {
    const api = new FakeApi([gemini([{ text: 'Hello.' }])]);
    await engine(api).reply(ask([user('Hi')]));
    expect(api.requests[0].body.generationConfig).toEqual({ maxOutputTokens: 32000 });
  });

  it('makes the model call the tool a request names', async () => {
    const api = new FakeApi([gemini([{ functionCall: { name: 'list_dagboards', args: {} } }])]);
    await engine(api).reply({ ...ask([user('Hi')]), toolChoice: 'list_dagboards' });
    expect(api.requests[0].body).toMatchObject({ toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['list_dagboards'] } } });
  });

  it('reads the function calls without the thoughts, sends its content back as it came, signatures included, and the responses by name', async () => {
    const first = [
      { text: 'Look first.', thought: true },
      { functionCall: { name: 'list_dagboards', args: {} }, thoughtSignature: 'sig-1' },
      { functionCall: { id: 'own-id', name: 'get_dagboard', args: { resource_id: 'x' } } },
    ];
    const api = new FakeApi([gemini(first), gemini([{ text: 'None.' }])]);
    const llm = engine(api);
    const reply = await llm.reply(ask([user('Any dagboards?')]));
    expect(reply.parts).toEqual([
      { type: 'tool_call', id: `${GEMINI_CALL}0`, name: 'list_dagboards', arguments: {} },
      { type: 'tool_call', id: 'own-id', name: 'get_dagboard', arguments: { resource_id: 'x' } },
    ]);
    await llm.reply(ask([user('Any dagboards?'), reply, results([`${GEMINI_CALL}0`, '{"dagboards":[]}'], ['own-id', 'not found', true])]));
    expect(api.requests[1].body.contents).toEqual([
      { role: 'user', parts: [{ text: 'Any dagboards?' }] },
      { role: 'model', parts: first },
      {
        role: 'user', parts: [
          { functionResponse: { name: 'list_dagboards', response: { output: '{"dagboards":[]}' } } },
          { functionResponse: { id: 'own-id', name: 'get_dagboard', response: { error: 'not found' } } },
        ],
      },
    ]);
  });

  it('starts with the user, and sends a message from another engine as its parts', async () => {
    const api = new FakeApi([gemini([{ text: 'Yes.' }])]);
    await engine(api).reply(ask([{ role: 'assistant', parts: [{ type: 'text', text: 'Earlier answer' }], vendorContent: [{ type: 'text' }] }, user('One')]));
    expect(api.requests[0].body.contents).toEqual([
      { role: 'user', parts: [{ text: 'Continue our conversation.' }] },
      { role: 'model', parts: [{ text: 'Earlier answer' }] },
      { role: 'user', parts: [{ text: 'One' }] },
    ]);
  });

  it("answers its own errors, Gemini's refused key and a too long conversation among them, with the vendor's message and never the key", async () => {
    const invalid = { error: { code: 400, message: `API key not valid. Please pass a valid API key. ${KEY}`, status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } };
    const cases: [() => Response, Partial<RpcStatus>][] = [
      [vendorError(400, invalid), {
        code: Code.UNAUTHENTICATED, message: 'The AI vendor refused the key. Check it, or set another. The vendor said: "API key not valid. Please pass a valid API key. [key]"', details: refused,
      }],
      [vendorError(400, { error: { message: 'The input token count (2000000) exceeds the maximum number of tokens allowed (1048576).' } }), {
        code: Code.RESOURCE_EXHAUSTED, details: [expect.objectContaining({ reason: 'THREAD_TOO_LONG' })],
      }],
      [vendorError(403), { code: Code.PERMISSION_DENIED, details: refused }],
      [vendorError(404), { code: Code.FAILED_PRECONDITION, message: `The AI vendor doesn't know the model gemini-test. Choose another in the assistant's settings.${SAID}` }],
      // Gemini's errors as a list
      [vendorError(400, [{ error: { code: 400, message: 'User location is not supported for the API use.', status: 'FAILED_PRECONDITION' } }]), {
        code: Code.FAILED_PRECONDITION, message: expect.stringContaining('The vendor said: "User location is not supported for the API use."'),
      }],
    ];
    for (const [answer, expected] of cases) {
      const api = new FakeApi([answer]);
      const status = await statusOf(engine(api).reply(ask([user('Hi')])));
      expect(status).toMatchObject(expected);
      expect(text(status)).not.toContain(KEY);
      expect(api.requests).toHaveLength(1);
    }
    const limited = new FakeApi([vendorError(429), vendorError(429), vendorError(429), vendorError(429), vendorError(429)]);
    await expect(statusOf(engine(limited).reply(ask([user('Hi')])))).resolves.toMatchObject({ code: Code.RESOURCE_EXHAUSTED });
    expect(limited.requests).toHaveLength(5);
    const down = new FakeApi([vendorError(503), vendorError(503), gemini([{ text: 'Back.' }])]);
    await expect(engine(down).reply(ask([user('Hi')]))).resolves.toMatchObject({ parts: [{ type: 'text', text: 'Back.' }] });
  });

  it('a blocked prompt or answer is FAILED_PRECONDITION, a call cut off RESOURCE_EXHAUSTED, and an unreadable answer INTERNAL', async () => {
    const api = new FakeApi([
      { promptFeedback: { blockReason: 'SAFETY' } },
      gemini([], 'SAFETY'),
      gemini([{ functionCall: { name: 'save_dagboard', args: {} } }], 'MAX_TOKENS'),
      () => new Response('<html>', { status: 200 }),
    ]);
    const llm = engine(api);
    await expect(statusOf(llm.reply(ask([user('Hi')])))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION, message: expect.stringContaining('declined') });
    await expect(statusOf(llm.reply(ask([user('Hi')])))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION, message: expect.stringContaining('declined') });
    await expect(statusOf(llm.reply(ask([user('Hi')])))).resolves.toMatchObject({ code: Code.RESOURCE_EXHAUSTED });
    await expect(statusOf(llm.reply(ask([user('Hi')])))).resolves.toMatchObject({ code: Code.INTERNAL });
  });

  it("stops with the signal's reason when the call is cancelled", async () => {
    const controller = new AbortController();
    controller.abort(new Error('stopped'));
    await expect(engine(new FakeApi([gemini([{ text: 'x' }])])).reply(ask([user('Hi')], controller.signal))).rejects.toThrow('stopped');
  });
});

describe("the assistant, with each vendor's key", () => {
  const conversations: [AiVendor, string, Turn[]][] = [
    ['openai', OPENAI_COMPLETIONS_URL, [calls(['call_1', 'list_dagboards', {}]), says('You have no dagboards yet.')]],
    ['xai', XAI_COMPLETIONS_URL, [calls(['call_1', 'list_dagboards', {}]), says('You have no dagboards yet.')]],
    ['gemini', geminiUrl('gemini-test'), [gemini([{ functionCall: { name: 'list_dagboards', args: {} } }]), gemini([{ text: 'You have no dagboards yet.' }])]],
  ];

  it.each(conversations)('answers with %s, running the tools the model calls, and fetches only its URL', async (vendor, url, turns) => {
    const api = new FakeApi(turns);
    const { client } = monoserver(vendorEngines(api.fetch));
    const metadata = { [AI_KEY_METADATA]: KEY, [AI_VENDOR_METADATA]: vendor, [AI_MODEL_METADATA]: vendor === 'gemini' ? 'gemini-test' : 'model-test', 'mq-org': '_root' };
    const { thread } = (await client.unary(CREATE_THREAD, { initialMessage: '' })) as { thread: { id: string } };
    const answer = await client.unary(ASK, { threadId: thread.id, question: 'Which dagboards do I have?' }, { metadata });
    expect(text(answer)).toContain('You have no dagboards yet.');
    expect(api.requests.map(({ url: fetched }) => fetched)).toEqual([url, url]);
    // The tool's result went back to the model
    expect(text(api.requests[1].body)).toContain('dagboards');
    expect(text(answer)).not.toContain(KEY);

    // A refused key
    const refusing = new FakeApi([vendorError(401)]);
    const second = monoserver(vendorEngines(refusing.fetch));
    const { thread: other } = (await second.client.unary(CREATE_THREAD, { initialMessage: '' })) as { thread: { id: string } };
    await expect(failure(second.client.unary(ASK, { threadId: other.id, question: 'Hi' }, { metadata }))).resolves.toMatchObject({
      code: Code.UNAUTHENTICATED, details: refused,
    });
  });

  it.each([['openai', true], ['xai', false]] as const)(
    'sends the same prompt_cache_key in every request of a chat with %s only where the vendor takes it',
    async (vendor, sent) => {
      const api = new FakeApi([calls(['call_1', 'list_dagboards', {}]), says('None yet.')]);
      const { client } = monoserver(vendorEngines(api.fetch));
      const metadata = { [AI_KEY_METADATA]: KEY, [AI_VENDOR_METADATA]: vendor, [AI_MODEL_METADATA]: 'model-test', 'mq-org': '_root' };
      const { thread } = (await client.unary(CREATE_THREAD, { initialMessage: '' })) as { thread: { id: string } };
      await expect(client.unary(ASK, { threadId: thread.id, question: 'Which dagboards do I have?' }, { metadata })).resolves.toBeDefined();
      const [first, second] = api.requests.map(({ body }) => body);
      if (sent) {
        expect(first.prompt_cache_key).toEqual(expect.stringMatching(/^[0-9a-f]{32}$/));
        expect(second.prompt_cache_key).toBe(first.prompt_cache_key);
      } else {
        expect(first).not.toHaveProperty('prompt_cache_key');
        expect(second).not.toHaveProperty('prompt_cache_key');
      }
    },
  );

  // Anthropic's Messages answers
  const anthropic = (content: unknown[], stopReason: string) => ({ id: 'msg_1', type: 'message', role: 'assistant', content, stop_reason: stopReason });
  const efforts: [AiVendor, Turn[], Record<string, unknown> | undefined][] = [
    ['anthropic', [anthropic([{ type: 'tool_use', id: 'toolu_1', name: 'list_dagboards', input: {} }], 'tool_use'), anthropic([{ type: 'text', text: 'None yet.' }], 'end_turn')],
      { output_config: { effort: 'medium' } }],
    ['openai', [calls(['call_1', 'list_dagboards', {}]), says('None yet.')], { reasoning_effort: 'medium' }],
    ['gemini', [gemini([{ functionCall: { name: 'list_dagboards', args: {} } }]), gemini([{ text: 'None yet.' }])], { generationConfig: { thinkingConfig: { thinkingLevel: 'medium' } } }],
    // xAI's models don't all take an effort, so none is sent
    ['xai', [calls(['call_1', 'list_dagboards', {}]), says('None yet.')], undefined],
  ];

  it.each(efforts)("has the model answer the chat with %s at medium effort, in every request, by the vendor's own setting", async (vendor, turns, setting) => {
    const api = new FakeApi(turns);
    const { client } = monoserver(vendorEngines(api.fetch));
    const metadata = { [AI_KEY_METADATA]: KEY, [AI_VENDOR_METADATA]: vendor, [AI_MODEL_METADATA]: 'model-test', 'mq-org': '_root' };
    const { thread } = (await client.unary(CREATE_THREAD, { initialMessage: '' })) as { thread: { id: string } };
    await expect(client.unary(ASK, { threadId: thread.id, question: 'Which dagboards do I have?' }, { metadata })).resolves.toBeDefined();
    expect(api.requests).toHaveLength(2);
    for (const { body } of api.requests) {
      if (setting === undefined) {
        expect(body).not.toHaveProperty('reasoning_effort');
      } else {
        expect(body).toMatchObject(setting);
      }
    }
  });
});
