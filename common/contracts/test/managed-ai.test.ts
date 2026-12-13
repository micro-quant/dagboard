import { describe, expect, it } from 'vitest';
import { microcredits } from '../src/credits.ts';
import { FAKE_ACCOUNT_SERVICE, FAKE_CREDITS, FAKE_ID_TOKEN, FAKE_RATE_CARD, FakeManagedAi } from '../src/managed-ai-testing.ts';
import {
  AI_SUSPENDED, CREDITS_EXHAUSTED, MANAGED_CREDITS_PATH, MANAGED_EFFORTS, MANAGED_REPLY_PATH, ManagedShapeError, RATE_LIMITED, readManagedCredits, readManagedRefusal, readManagedReply,
  readManagedRequest, readManagedSuspension, type ManagedReplyRequest,
} from '../src/managed-ai.ts';

const REQUEST: ManagedReplyRequest = {
  model: 'claude-sonnet-5-5',
  instructions: 'Be brief.',
  tools: [{ name: 'list_dagboards', description: 'Lists the dagboards.', inputSchema: { type: 'object' } }],
  toolChoice: 'list_dagboards',
  messages: [
    { role: 'user', parts: [{ type: 'text', text: 'Hi' }] },
    { role: 'assistant', parts: [{ type: 'tool_call', id: 't1', name: 'list_dagboards', arguments: {} }], providerContent: 'anthropic:claude-sonnet-5-5:opaque' },
    { role: 'user', parts: [{ type: 'tool_result', callId: 't1', output: '[]', isError: false }] },
  ],
};

const post = (fake: FakeManagedAi, body: unknown, token = FAKE_ID_TOKEN) =>
  fake.fetch(`${FAKE_ACCOUNT_SERVICE}${MANAGED_REPLY_PATH}`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });

describe('the managed AI shapes', () => {
  it('reads a request as it was written, and only one that starts with a user message', () => {
    expect(readManagedRequest(JSON.parse(JSON.stringify(REQUEST)))).toEqual(REQUEST);
    expect(readManagedRequest({ instructions: '', tools: [], messages: [{ role: 'user', parts: [] }] })).toEqual({
      instructions: '', tools: [], messages: [{ role: 'user', parts: [] }],
    });
    expect(() => readManagedRequest({ ...REQUEST, messages: REQUEST.messages.slice(1) })).toThrow('must start with a user message');
    expect(() => readManagedRequest({ ...REQUEST, tools: [{ name: 'x' }] })).toThrow(ManagedShapeError);
    expect(() => readManagedRequest({ ...REQUEST, messages: [{ role: 'system', parts: [] }] })).toThrow('request.messages[0].role');
    expect(() => readManagedRequest({ ...REQUEST, messages: [{ role: 'user', parts: [{ type: 'image' }] }] })).toThrow('parts[0].type');
    expect(() => readManagedRequest({ ...REQUEST, messages: [REQUEST.messages[0], { ...REQUEST.messages[1], providerContent: {} }] }))
      .toThrow('request.messages[1].providerContent');
  });

  it("reads a request's effort when it has one, as before when it has none, and refuses one that isn't low, medium or high", () => {
    for (const effort of MANAGED_EFFORTS) {
      expect(readManagedRequest(JSON.parse(JSON.stringify({ ...REQUEST, effort })))).toEqual({ ...REQUEST, effort });
    }
    expect(MANAGED_EFFORTS).toEqual(['low', 'medium', 'high']);
    expect(readManagedRequest(JSON.parse(JSON.stringify(REQUEST)))).not.toHaveProperty('effort');
    for (const effort of ['max', 'MEDIUM', '', 2, null, {}]) {
      expect(() => readManagedRequest({ ...REQUEST, effort })).toThrow("request.effort isn't low, medium or high");
    }
  });

  it('copies only the fields it knows, so a reader older than a new optional field still reads the request, and leaves the field out', () => {
    // How a service that reads an older contract sees a field it doesn't know yet, as `effort` was
    const read = readManagedRequest({ ...REQUEST, laterField: 'from a newer sender' });
    expect(read).toEqual(REQUEST);
    expect(read).not.toHaveProperty('laterField');
  });

  it('reads credits and replies, and refuses counts that are not whole numbers', () => {
    expect(readManagedCredits(FAKE_CREDITS)).toEqual(FAKE_CREDITS);
    expect(() => readManagedCredits({ ...FAKE_CREDITS, balanceMicrocredits: '5' })).toThrow('credits.balanceMicrocredits');
    // a pack's grants, soonest-expiring first
    const grants = [{ microcredits: 5, purchased: '2027-01-01T00:00:00.000Z', expires: '2028-01-01T00:00:00.000Z' }];
    expect(readManagedCredits({ ...FAKE_CREDITS, grants })).toEqual({ ...FAKE_CREDITS, grants });
    expect(() => readManagedCredits({ ...FAKE_CREDITS, grants: [{ microcredits: 5, purchased: '2027-01-01T00:00:00.000Z' }] })).toThrow('credits.grants[0].expires');
    const reply = {
      message: { role: 'assistant', parts: [{ type: 'text', text: 'Hello.' }] }, model: 'claude-opus-5-5',
      usage: { input: 1, cacheRead: 0, cacheWrite: 0, output: 2 }, chargedMicrocredits: 3, credits: FAKE_CREDITS,
    };
    expect(readManagedReply(reply)).toEqual(reply);
    expect(() => readManagedReply({ ...reply, message: { role: 'user', parts: [] } })).toThrow("isn't assistant");
  });

  it("reads what it can of a refusal: its error, a known reason, and credits that check out", () => {
    expect(readManagedRefusal({ error: 'No', reason: CREDITS_EXHAUSTED, credits: FAKE_CREDITS })).toEqual({
      error: 'No', reason: CREDITS_EXHAUSTED, credits: FAKE_CREDITS,
    });
    expect(readManagedRefusal({ error: 'No', reason: 'SOMETHING_ELSE', credits: { plan: 1 } })).toEqual({ error: 'No' });
    expect(readManagedRefusal({ error: 'Wait', reason: RATE_LIMITED, retryAfterSeconds: 12 })).toEqual({ error: 'Wait', reason: RATE_LIMITED, retryAfterSeconds: 12 });
    expect(readManagedRefusal({ error: 'Wait', reason: RATE_LIMITED, retryAfterSeconds: -1 })).toEqual({ error: 'Wait', reason: RATE_LIMITED });
    expect(readManagedRefusal({ error: 'Wait', retryAfterSeconds: '12' })).toEqual({ error: 'Wait' });
    expect(readManagedRefusal({ error: 'Suspended', reason: AI_SUSPENDED })).toEqual({ error: 'Suspended', reason: AI_SUSPENDED });
    expect(readManagedRefusal('Bad gateway')).toEqual({});
  });

  it('reads a suspension, with its statement of reasons when it has one', () => {
    const statement = { facts: 'Malware asked for.', automated: true, ground: 'LAW', reference: 'Computer Misuse Act 1990', explanation: 'It is illegal.', redress: 'Write to us.' };
    expect(readManagedSuspension({ since: '2026-10-24T09:00:00Z', statement, operator: 'grace@example.com' })).toEqual({ since: '2026-10-24T09:00:00Z', statement });
    expect(readManagedSuspension({})).toEqual({});
    expect(() => readManagedSuspension({ statement: { ...statement, ground: 'MOOD' } })).toThrow(ManagedShapeError);
    expect(() => readManagedSuspension({ statement: { ...statement, automated: 'no' } })).toThrow(ManagedShapeError);
    expect(() => readManagedSuspension({ since: 1 })).toThrow(ManagedShapeError);
    expect(() => readManagedSuspension(true)).toThrow(ManagedShapeError);
  });
});

describe('FakeManagedAi', () => {
  it('answers in turn, charges each reply from the rate card, and refuses once no credits are left', async () => {
    const usage = { input: 1_000_000, output: 0 };
    const fake = new FakeManagedAi({ turns: [[{ type: 'text', text: 'One.' }], [{ type: 'text', text: 'Two.' }]], usage });
    const sonnet = FAKE_RATE_CARD.models.find(({ id }) => id === 'claude-sonnet-5-5')!;
    const cost = microcredits(sonnet.credits_per_million, { input: 1_000_000 });

    const first = readManagedReply(await (await post(fake, REQUEST)).json());
    expect(first).toMatchObject({ message: { parts: [{ type: 'text', text: 'One.' }] }, model: sonnet.id, chargedMicrocredits: cost });
    expect(first.credits.balanceMicrocredits).toBe(FAKE_CREDITS.balanceMicrocredits - cost);

    fake.credits = { ...fake.credits, balanceMicrocredits: 0, available: false };
    const refused = await post(fake, REQUEST);
    expect(refused.status).toBe(402);
    expect(readManagedRefusal(await refused.json())).toMatchObject({ reason: CREDITS_EXHAUSTED });
    expect(fake.replies).toHaveLength(2);
  });

  it('checks the token, the model and the body, and answers the credits', async () => {
    const fake = new FakeManagedAi({ turns: [] });
    expect((await post(fake, REQUEST, 'wrong')).status).toBe(401);
    expect((await post(fake, { ...REQUEST, model: 'unknown' })).status).toBe(400);
    expect((await post(fake, { messages: [] })).status).toBe(400);
    const credits = await fake.fetch(`${FAKE_ACCOUNT_SERVICE}${MANAGED_CREDITS_PATH}`, { headers: { authorization: `Bearer ${FAKE_ID_TOKEN}` } });
    expect(await credits.json()).toEqual({ credits: FAKE_CREDITS });
  });
});
