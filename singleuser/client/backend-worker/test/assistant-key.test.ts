// The user's AI key in the window's storage: in this tab's sessionStorage, and in localStorage too
// while Remember is on, cleared or replaced in every tab, and found in no other storage item.

import { AI_KEY_METADATA, AI_MODEL_METADATA, AI_SPEND_LIMIT_METADATA, AI_VENDOR_METADATA, DEFAULT_SPEND_LIMIT } from '@microquant/contracts/assistant';
import { Code, statusOfRejection } from '@microquant/api-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WindowAssistantKey } from '../src/assistant-key.ts';
import { Device, MemoryStorage, type Tab } from './storage.ts';

const KEY = 'sk-ant-api03-backend-worker-test-key-0123456789';
const STORED = 'microquant.assistant.key';

const opened: WindowAssistantKey[] = [];
afterEach(() => {
  opened.splice(0).forEach((key) => key.close());
  vi.unstubAllGlobals();
});

function open(tab?: Tab): WindowAssistantKey {
  const key = new WindowAssistantKey(tab);
  opened.push(key);
  return key;
}

const failure = (call: Promise<unknown>) => call.then(() => expect.unreachable('the call should have failed'), (e: unknown) => statusOfRejection(e));

const has = (tab: Tab) => ({ session: tab.session.getItem(STORED) === KEY, device: tab.local.getItem(STORED) === KEY });

describe('the AI key in the window', () => {
  it('with Remember on, the default, is kept in the session and on the device, which a new tab reads', async () => {
    const device = new Device();
    const first = device.tab();
    const key = open(first);
    await key.set({ key: `  ${KEY}\n` });
    expect(has(first)).toEqual({ session: true, device: true });
    expect(key.metadata()).toEqual({ [AI_KEY_METADATA]: KEY, [AI_VENDOR_METADATA]: 'anthropic', [AI_MODEL_METADATA]: 'claude-opus-5-5', [AI_SPEND_LIMIT_METADATA]: String(DEFAULT_SPEND_LIMIT) });

    const second = device.tab();
    await expect(open(second).status()).resolves.toMatchObject({ set: true, remember: true });
    // The new tab keeps it for its session, should Remember be turned off elsewhere
    expect(has(second)).toEqual({ session: true, device: true });
  });

  it('with Remember off, is kept for this session only, and turning it off keeps the tabs that have it', async () => {
    const device = new Device();
    const first = device.tab();
    const key = open(first);
    await key.set({ key: KEY, remember: false });
    expect(has(first)).toEqual({ session: true, device: false });
    await expect(open(device.tab()).status()).resolves.toMatchObject({ set: false, remember: false });

    await key.set({ remember: true });
    expect(has(first)).toEqual({ session: true, device: true });
    const second = device.tab();
    const other = open(second);
    await expect(other.status()).resolves.toMatchObject({ set: true });

    await key.set({ remember: false });
    expect(has(first)).toEqual({ session: true, device: false });
    expect(has(second)).toEqual({ session: true, device: false });
    await expect(other.status()).resolves.toMatchObject({ set: true, remember: false });
    await expect(open(device.tab()).status()).resolves.toMatchObject({ set: false });
  });

  it('cleared in one tab, is gone from every tab, Remember on or off', async () => {
    const device = new Device();
    const [one, two, three] = [device.tab(), device.tab(), device.tab()];
    const first = open(one);
    await first.set({ key: KEY });
    const second = open(two);
    const third = open(three);
    await second.status();
    await third.status();
    await first.set({ remember: false });
    expect([has(one), has(two), has(three)]).toEqual(Array(3).fill({ session: true, device: false }));

    await second.clear();
    for (const key of [first, second, third]) {
      await expect(key.status()).resolves.toMatchObject({ set: false });
      expect(key.metadata()).toEqual({});
    }
    expect(device.local.size).toBe(1);
    expect([...device.local.keys()]).toEqual(['microquant.assistant.settings']);
  });

  it('set in another tab with Remember on, replaces this tab\'s copy', async () => {
    const device = new Device();
    const first = open(device.tab());
    const second = open(device.tab());
    await first.set({ key: 'sk-ant-old' });
    await second.status();
    await first.set({ key: KEY });
    expect(second.metadata()[AI_KEY_METADATA]).toBe(KEY);
  });

  it('replaced in one tab with Remember off, is dropped by the tabs that kept the old one, which never send it again', async () => {
    const device = new Device();
    const [one, two] = [device.tab(), device.tab()];
    const first = open(one);
    const second = open(two);
    await first.set({ key: 'sk-ant-old' });
    await second.status();
    // Turning Remember off keeps the copies
    await first.set({ remember: false });
    await expect(second.status()).resolves.toMatchObject({ set: true });

    await first.set({ key: KEY });
    expect(first.metadata()[AI_KEY_METADATA]).toBe(KEY);
    expect(second.metadata()).toEqual({});
    await expect(second.status()).resolves.toMatchObject({ set: false, remember: false });
    expect(two.session.getItem(STORED)).toBeNull();

    // Remember on again: the device's copy is the new key, which the other tab then reads
    await first.set({ remember: true });
    expect(second.metadata()[AI_KEY_METADATA]).toBe(KEY);
  });

  it('replaced while a tab was discarded, is the new key once it reloads, Remember on', async () => {
    const device = new Device();
    const one = device.tab();
    const first = open(one);
    await first.set({ key: 'sk-ant-old' });
    // The tab is discarded, so it hears nothing, and its session is kept for its reload
    first.close();
    await open(device.tab()).set({ key: KEY });

    const reloaded = open(one);
    expect(reloaded.metadata()[AI_KEY_METADATA]).toBe(KEY);
    expect(one.session.getItem(STORED)).toBe(KEY);
  });

  it('is dropped, in every tab, when another vendor is chosen without its own key, whose model is then its default', async () => {
    const device = new Device();
    const [one, two] = [device.tab(), device.tab()];
    const first = open(one);
    const second = open(two);
    await first.set({ key: KEY, model: 'claude-sonnet-5-5' });
    await second.status();
    // With Remember off, only the tabs' session copies are left
    await first.set({ remember: false });
    expect([has(one), has(two)]).toEqual([{ session: true, device: false }, { session: true, device: false }]);

    await expect(first.set({ vendor: 'openai' })).resolves.toEqual({ vendor: 'openai', model: 'gpt-5.5', set: false, remember: false, spendLimit: DEFAULT_SPEND_LIMIT });
    for (const key of [first, second]) {
      expect(key.metadata()).toEqual({});
    }
    expect([has(one), has(two)]).toEqual([{ session: false, device: false }, { session: false, device: false }]);

    // A key with the vendor is that vendor's, and the same vendor keeps its key
    const OPENAI_KEY = 'sk-proj-backend-worker-test-key';
    await first.set({ vendor: 'xai', key: 'xai-test' });
    await first.set({ vendor: 'openai', key: OPENAI_KEY, model: 'gpt-5.4-mini' });
    await first.set({ vendor: 'openai', remember: true });
    expect(first.metadata()).toEqual({ [AI_KEY_METADATA]: OPENAI_KEY, [AI_VENDOR_METADATA]: 'openai', [AI_MODEL_METADATA]: 'gpt-5.4-mini', [AI_SPEND_LIMIT_METADATA]: String(DEFAULT_SPEND_LIMIT) });
  });

  it.each([true, false])('is dropped, not sent, by a tab that missed the switch to another vendor, with Remember %s', async (remember) => {
    const device = new Device();
    const one = device.tab();
    const first = open(one);
    await first.set({ key: KEY, remember });
    // The tab is discarded, so it hears nothing, and its session is kept for its reload
    first.close();
    const OPENAI_KEY = 'sk-proj-backend-worker-test-key';
    await open(device.tab()).set({ vendor: 'openai', key: OPENAI_KEY, model: 'gpt-5.5', remember });

    const reloaded = open(one);
    if (remember) {
      // The device's key, which is the new vendor's
      expect(reloaded.metadata()).toEqual({ [AI_KEY_METADATA]: OPENAI_KEY, [AI_VENDOR_METADATA]: 'openai', [AI_MODEL_METADATA]: 'gpt-5.5', [AI_SPEND_LIMIT_METADATA]: String(DEFAULT_SPEND_LIMIT) });
      await expect(reloaded.status()).resolves.toMatchObject({ vendor: 'openai', set: true });
    } else {
      expect(reloaded.metadata()).toEqual({});
      await expect(reloaded.status()).resolves.toMatchObject({ vendor: 'openai', set: false });
    }
    expect(has(one).session).toBe(false);
  });

  it("reads a key kept with no vendor beside it, from before keys kept their vendor, as Anthropic's", async () => {
    const tab = new Device().tab();
    tab.session.setItem(STORED, KEY);
    tab.local.setItem(STORED, KEY);
    const key = open(tab);
    expect(key.metadata()).toMatchObject({ [AI_KEY_METADATA]: KEY, [AI_VENDOR_METADATA]: 'anthropic' });

    // Under another vendor's settings, it's no key, and it's dropped from both
    tab.local.setItem('microquant.assistant.settings', JSON.stringify({ vendor: 'gemini', remember: true }));
    expect(key.metadata()).toEqual({});
    expect(has(tab)).toEqual({ session: false, device: false });
  });

  it('is dropped by every tab when the site\'s storage is cleared, and close() stops following the others', async () => {
    const device = new Device();
    const [one, two] = [device.tab(), device.tab()];
    const first = open(one);
    const second = open(two);
    await first.set({ key: KEY });
    await second.status();
    device.clear();
    await expect(second.status()).resolves.toMatchObject({ set: false });

    await first.set({ key: KEY });
    await second.status();
    second.close();
    await first.clear();
    expect(has(two).session).toBe(true);
  });

  it('is never in another item, and the settings are the defaults when they can\'t be read', async () => {
    const tab = new Device().tab();
    const key = open(tab);
    await key.set({ key: KEY, model: 'claude-test' });
    for (const store of [tab.session, tab.local]) {
      for (const [name, value] of store.items) {
        expect(value.includes(KEY), name).toBe(name === STORED);
      }
    }
    expect(JSON.parse(tab.local.getItem('microquant.assistant.settings')!)).toEqual({ vendor: 'anthropic', model: 'claude-test', remember: true });

    tab.local.setItem('microquant.assistant.settings', '{not json');
    await expect(key.status()).resolves.toEqual({ vendor: 'anthropic', model: 'claude-opus-5-5', set: true, remember: true, spendLimit: DEFAULT_SPEND_LIMIT });
    tab.local.setItem('microquant.assistant.settings', JSON.stringify({ vendor: 'nobody', model: 3, remember: 'yes' }));
    await expect(key.status()).resolves.toEqual({ vendor: 'anthropic', model: 'claude-opus-5-5', set: true, remember: true, spendLimit: DEFAULT_SPEND_LIMIT });
  });

  it('keeps the source and the credits\' model chosen, which no key needs, and clears the model with null', async () => {
    const tab = new Device().tab();
    const key = open(tab);
    await expect(key.status()).resolves.toEqual({ vendor: 'anthropic', model: 'claude-opus-5-5', set: false, remember: true, spendLimit: DEFAULT_SPEND_LIMIT });
    expect(key.choice()).toEqual({});

    await expect(key.set({ source: 'credits', creditsModel: 'claude-haiku-5-5' })).resolves.toEqual({
      vendor: 'anthropic', model: 'claude-opus-5-5', set: false, remember: true, spendLimit: DEFAULT_SPEND_LIMIT, source: 'credits', creditsModel: 'claude-haiku-5-5',
    });
    expect(key.choice()).toEqual({ source: 'credits', creditsModel: 'claude-haiku-5-5' });
    // A new tab reads them, and a change to the key keeps them
    const other = open(tab);
    await other.set({ key: KEY, model: 'claude-sonnet-5-5' });
    expect(other.choice()).toEqual({ source: 'credits', creditsModel: 'claude-haiku-5-5' });
    expect(key.metadata()).toMatchObject({ [AI_MODEL_METADATA]: 'claude-sonnet-5-5' });

    await key.set({ source: 'key', creditsModel: null });
    expect(key.choice()).toEqual({ source: 'key' });
    await expect(failure(key.set({ creditsModel: ' ' }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(failure(key.set({ source: 'mcp' as 'key' }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    tab.local.setItem('microquant.assistant.settings', JSON.stringify({ vendor: 'anthropic', source: 'nobody', creditsModel: 3 }));
    expect(key.choice()).toEqual({});
  });

  it("uses the window's sessionStorage and localStorage by default, and refuses to keep a key when the browser blocks them", async () => {
    vi.stubGlobal('sessionStorage', new MemoryStorage());
    vi.stubGlobal('localStorage', new MemoryStorage());
    const key = open();
    await key.set({ key: KEY });
    expect((globalThis.sessionStorage as unknown as MemoryStorage).getItem(STORED)).toBe(KEY);
    expect((globalThis.localStorage as unknown as MemoryStorage).getItem(STORED)).toBe(KEY);

    vi.unstubAllGlobals();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get: () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });
    try {
      const blocked = open();
      await expect(blocked.status()).resolves.toMatchObject({ set: false });
      expect(blocked.metadata()).toEqual({});
      const reason = await blocked.set({ key: KEY }).then(() => expect.unreachable('set should have failed'), (e: unknown) => e);
      await expect(statusOfRejection(reason)).resolves.toMatchObject({ code: Code.FAILED_PRECONDITION });
      await expect(blocked.clear()).resolves.toBeUndefined();
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});
