// AI apps on the internet, against a fake hosted relay: their settings, under keys of their own;
// the tab's connection to the hosted relay, which makes the tab's key the first time they're on,
// says hello with it, runs the calls, tries again when another tab has the key or the relay can't
// be reached, makes a new key when the relay doesn't take it, and drops when they're off; the key's
// form; and the build's relay origin, which may only be the hosted one, the local relay's for tests,
// or off.
import { hostedRelayUrl, isRelayKey, RELAY_SUBPROTOCOL, RelayClose, type CallMessage } from '@microquant/contracts/mcp-relay';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newRelayKey, relayConnection, type RelayConnection, type RelayResult } from '../src/local-ai/relay-connection.ts';
import { REMOTE_AI_KEYS, remoteAiStore, type LocalAiStore } from '../src/local-ai/settings.ts';
import { relayOrigin } from '../vite/relay.ts';
import { fakeOpen, memoryStorage, type FakeSocket } from './fake-relay.ts';

const URL_OF_RELAY = hostedRelayUrl('https://relay.dagboard.ai');
const KEY = 'K'.repeat(43);

let sockets: FakeSocket[];
let storage: ReturnType<typeof memoryStorage>;
let store: LocalAiStore;
let connection: RelayConnection | undefined;
let keys: string[];
let run: ReturnType<typeof vi.fn<(call: CallMessage, signal: AbortSignal) => Promise<RelayResult>>>;

const latest = () => sockets.at(-1)!;

function connect(settings: { on?: boolean; token?: string } = {}): RelayConnection {
  store.set(settings);
  connection = relayConnection({
    settings: store,
    hosted: { url: URL_OF_RELAY, newKey: () => keys.shift()! },
    run,
    open: fakeOpen(sockets),
  });
  return connection;
}

beforeEach(() => {
  sockets = [];
  storage = memoryStorage();
  store = remoteAiStore(storage, undefined);
  keys = [KEY, 'L'.repeat(43)];
  run = vi.fn(async ({ name }: CallMessage) => ({ text: `${name} output`, isError: false }));
});

afterEach(() => {
  connection?.close();
  connection = undefined;
  vi.useRealTimers();
});

describe('the settings of AI apps on the internet', () => {
  it("are off by default, and kept under their own keys, apart from the local AI apps'", () => {
    expect(store.read()).toEqual({ on: false });
    store.set({ on: true, token: KEY });
    expect(Object.fromEntries(storage.kept)).toEqual({ [REMOTE_AI_KEYS.on]: 'on', [REMOTE_AI_KEYS.token]: KEY });
    expect(REMOTE_AI_KEYS.on).not.toBe('microquant.localAi');
  });
});

describe('the connection to the hosted relay', () => {
  it('connects to nothing while they are off', () => {
    const relay = connect();
    expect(relay.state()).toEqual({ state: 'off' });
    expect(sockets).toEqual([]);
    expect(store.read().token).toBeUndefined();
  });

  it('makes the key the first time they are on, says hello with it to the hosted relay, and runs the calls', async () => {
    const relay = connect({ on: true });
    expect(store.read().token).toBe(KEY);
    expect(latest()).toMatchObject({ url: 'wss://relay.dagboard.ai/relay', protocol: RELAY_SUBPROTOCOL });
    expect(relay.state()).toEqual({ state: 'connecting', pairing: false });
    latest().accept();
    expect(latest().sent).toEqual([{ type: 'hello', token: KEY }]);
    latest().receive({ type: 'ready' });
    expect(relay.state()).toEqual({ state: 'connected' });

    latest().receive({ type: 'call', id: 'r1', name: 'list_dagboards', arguments: {}, confirm: false, readOnly: true });
    await vi.waitFor(() => expect(latest().sent).toHaveLength(2));
    expect(latest().sent[1]).toEqual({ type: 'result', id: 'r1', text: 'list_dagboards output', isError: false });
    expect(sockets).toHaveLength(1);
  });

  it('keeps the key it has, and a new one in the settings reconnects with it', () => {
    connect({ on: true, token: KEY });
    latest().accept();
    expect(latest().sent).toEqual([{ type: 'hello', token: KEY }]);
    latest().receive({ type: 'ready' });
    store.set({ token: null });
    store.set({ token: 'M'.repeat(43) });
    latest().accept();
    expect(latest().sent).toEqual([{ type: 'hello', token: 'M'.repeat(43) }]);
  });

  it('tries again with backoff when another tab has the key, the relay is full or it cannot be reached', () => {
    vi.useFakeTimers();
    const relay = connect({ on: true, token: KEY });
    latest().drop(RelayClose.BUSY);
    expect(relay.state()).toEqual({ state: 'waiting', busy: true, retryMs: 1000 });
    vi.advanceTimersByTime(1000);
    expect(sockets).toHaveLength(2);
    latest().drop(RelayClose.FULL);
    expect(relay.state()).toEqual({ state: 'waiting', busy: false, retryMs: 2000 });
    vi.advanceTimersByTime(2000);
    latest().drop(1006);
    expect(relay.state()).toEqual({ state: 'waiting', busy: false, retryMs: 4000 });
    expect(store.read().token).toBe(KEY);
  });

  it("makes a new key when the relay doesn't take the one it has", () => {
    connect({ on: true, token: 'not-a-key' });
    latest().drop(RelayClose.UNPAIRED);
    expect(store.read().token).toBe(KEY);
    latest().accept();
    expect(latest().sent).toEqual([{ type: 'hello', token: KEY }]);
  });

  it('drops when they are turned off, keeping the key, so the URL stays the same', () => {
    const relay = connect({ on: true, token: KEY });
    latest().accept();
    latest().receive({ type: 'ready' });
    store.set({ on: false });
    expect(latest().closed).toBe(1000);
    expect(relay.state()).toEqual({ state: 'off' });
    expect(store.read().token).toBe(KEY);
  });
});

describe('the key', () => {
  it('is 32 random bytes in base64url, which the relay takes, and new each time', () => {
    const made = new Set(Array.from({ length: 50 }, newRelayKey));
    expect(made.size).toBe(50);
    for (const key of made) {
      expect(isRelayKey(key), key).toBe(true);
    }
  });
});

describe("the build's relay", () => {
  it('is relay.dagboard.ai by default, the local relay for tests, or none', () => {
    expect(relayOrigin({})).toBe('https://relay.dagboard.ai');
    expect(relayOrigin({ APP_RELAY: 'http://127.0.0.1:8787/' })).toBe('http://127.0.0.1:8787');
    expect(relayOrigin({ APP_RELAY: 'off' })).toBeNull();
  });

  it("refuses an origin the page's CSP doesn't name", () => {
    for (const other of ['https://relay.example', 'http://127.0.0.1:9000', 'wss://relay.dagboard.ai', 'nonsense']) {
      expect(() => relayOrigin({ APP_RELAY: other }), other).toThrow(/APP_RELAY/);
    }
  });
});
