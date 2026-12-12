// Anthropic's engine on a fake of the Messages API: the request it posts, how it reads the
// answer, the conversation it sends back, and its errors, retries and cancellation.

import { AI_KEY_ERROR_DOMAIN, AI_KEY_REFUSED } from '@microquant/contracts/assistant';
import { Code, RpcError, type RpcStatus } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { AnswerTooLong, ANTHROPIC_MESSAGES_URL, AnthropicEngine, type EngineMessage, type EngineRequest } from '../../src/assistant/index.ts';
import { FakeAnthropic, KEY, textBlock, thinking, toolUse } from './setup.ts';

const TOOL = { name: 'list_dagboards', description: 'Lists the dagboards.', inputSchema: { type: 'object', properties: {} } };

const ask = (messages: EngineMessage[], signal = new AbortController().signal): EngineRequest => ({
  instructions: 'Be brief.', tools: [TOOL], messages, signal,
});
const user = (text: string): EngineMessage => ({ role: 'user', parts: [{ type: 'text', text }] });

function engine(api: FakeAnthropic, model = 'claude-test') {
  const waits: number[] = [];
  const sleep = async (ms: number, signal: AbortSignal) => {
    waits.push(ms);
    signal.throwIfAborted();
  };
  return { engine: new AnthropicEngine({ key: KEY, model, fetch: api.fetch, sleep }), waits };
}

const statusOf = (call: Promise<unknown>): Promise<RpcStatus> =>
  call.then(
    () => expect.unreachable('the call should have failed'),
    (err: unknown) => {
      expect(err).toBeInstanceOf(RpcError);
      return (err as RpcError).status;
    },
  );

const error = (status: number, message = `the vendor's own words, with ${KEY}`, type = 'some_error') => () =>
  Response.json({ type: 'error', error: { type, message }, request_id: 'req_1' }, { status });
const SAID = ' The vendor said: "the vendor\'s own words, with [key]"';

describe('AnthropicEngine', () => {
  it('posts the model, the instructions, the tools and the conversation to the Messages API, with the key in its header', async () => {
    const api = new FakeAnthropic([[textBlock('Hello.')]]);
    await expect(engine(api).engine.reply(ask([user('Hi')]))).resolves.toEqual({
      role: 'assistant', parts: [{ type: 'text', text: 'Hello.' }], vendorContent: [textBlock('Hello.')],
    });
    const [{ url, init, body }] = api.requests;
    expect(url).toBe(ANTHROPIC_MESSAGES_URL);
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit' });
    expect(init.headers).toEqual({
      'content-type': 'application/json', 'x-api-key': KEY, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true',
    });
    expect(body).toEqual({
      // The conversation's cache moves on at each turn, and the instructions keep their own
      model: 'claude-test', max_tokens: 16000, cache_control: { type: 'ephemeral' }, system: [{ type: 'text', text: 'Be brief.', cache_control: { type: 'ephemeral' } }],
      tools: [{ name: 'list_dagboards', description: 'Lists the dagboards.', input_schema: { type: 'object', properties: {} } }],
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
    });
  });

  it('leaves the choice of tool to the model when a request names one, since newer models refuse a forced tool', async () => {
    for (const model of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-test']) {
      const api = new FakeAnthropic([[toolUse('toolu_1', 'list_dagboards', {})], [toolUse('toolu_1', 'list_dagboards', {})]]);
      const { engine: claude } = engine(api, model);
      await claude.reply({ ...ask([user('Hi')]), toolChoice: 'list_dagboards' });
      await claude.reply(ask([user('Hi')]));
      const [named, unnamed] = api.requests;
      expect(named.body).not.toHaveProperty('tool_choice');
      expect(named.body).toMatchObject({ model, tools: [expect.objectContaining({ name: 'list_dagboards' })] });
      // The same request as without a tool named
      expect(named.body).toEqual(unnamed.body);
      expect(named.init.headers).toEqual(unnamed.init.headers);
    }
  });

  it('asks for server-side fallbacks only with the models that take them', async () => {
    for (const model of ['claude-opus-5-5', 'claude-fable-5-1', 'claude-sonnet-5-5', 'claude-opus-5']) {
      const api = new FakeAnthropic([[textBlock('Hi.')]]);
      await engine(api, model).engine.reply(ask([user('Hi')]));
      expect(api.requests[0].body).toMatchObject({ model, fallbacks: 'default' });
      expect(api.requests[0].init.headers).toMatchObject({ 'anthropic-beta': 'server-side-fallback-2026-07-01' });
    }
    const api = new FakeAnthropic([[textBlock('Hi.')]]);
    await engine(api, 'claude-haiku-5-5').engine.reply(ask([user('Hi')]));
    expect(api.requests[0].body).not.toHaveProperty('fallbacks');
    expect(api.requests[0].init.headers).not.toHaveProperty('anthropic-beta');
  });

  it('asks the API to clear old tool results when a request lets it, beside any other beta, and leaves the conversation as it is', async () => {
    const clearToolResults = { trigger: 40_000, keep: 4, clearAtLeast: 10_000, exclude: ['analyze_code', 'read_code'] };
    const api = new FakeAnthropic([[textBlock('Hi.')], [textBlock('Hi.')]]);
    const conversation = [user('Hi')];
    await engine(api, 'claude-opus-5-5').engine.reply({ ...ask(conversation), clearToolResults });
    expect(api.requests[0].body).toMatchObject({
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      context_management: {
        edits: [{
          type: 'clear_tool_uses_20250919', trigger: { type: 'input_tokens', value: 40_000 }, keep: { type: 'tool_uses', value: 4 },
          clear_at_least: { type: 'input_tokens', value: 10_000 }, exclude_tools: ['analyze_code', 'read_code'],
        }],
      },
    });
    expect(api.requests[0].init.headers).toMatchObject({ 'anthropic-beta': 'server-side-fallback-2026-07-01,context-management-2025-06-27' });
    // Without fallbacks, the one beta, and with nothing excluded, no list of tools
    await engine(api, 'claude-haiku-5-5').engine.reply({ ...ask(conversation), clearToolResults: { ...clearToolResults, exclude: [] } });
    expect(api.requests[1].init.headers).toMatchObject({ 'anthropic-beta': 'context-management-2025-06-27' });
    expect((api.requests[1].body as { context_management: { edits: object[] } }).context_management.edits[0]).not.toHaveProperty('exclude_tools');
  });

  it("sends a request's effort as output_config, and none without one", async () => {
    const api = new FakeAnthropic([[textBlock('Hi.')], [textBlock('Hi.')]]);
    await engine(api, 'claude-sonnet-5-5').engine.reply({ ...ask([user('Hi')]), effort: 'medium' });
    expect(api.requests[0].body).toMatchObject({ output_config: { effort: 'medium' } });
    await engine(api, 'claude-sonnet-5-5').engine.reply(ask([user('Hi')]));
    expect(api.requests[1].body).not.toHaveProperty('output_config');
  });

  it('reads the text and tool calls, and sends its own content back as it came, thinking included', async () => {
    const first = [thinking('Look first.'), textBlock('Looking.'), toolUse('toolu_1', 'list_dagboards', {})];
    const api = new FakeAnthropic([first, [textBlock('None.')]]);
    const { engine: claude } = engine(api);
    const reply = await claude.reply(ask([user('Any dagboards?')]));
    expect(reply.parts).toEqual([{ type: 'text', text: 'Looking.' }, { type: 'tool_call', id: 'toolu_1', name: 'list_dagboards', arguments: {} }]);

    await claude.reply(ask([user('Any dagboards?'), reply, { role: 'user', parts: [{ type: 'tool_result', callId: 'toolu_1', output: '{"dagboards":[]}', isError: false }] }]));
    expect(api.requests[1].body.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'Any dagboards?' }] },
      { role: 'assistant', content: first },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '{"dagboards":[]}', is_error: false }] },
    ]);
  });

  it('merges messages of one role, leaves out empty text, and starts with the user', async () => {
    const api = new FakeAnthropic([[textBlock('Yes.')]]);
    await engine(api).engine.reply(ask([
      { role: 'assistant', parts: [{ type: 'text', text: 'Earlier answer' }] }, user(''), user('One'), user('Two'),
    ]));
    expect(api.requests[0].body.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'Continue our conversation.' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Earlier answer' }] },
      { role: 'user', content: [{ type: 'text', text: 'One' }, { type: 'text', text: 'Two' }] },
    ]);
  });

  it("gives each answer's tokens as Anthropic counted them, cache reads and writes apart", async () => {
    const answer = () => Response.json({
      type: 'message', role: 'assistant', content: [textBlock('Hello.')], stop_reason: 'end_turn',
      usage: { input_tokens: 120, cache_read_input_tokens: 18_000, cache_creation_input_tokens: 900, output_tokens: 450 },
    });
    await expect(engine(new FakeAnthropic([answer])).engine.reply(ask([user('Hi')]))).resolves.toMatchObject({
      usage: { input: 120, cacheRead: 18_000, cacheWrite: 900, output: 450 },
    });
  });

  it('tries three times on a failed connection or a server error, waiting 500 then 1500 ms', async () => {
    const offline = () => {
      throw new TypeError('Failed to fetch');
    };
    const api = new FakeAnthropic([offline, error(500), [textBlock('At last.')]]);
    const { engine: claude, waits } = engine(api);
    await expect(claude.reply(ask([user('Hi')]))).resolves.toMatchObject({ parts: [{ type: 'text', text: 'At last.' }] });
    expect(waits).toEqual([500, 1500]);

    const down = new FakeAnthropic([offline, offline, offline]);
    await expect(statusOf(engine(down).engine.reply(ask([user('Hi')])))).resolves.toEqual({
      code: Code.UNAVAILABLE, message: "Couldn't reach the AI vendor. Check the connection, and try again.", details: [],
    });
    expect(down.requests).toHaveLength(3);

  });

  it('tries five times on the rate limit or overload, waiting as long as the vendor asks, at most a minute', async () => {
    const after = (status: number, seconds: string) => () => {
      const response = error(status)();
      response.headers.set('retry-after', seconds);
      return response;
    };
    const api = new FakeAnthropic([error(429), after(529, '12'), after(429, '600'), [textBlock('At last.')]]);
    const { engine: claude, waits } = engine(api);
    await expect(claude.reply(ask([user('Hi')]))).resolves.toMatchObject({ parts: [{ type: 'text', text: 'At last.' }] });
    expect(waits).toEqual([2000, 12_000, 60_000]);

    const limited = new FakeAnthropic([error(429), error(429), error(429), error(429), error(429)]);
    await expect(statusOf(engine(limited).engine.reply(ask([user('Hi')])))).resolves.toMatchObject({ code: Code.RESOURCE_EXHAUSTED });
    expect(limited.requests).toHaveLength(5);
  });

  it("answers its own errors for the vendor's statuses, with the vendor's message after them and never the key", async () => {
    const refused = [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: AI_KEY_REFUSED, domain: AI_KEY_ERROR_DOMAIN, metadata: {} }];
    const tooLong = [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'THREAD_TOO_LONG', domain: 'mq.ai_chat', metadata: {} }];
    const credit = 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.';
    const cases: [() => Response, Partial<RpcStatus>][] = [
      [error(401), { code: Code.UNAUTHENTICATED, message: `The AI vendor refused the key. Check it, or set another.${SAID}`, details: refused }],
      [error(403), { code: Code.PERMISSION_DENIED, details: refused }],
      [error(404), { code: Code.FAILED_PRECONDITION, message: `The AI vendor doesn't know the model claude-test. Choose another in the assistant's settings.${SAID}` }],
      [error(400), { code: Code.FAILED_PRECONDITION, message: `The AI vendor refused the request (HTTP 400). Check the model, and your account's credit with the vendor.${SAID}` }],
      // An empty credit balance, which Anthropic says with 400
      [error(400, credit, 'invalid_request_error'), {
        code: Code.FAILED_PRECONDITION,
        message: `The AI vendor refused the request: your account with the vendor is out of credit or quota. Check its billing. The vendor said: "${credit}"`,
      }],
      // THREAD_TOO_LONG, so the app's next question starts a new conversation
      [error(413), { code: Code.RESOURCE_EXHAUSTED, details: tooLong }],
      [error(400, 'prompt is too long: 210000 tokens > 200000 maximum', 'invalid_request_error'), { code: Code.RESOURCE_EXHAUSTED, details: tooLong }],
      [error(422), { code: Code.FAILED_PRECONDITION, message: `The AI vendor refused the request (HTTP 422).${SAID}` }],
      [error(302), { code: Code.UNKNOWN, message: `The AI vendor answered HTTP 302${SAID}` }],
      // A body that isn't JSON, or holds no message, gives the hint alone
      [() => new Response('<html>Bad request</html>', { status: 400 }), {
        code: Code.FAILED_PRECONDITION, message: "The AI vendor refused the request (HTTP 400). Check the model, and your account's credit with the vendor.",
      }],
      [() => Response.json({ type: 'error' }, { status: 422 }), { code: Code.FAILED_PRECONDITION, message: 'The AI vendor refused the request (HTTP 422).' }],
    ];
    for (const [answer, expected] of cases) {
      const api = new FakeAnthropic([answer]);
      const status = await statusOf(engine(api).engine.reply(ask([user('Hi')])));
      expect(status).toMatchObject(expected);
      expect(JSON.stringify(status)).not.toContain(KEY);
      expect(api.requests).toHaveLength(1);
    }
    const overloaded = new FakeAnthropic([error(502), error(503), error(500, 'Internal server error')]);
    await expect(statusOf(engine(overloaded).engine.reply(ask([user('Hi')])))).resolves.toMatchObject({
      code: Code.UNAVAILABLE, message: 'The AI vendor is unavailable or overloaded (HTTP 500). Try again in a moment. The vendor said: "Internal server error"',
    });
  });

  it('a refusal is FAILED_PRECONDITION, a tool call cut off at max_tokens RESOURCE_EXHAUSTED, and an unreadable answer INTERNAL', async () => {
    const api = new FakeAnthropic([
      () => Response.json({ content: [], stop_reason: 'refusal' }),
      () => Response.json({
        content: [toolUse('toolu_1', 'save_dagboard', { resource_id: 'mq.' })], stop_reason: 'max_tokens',
        usage: { input_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 16_000 },
      }),
      () => Response.json({ content: [textBlock('A long ans')], stop_reason: 'max_tokens' }),
      () => new Response('<html>', { status: 200 }),
      () => Response.json({ type: 'message' }),
    ]);
    const { engine: claude } = engine(api);
    await expect(statusOf(claude.reply(ask([user('Hi')])))).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION, message: expect.stringContaining('declined') });
    // The tokens of an answer cut off are billed, so the error carries them for the meter
    const cutOff = await claude.reply(ask([user('Hi')])).catch((err: unknown) => err);
    expect(cutOff).toBeInstanceOf(AnswerTooLong);
    expect(cutOff).toMatchObject({ code: Code.RESOURCE_EXHAUSTED, message: "The model's answer was longer than 16000 tokens", usage: { input: 10, output: 16_000 } });
    // Text cut off is still an answer
    await expect(claude.reply(ask([user('Hi')]))).resolves.toMatchObject({ parts: [{ type: 'text', text: 'A long ans' }] });
    await expect(statusOf(claude.reply(ask([user('Hi')])))).resolves.toEqual({ code: Code.INTERNAL, message: "The AI vendor's answer couldn't be read", details: [] });
    await expect(statusOf(claude.reply(ask([user('Hi')])))).resolves.toMatchObject({ code: Code.INTERNAL });
  });

  it("stops with the signal's reason when the call is cancelled, before, during or between attempts", async () => {
    const controller = new AbortController();
    controller.abort(new Error('stopped'));
    const api = new FakeAnthropic([[textBlock('unreachable')]]);
    await expect(engine(api).engine.reply(ask([user('Hi')], controller.signal))).rejects.toThrow('stopped');

    // The fetch gets the signal, and an aborted fetch rejects
    const during = new AbortController();
    const hanging = new AnthropicEngine({
      key: KEY, model: 'claude-test',
      fetch: (_, init) => new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
    });
    const call = hanging.reply(ask([user('Hi')], during.signal));
    during.abort(new Error('stopped during'));
    await expect(call).rejects.toThrow('stopped during');

    // The wait between attempts ends at the abort
    const between = new AbortController();
    const waiting = new AnthropicEngine({ key: KEY, model: 'claude-test', fetch: async () => error(503)() });
    const retried = waiting.reply(ask([user('Hi')], between.signal));
    setTimeout(() => between.abort(new Error('stopped between')), 10);
    await expect(retried).rejects.toThrow('stopped between');
  });
});
