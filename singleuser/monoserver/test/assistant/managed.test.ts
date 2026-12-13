// A subscriber's managed AI, on a fake of the account service's route: the
// engine's request and reply, its errors and retries, and, through the monoserver, a question asked
// on the subscriber's credits, the offer's reason once none are left, and the user's own key, which
// goes to the vendor and is never charged.

import { AI_KEY_ERROR_DOMAIN, AI_KEY_MISSING, AI_MODEL_METADATA } from '@microquant/contracts/assistant';
import {
  AI_ACCOUNT_SERVICE_METADATA, AI_ACCOUNT_TOKEN_METADATA, CREDITS_EXHAUSTED, MANAGED_REPLY_PATH, MODEL_NOT_IN_PLAN,
} from '@microquant/contracts/managed-ai';
import { FAKE_ACCOUNT_SERVICE, FAKE_CREDITS, FAKE_ID_TOKEN, FakeManagedAi } from '@microquant/contracts/managed-ai-testing';
import { Code, RpcError, type RpcStatus } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { ANTHROPIC_MESSAGES_URL, ManagedEngine, managedReplyUrl, vendorEngines, type EngineMessage } from '../../src/assistant/index.ts';
import { ASK, CREATE_THREAD, DOUBLE_CODE, FakeAnthropic, failure, indexedDBText, keyed, monoserver, textBlock } from './setup.ts';

const TOOL = { name: 'list_dagboards', description: 'Lists the dagboards.', inputSchema: { type: 'object', properties: {} } };
const user = (text: string): EngineMessage => ({ role: 'user', parts: [{ type: 'text', text }] });

/** The metadata backend-worker sends for a subscriber with no key of their own. */
const managed = (model?: string): Record<string, string> => ({
  [AI_ACCOUNT_TOKEN_METADATA]: FAKE_ID_TOKEN, [AI_ACCOUNT_SERVICE_METADATA]: FAKE_ACCOUNT_SERVICE, 'mq-org': '_root',
  ...(model === undefined ? {} : { [AI_MODEL_METADATA]: model }),
});

function engine(service: FakeManagedAi, model?: string) {
  const waits: number[] = [];
  const sleep = async (ms: number, signal: AbortSignal) => {
    waits.push(ms);
    signal.throwIfAborted();
  };
  return { engine: new ManagedEngine({ service: FAKE_ACCOUNT_SERVICE, token: FAKE_ID_TOKEN, model, fetch: service.fetch, sleep }), waits };
}

const statusOf = (call: Promise<unknown>): Promise<RpcStatus> =>
  call.then(
    () => expect.unreachable('the call should have failed'),
    (err: unknown) => {
      expect(err).toBeInstanceOf(RpcError);
      return (err as RpcError).status;
    },
  );

const refusal = (status: number, body: object = { error: 'No' }) => () => Response.json(body, { status });

describe('ManagedEngine', () => {
  it("posts the model turn to the account service's route, with the token, and gives back the provider's content", async () => {
    const service = new FakeManagedAi({ turns: [[{ type: 'tool_call', id: 't1', name: 'list_dagboards', arguments: {} }], [{ type: 'text', text: 'None.' }]] });
    const { engine: managedEngine } = engine(service, 'claude-sonnet-5-5');
    const signal = new AbortController().signal;
    const first = await managedEngine.reply({ instructions: 'Be brief.', tools: [TOOL], messages: [user('Hi')], toolChoice: 'list_dagboards', signal });
    expect(first).toEqual({
      role: 'assistant', parts: [{ type: 'tool_call', id: 't1', name: 'list_dagboards', arguments: {} }], vendorContent: 'fake-1',
    });
    await managedEngine.reply({
      instructions: 'Be brief.', tools: [TOOL], signal,
      messages: [user('Hi'), first, { role: 'user', parts: [{ type: 'tool_result', callId: 't1', output: '[]', isError: false }] }],
    });

    expect(service.requests.map(({ method, path, authorization }) => [method, path, authorization])).toEqual([
      ['POST', MANAGED_REPLY_PATH, `Bearer ${FAKE_ID_TOKEN}`], ['POST', MANAGED_REPLY_PATH, `Bearer ${FAKE_ID_TOKEN}`],
    ]);
    expect(service.replies[0]).toEqual({
      model: 'claude-sonnet-5-5', instructions: 'Be brief.', tools: [TOOL], toolChoice: 'list_dagboards', messages: [user('Hi')],
    });
    // The model's turn goes back with the provider's content it came with
    expect(service.replies[1].messages[1]).toEqual({
      role: 'assistant', parts: [{ type: 'tool_call', id: 't1', name: 'list_dagboards', arguments: {} }], providerContent: 'fake-1',
    });
  });

  it("leaves the model out when none is picked, so the plan's first answers", async () => {
    const service = new FakeManagedAi({ turns: [[{ type: 'text', text: 'Hello.' }]] });
    await engine(service).engine.reply({ instructions: '', tools: [], messages: [user('Hi')], signal: new AbortController().signal });
    expect(service.replies[0]).not.toHaveProperty('model');
  });

  it("sends a request's effort for the service to pass on to the model, and none without one", async () => {
    const service = new FakeManagedAi({ turns: [[{ type: 'text', text: 'Hello.' }], [{ type: 'text', text: 'Hello.' }]] });
    // The bodies as posted, before the service's reader checks them
    const posted: unknown[] = [];
    const fetch: typeof globalThis.fetch = (input, init) => {
      posted.push(JSON.parse(String(init?.body)));
      return service.fetch(input, init);
    };
    const managedEngine = new ManagedEngine({ service: FAKE_ACCOUNT_SERVICE, token: FAKE_ID_TOKEN, fetch });
    const signal = new AbortController().signal;
    await managedEngine.reply({ instructions: '', tools: [], messages: [user('Hi')], effort: 'medium', signal });
    await managedEngine.reply({ instructions: '', tools: [], messages: [user('Hi')], signal });
    expect(posted[0]).toMatchObject({ effort: 'medium' });
    expect(service.replies[0]).toMatchObject({ effort: 'medium' });
    expect(posted[1]).not.toHaveProperty('effort');
  });

  it.each([
    [402, { error: 'out', reason: CREDITS_EXHAUSTED, credits: FAKE_CREDITS }, Code.RESOURCE_EXHAUSTED, CREDITS_EXHAUSTED],
    [400, { error: 'not in plan', reason: MODEL_NOT_IN_PLAN }, Code.PERMISSION_DENIED, MODEL_NOT_IN_PLAN],
    // The next question starts a new conversation
    [413, { error: 'too large' }, Code.RESOURCE_EXHAUSTED, 'THREAD_TOO_LONG'],
  ])('refuses %i with the reason the panel acts on', async (status, body, code, reason) => {
    const service = new FakeManagedAi({ turns: [refusal(status, body)] });
    const { engine: managedEngine, waits } = engine(service);
    const refused = await statusOf(managedEngine.reply({ instructions: '', tools: [], messages: [user('Hi')], signal: new AbortController().signal }));
    expect(refused).toMatchObject({ code, details: [expect.objectContaining({ reason, domain: 'mq.ai_chat' })] });
    expect(waits).toEqual([]);
  });

  it.each([
    [401, Code.FAILED_PRECONDITION, 'Your sign-in has expired. Sign in again in Settings → Account, or link your own AI key.'],
    [413, Code.RESOURCE_EXHAUSTED, 'The conversation is too large for the AI service. Start a new one.'],
    [429, Code.RESOURCE_EXHAUSTED, 'Too many questions are being answered at once. Wait for one to finish, then try again.'],
    [502, Code.UNAVAILABLE, "The AI model didn't answer. Try again in a moment."],
    [400, Code.UNKNOWN, 'The AI service answered HTTP 400'],
  ])('says %i in its own words, and tries it once', async (status, code, message) => {
    const service = new FakeManagedAi({ turns: [refusal(status, { error: "the service's words" })] });
    const { engine: managedEngine, waits } = engine(service);
    const refused = await statusOf(managedEngine.reply({ instructions: '', tools: [], messages: [user('Hi')], signal: new AbortController().signal }));
    expect(refused).toMatchObject({ code, message });
    expect(waits).toEqual([]);
  });

  it.each([
    [{ error: 'Slow down', reason: 'RATE_LIMITED', retryAfterSeconds: 20 }, 429, "You've asked the assistant a lot in the last minute. Try again in 20 seconds."],
    [{ error: 'Slow down', reason: 'RATE_LIMITED' }, 429, "You've asked the assistant a lot in the last minute. Try again in a minute."],
    [{ error: 'Suspended', reason: 'AI_SUSPENDED' }, 403, 'Your managed AI is suspended. Settings → Account says why, and how to appeal. Your own AI key still works.'],
  ])('says what to do next for %o, which the panel shows, and tries it once', async (body, status, message) => {
    const service = new FakeManagedAi({ turns: [refusal(status, body)] });
    const { engine: managedEngine, waits } = engine(service);
    const refused = await statusOf(managedEngine.reply({ instructions: '', tools: [], messages: [user('Hi')], signal: new AbortController().signal }));
    expect(refused).toMatchObject({ code: Code.FAILED_PRECONDITION, message });
    expect(waits).toEqual([]);
  });

  it('retries an unavailable service and a failed connection twice, then gives up', async () => {
    let failing = true;
    const service = new FakeManagedAi({ turns: [refusal(503), [{ type: 'text', text: 'At last.' }], refusal(503), refusal(503), refusal(503)] });
    const flaky: typeof fetch = async (input, init) => {
      if (failing) {
        failing = false;
        throw new TypeError('Failed to fetch');
      }
      return service.fetch(input, init);
    };
    const waits: number[] = [];
    const managedEngine = new ManagedEngine({
      service: FAKE_ACCOUNT_SERVICE, token: FAKE_ID_TOKEN, fetch: flaky, sleep: async (ms) => void waits.push(ms),
    });
    const ask = () => managedEngine.reply({ instructions: '', tools: [], messages: [user('Hi')], signal: new AbortController().signal });
    await expect(ask()).resolves.toMatchObject({ parts: [{ type: 'text', text: 'At last.' }] });
    expect(await statusOf(ask())).toMatchObject({ code: Code.UNAVAILABLE, message: 'The AI service is unavailable (HTTP 503). Try again in a moment.' });
    expect(waits).toEqual([500, 1500, 500, 1500]);
  });

  it("can't read an answer that isn't a reply", async () => {
    const service = new FakeManagedAi({ turns: [() => Response.json({ message: 'hello' })] });
    const refused = await statusOf(engine(service).engine.reply({ instructions: '', tools: [], messages: [user('Hi')], signal: new AbortController().signal }));
    expect(refused).toMatchObject({ code: Code.INTERNAL, message: "The AI service's answer couldn't be read" });
  });

  it('posts only to an https service, or http on localhost', () => {
    expect(managedReplyUrl('https://api.dagboard.ai')).toBe('https://api.dagboard.ai/v1/ai/reply');
    expect(managedReplyUrl('http://localhost:8080')).toBe('http://localhost:8080/v1/ai/reply');
    expect(() => managedReplyUrl('http://api.dagboard.ai')).toThrow('must be https');
    expect(() => managedReplyUrl('not a url')).toThrow("isn't a URL");
  });
});

/** One fetch for the vendor's API and the account service, by the URL. */
function both(api: FakeAnthropic, service: FakeManagedAi): typeof fetch {
  return (input, init) => (String(input) === ANTHROPIC_MESSAGES_URL ? api.fetch(input, init) : service.fetch(input, init));
}

describe("the assistant on a subscriber's credits", () => {
  it('asks the account service with the token when the call has no key, and the token stays out of what the monoserver keeps', async () => {
    const service = new FakeManagedAi({
      turns: [
        [{ type: 'tool_call', id: 't1', name: 'create_function', arguments: { name: 'double', code: DOUBLE_CODE, runtime: '_root.lib/pyodide' } }],
        [{ type: 'text', text: 'Made double.' }],
      ],
    });
    const api = new FakeAnthropic([]);
    const { client, indexedDB } = monoserver(vendorEngines(both(api, service)));
    const { thread } = (await client.unary(CREATE_THREAD, { initialMessage: '' })) as { thread: { id: string } };
    const answer = await client.unary(ASK, { threadId: thread.id, question: 'Make a brick that doubles' }, { metadata: managed('claude-haiku-5-5') });

    expect(answer).toMatchObject({ response: { role: 'assistant', content: 'Made double.' } });
    expect(service.replies.map(({ model }) => model)).toEqual(['claude-haiku-5-5', 'claude-haiku-5-5']);
    expect(service.credits.usedMicrocredits).toBeGreaterThan(FAKE_CREDITS.usedMicrocredits);
    expect(api.requests).toEqual([]);
    expect(await indexedDBText(indexedDB)).not.toContain(FAKE_ID_TOKEN);
  });

  it('refuses with CREDITS_EXHAUSTED once none are left, having asked nothing', async () => {
    const service = new FakeManagedAi({ credits: { balanceMicrocredits: 0, available: false } });
    const { client } = monoserver(vendorEngines(service.fetch));
    const { thread } = (await client.unary(CREATE_THREAD, { initialMessage: '' })) as { thread: { id: string } };
    const refused = await failure(client.unary(ASK, { threadId: thread.id, question: 'Hi' }, { metadata: managed() }));
    expect(refused).toMatchObject({
      code: Code.RESOURCE_EXHAUSTED, message: 'Your AI credits have run out', details: [expect.objectContaining({ reason: CREDITS_EXHAUSTED })],
    });
  });

  it("asks the vendor with the user's own key, never the account service, even when signed in", async () => {
    const service = new FakeManagedAi();
    const api = new FakeAnthropic([[textBlock('Your key.')]]);
    const { client } = monoserver(vendorEngines(both(api, service)));
    const { thread } = (await client.unary(CREATE_THREAD, { initialMessage: '' })) as { thread: { id: string } };
    await client.unary(ASK, { threadId: thread.id, question: 'Hi' }, { metadata: { ...managed('claude-haiku-5-5'), ...keyed() } });
    expect(api.requests).toHaveLength(1);
    expect(service.requests).toEqual([]);
    expect(service.credits).toEqual(FAKE_CREDITS);
  });

  it('still asks for a key with neither a key nor a sign-in', async () => {
    const { client } = monoserver(vendorEngines(new FakeManagedAi().fetch));
    const { thread } = (await client.unary(CREATE_THREAD, { initialMessage: '' })) as { thread: { id: string } };
    const refused = await failure(client.unary(ASK, { threadId: thread.id, question: 'Hi' }, { metadata: { [AI_ACCOUNT_TOKEN_METADATA]: FAKE_ID_TOKEN } }));
    expect(refused).toMatchObject({ code: Code.FAILED_PRECONDITION, details: [expect.objectContaining({ reason: AI_KEY_MISSING, domain: AI_KEY_ERROR_DOMAIN })] });
  });
});
