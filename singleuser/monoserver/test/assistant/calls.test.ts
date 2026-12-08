// The log of AI calls: each model call the engines make, with its agent, model, tokens, cost and
// size, and its error, which singleuser.AiCalls/List gives, without the key or the conversation.

import { AI_CALLS_LIST, type AiCallRecord, type AiUsage } from '@microquant/contracts/assistant';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { AiCallLog, calls, says, ScriptedEngine, type EngineMessage, type EngineRequest } from '../../src/assistant/index.ts';
import { ASK, CREATE_THREAD, KEY, keyed, monoserver } from './setup.ts';

const USAGE: AiUsage = { input: 1200, cacheRead: 18_000, cacheWrite: 0, output: 300 };
const withUsage = (message: EngineMessage): EngineMessage => ({ ...message, usage: USAGE });
const request = (agent?: string): EngineRequest => ({
  instructions: 'Be brief.', tools: [], messages: [{ role: 'user', parts: [{ type: 'text', text: 'Hi' }] }], ...(agent !== undefined && { agent }),
  signal: new AbortController().signal,
});
const credentials = { vendor: 'anthropic' as const, model: 'claude-opus-5-5', key: KEY };

describe('AiCallLog', () => {
  it("records each call's agent, model, tokens, cost at list prices and size, and a failed call's error", async () => {
    const log = new AiCallLog({ now: () => new Date('2026-12-08T17:00:00Z') });
    const cutOff = Object.assign(new RpcError(Code.RESOURCE_EXHAUSTED, "The model's answer was longer than 16000 tokens"), { usage: USAGE });
    const engine = log.recording(new ScriptedEngine([withUsage(says('Hello.')), () => { throw cutOff; }]).factory())(credentials);

    await engine.reply(request('The notebook specialist'));
    await expect(engine.reply(request())).rejects.toBe(cutOff);

    const [first, second] = log.list() as [AiCallRecord, AiCallRecord];
    // Opus 5.5's list prices: $4 in, $0.20 read from the cache, $20 out, per million tokens
    expect(first).toEqual({
      at: '2026-12-08T17:00:00.000Z', agent: 'The notebook specialist', vendor: 'anthropic', model: 'claude-opus-5-5', tokens: USAGE,
      cost: expect.closeTo((1200 * 4 + 18_000 * 0.2 + 300 * 20) / 1e6, 8),
      sent: { instructions: 9, tools: 2, conversation: JSON.stringify([{ type: 'text', text: 'Hi' }]).length },
    });
    expect(second).toMatchObject({ agent: 'The assistant', tokens: USAGE, error: "The model's answer was longer than 16000 tokens" });
    expect(JSON.stringify(log.list())).not.toContain(KEY);
  });

  it('keeps the latest calls only, and not a call the user cancelled', async () => {
    const log = new AiCallLog({ max: 2 });
    const engine = log.recording(new ScriptedEngine([says('1'), says('2'), says('3')]).factory())(credentials);
    for (const agent of ['a', 'b', 'c']) {
      await engine.reply(request(agent));
    }
    expect(log.list().map(({ agent }) => agent)).toEqual(['b', 'c']);

    const controller = new AbortController();
    controller.abort();
    await expect(engine.reply({ ...request('d'), signal: controller.signal })).rejects.toThrow();
    expect(log.list()).toHaveLength(2);
  });
});

describe('singleuser.AiCalls/List', () => {
  it("lists the chat's calls, by the assistant, oldest first", async () => {
    const engine = new ScriptedEngine([withUsage(calls(['list_dagboards', {}])), withUsage(says('None yet.'))]);
    const { client } = monoserver(engine.factory());
    await expect(client.unary(AI_CALLS_LIST, {})).resolves.toEqual({ calls: [] });

    const { thread } = (await client.unary(CREATE_THREAD, { initialMessage: '' })) as { thread: { id: string } };
    await client.unary(ASK, { threadId: thread.id, question: 'Which dagboards do I have?' }, { metadata: keyed('claude-sonnet-5-5') });

    const { calls: listed } = (await client.unary(AI_CALLS_LIST, {})) as { calls: AiCallRecord[] };
    expect(listed.map(({ agent, model, tokens }) => ({ agent, model, tokens }))).toEqual([
      { agent: 'The assistant', model: 'claude-sonnet-5-5', tokens: USAGE },
      { agent: 'The assistant', model: 'claude-sonnet-5-5', tokens: USAGE },
    ]);
    expect(listed[1]!.sent.conversation).toBeGreaterThan(listed[0]!.sent.conversation);
  });
});
