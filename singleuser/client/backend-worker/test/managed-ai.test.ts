// A subscriber's managed AI, from backend-worker through the monoserver to a
// fake of the account service: a signed-in subscriber with no key asks on their credits, with the
// model picked, and the assistant port reads them, in the app's language, as conversions and reviews do; the user's own key goes to the vendor and isn't
// charged; the source and the credits' model chosen in Settings, with the other source kept;
// and without a sign-in, or where the app offers none, nothing calls the service.

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { Code, statusOfRejection } from '@microquant/api-core';
import { assistantCredits } from '@microquant/api-core/managed-ai';
import { CREDITS_EXHAUSTED, MANAGED_CREDITS_PATH, MANAGED_REPLY_PATH } from '@microquant/contracts/managed-ai';
import { FAKE_ACCOUNT_SERVICE, FAKE_CREDITS, FAKE_ID_TOKEN, FakeManagedAi } from '@microquant/contracts/managed-ai-testing';
import { serve } from '@microquant/contracts/rpc';
import { ANTHROPIC_MESSAGES_URL, vendorEngines } from '@microquant/monoserver/assistant';
import { createRouter } from '@microquant/monoserver/router';
import { ObjectStore } from '@microquant/monoserver/store';
import { afterEach, describe, expect, it } from 'vitest';
import { createWorkerBackend, type AccountAccess, type WorkerBackend } from '../src/index.ts';
import { Device } from './storage.ts';

const KEY = 'sk-ant-api03-managed-test-key';

const closers: (() => void)[] = [];
afterEach(() => closers.splice(0).forEach((close) => close()));

/** Anthropic's Messages API, which answers every call with one text. */
function fakeAnthropic() {
  const calls: string[] = [];
  const fetch: typeof globalThis.fetch = async (_input, init) => {
    calls.push(String(new Headers(init?.headers).get('x-api-key')));
    return Response.json({ id: 'msg_1', type: 'message', role: 'assistant', content: [{ type: 'text', text: 'With your key.' }], stop_reason: 'end_turn' });
  };
  return { calls, fetch };
}

/** The ports on a monoserver whose engines reach the fakes, with the sign-in given, if any. */
function setUp(service: FakeManagedAi, account?: AccountAccess, language?: () => string): { backend: WorkerBackend; vendor: ReturnType<typeof fakeAnthropic> } {
  const vendor = fakeAnthropic();
  const store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
  const engines = vendorEngines((input, init) => (String(input) === ANTHROPIC_MESSAGES_URL ? vendor.fetch(input, init) : service.fetch(input, init)));
  const { port1, port2 } = new MessageChannel();
  const stop = serve(port2, createRouter({ store, engines }));
  const backend = createWorkerBackend(port1, {
    keyStorage: new Device().tab(), folderPicker: null, ...(account && { account }), ...(language && { language }),
  });
  closers.push(() => {
    backend.close();
    stop();
    port2.close();
    store.close();
  });
  return { backend, vendor };
}

/** The subscriber's sign-in, which counts the tokens asked of it. */
function signedIn(token: string | null = FAKE_ID_TOKEN): AccountAccess & { asked: number } {
  const access = {
    service: FAKE_ACCOUNT_SERVICE,
    asked: 0,
    idToken: async () => {
      access.asked++;
      return token;
    },
  };
  return access;
}

const failure = (call: Promise<unknown>) => call.then(() => expect.unreachable('the call should have failed'), (e: unknown) => statusOfRejection(e));

// The window's fetch, for the credits: the fake's
const realFetch = globalThis.fetch;
function windowFetch(service: FakeManagedAi): void {
  globalThis.fetch = service.fetch;
  closers.push(() => {
    globalThis.fetch = realFetch;
  });
}

describe("a subscriber's managed AI", () => {
  it('asks on the credits with the model picked, and reads them before and after', async () => {
    const service = new FakeManagedAi({ turns: [[{ type: 'text', text: 'On your credits.' }]] });
    windowFetch(service);
    const { backend, vendor } = setUp(service, signedIn());

    const before = await backend.assistant.credits!('_root');
    expect(before).toEqual(assistantCredits(FAKE_CREDITS));
    expect(before).toMatchObject({ plan: 'pro', allowance: 1000, used: 900, balance: 100, available: true });
    const { thread } = await backend.assistant.createThread('');
    const answer = await backend.assistant.ask(thread!.id!, 'Hi', '_root', [], 'claude-haiku-5-5');
    expect(answer.response).toMatchObject({ role: 'assistant', content: 'On your credits.' });
    const after = await backend.assistant.credits!('_root');
    expect(after!.used).toBeGreaterThan(before!.used);

    expect(service.requests.map(({ method, path, authorization }) => [method, path, authorization])).toEqual([
      ['GET', MANAGED_CREDITS_PATH, `Bearer ${FAKE_ID_TOKEN}`], ['POST', MANAGED_REPLY_PATH, `Bearer ${FAKE_ID_TOKEN}`],
      ['GET', MANAGED_CREDITS_PATH, `Bearer ${FAKE_ID_TOKEN}`],
    ]);
    expect(service.replies[0].model).toBe('claude-haiku-5-5');
    expect(vendor.calls).toEqual([]);
  });

  it("asks in the app's language at the time of each question", async () => {
    const service = new FakeManagedAi({ turns: [[{ type: 'text', text: 'Hallo.' }], [{ type: 'text', text: 'Hello.' }]] });
    windowFetch(service);
    let language = 'de';
    const { backend } = setUp(service, signedIn(), () => language);
    const { thread } = await backend.assistant.createThread('');
    await backend.assistant.ask(thread!.id!, 'Hi', '_root', []);
    language = 'en';
    await backend.assistant.ask(thread!.id!, 'Hi again', '_root', []);
    expect(service.replies.map(({ instructions }) => instructions.includes('Answer in German'))).toEqual([true, false]);
  });

  it("converts and reviews code in the app's language, as the chat answers in it", async () => {
    const unreviewed = [{ type: 'text' as const, text: 'Keine Prüfung.' }];
    const service = new FakeManagedAi({ turns: [[{ type: 'text', text: 'Fertig.' }], unreviewed, unreviewed, unreviewed] });
    windowFetch(service);
    const { backend } = setUp(service, signedIn(), () => 'de');
    const code = { name: 'double.py', data: new TextEncoder().encode('def double(x):\n    return 2 * x\n') };
    await expect(backend.codeImport.convert({ code, data: [], prompt: '' }, () => {})).resolves.toMatchObject({ answer: 'Fertig.' });
    const request = {
      title: 'double', description: '', files: [{ path: 'double.py', text: 'def double(x):\n    return 2 * x\n' }],
      findings: { schemaVersion: 1, files: [], hosts: [] },
    };
    // The model answers three times without a review, so the review fails, once it has asked in German each time
    await expect(failure(backend.codeReview.review(request))).resolves.toMatchObject({ code: Code.INTERNAL });
    expect(service.replies.map(({ instructions }) => instructions.includes('The app is in German.'))).toEqual([true, true, true, true]);
  });

  it('stops at zero with CREDITS_EXHAUSTED', async () => {
    const service = new FakeManagedAi({ credits: { balanceMicrocredits: 0, usedMicrocredits: 1000 * 1e6, available: false } });
    windowFetch(service);
    const { backend } = setUp(service, signedIn());
    await expect(backend.assistant.credits!('_root')).resolves.toMatchObject({ balance: 0, available: false });
    const { thread } = await backend.assistant.createThread('');
    await expect(failure(backend.assistant.ask(thread!.id!, 'Hi', '_root', []))).resolves.toMatchObject({
      code: Code.RESOURCE_EXHAUSTED, details: [expect.objectContaining({ reason: CREDITS_EXHAUSTED, domain: 'mq.ai_chat' })],
    });
  });

  it("asks the vendor with the user's own key, reads no credits and charges nothing, while signed in", async () => {
    const service = new FakeManagedAi();
    windowFetch(service);
    const account = signedIn();
    const { backend, vendor } = setUp(service, account);
    await backend.assistantKey.set({ key: KEY, model: 'claude-test' });
    await expect(backend.assistant.credits!('_root')).resolves.toBeNull();
    const { thread } = await backend.assistant.createThread('');
    await expect(backend.assistant.ask(thread!.id!, 'Hi', '_root', [], 'claude-haiku-5-5')).resolves.toMatchObject({
      response: { content: 'With your key.' },
    });
    expect(vendor.calls).toEqual([KEY]);
    expect(service.requests).toEqual([]);
    expect(account.asked).toBe(0);
  });

  it('asks for a key, and reads no credits, with no one signed in', async () => {
    const service = new FakeManagedAi();
    windowFetch(service);
    const { backend } = setUp(service, signedIn(null));
    await expect(backend.assistant.credits!('_root')).resolves.toBeNull();
    const { thread } = await backend.assistant.createThread('');
    await expect(failure(backend.assistant.ask(thread!.id!, 'Hi', '_root', []))).resolves.toMatchObject({
      code: Code.FAILED_PRECONDITION, details: [expect.objectContaining({ reason: 'AI_KEY_MISSING' })],
    });
    expect(service.requests).toEqual([]);
  });

  it('has no credits at all where the app offers no sign-in', () => {
    const { backend } = setUp(new FakeManagedAi());
    expect(backend.assistant.credits).toBeUndefined();
    expect(backend.assistant.accountCredits).toBeUndefined();
  });
});

describe('the source and model chosen in Settings', () => {
  it('asks on the credits once chosen, with the model chosen, while the key stays saved', async () => {
    const service = new FakeManagedAi({ turns: [[{ type: 'text', text: 'On your credits.' }], [{ type: 'text', text: 'Again.' }]] });
    windowFetch(service);
    const { backend, vendor } = setUp(service, signedIn());
    await backend.assistantKey.set({ key: KEY, source: 'credits', creditsModel: 'claude-sonnet-5-5' });
    await expect(backend.assistantKey.status()).resolves.toMatchObject({ set: true, source: 'credits', creditsModel: 'claude-sonnet-5-5' });
    await expect(backend.assistant.credits!('_root')).resolves.toMatchObject({ plan: 'pro' });

    const { thread } = await backend.assistant.createThread('');
    await backend.assistant.ask(thread!.id!, 'Hi', '_root', []);
    // One picked in the panel comes first
    await backend.assistant.ask(thread!.id!, 'Hi again', '_root', [], 'claude-haiku-5-5');
    expect(service.replies.map(({ model }) => model)).toEqual(['claude-sonnet-5-5', 'claude-haiku-5-5']);
    expect(vendor.calls).toEqual([]);
  });

  it("uses the key once chosen, charging nothing, and still reads the account's credits for Settings", async () => {
    const service = new FakeManagedAi();
    windowFetch(service);
    const { backend, vendor } = setUp(service, signedIn());
    await backend.assistantKey.set({ key: KEY, source: 'key', creditsModel: 'claude-sonnet-5-5' });
    await expect(backend.assistant.credits!('_root')).resolves.toBeNull();
    await expect(backend.assistant.accountCredits!()).resolves.toEqual(assistantCredits(FAKE_CREDITS));
    const { thread } = await backend.assistant.createThread('');
    await backend.assistant.ask(thread!.id!, 'Hi', '_root', []);
    expect(vendor.calls).toEqual([KEY]);
    expect(service.replies).toEqual([]);
  });

  it('gives way to the key when the credits are chosen and no one is signed in', async () => {
    const service = new FakeManagedAi();
    windowFetch(service);
    const { backend, vendor } = setUp(service, signedIn(null));
    await backend.assistantKey.set({ key: KEY, source: 'credits' });
    await expect(backend.assistant.credits!('_root')).resolves.toBeNull();
    await expect(backend.assistant.accountCredits!()).resolves.toBeNull();
    const { thread } = await backend.assistant.createThread('');
    await backend.assistant.ask(thread!.id!, 'Hi', '_root', []);
    expect(vendor.calls).toEqual([KEY]);
    expect(service.requests).toEqual([]);
  });
});
