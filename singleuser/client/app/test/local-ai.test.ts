// Local AI apps: the settings, off by default, which another tab's change reaches, and the tab's
// connection to the relay, against a fake WebSocket: none while the setting is off; always on port
// 8787, whatever port an earlier version kept; the pairing code the first time, then the token;
// the calls, each answered once, and none that the server cancelled; a wrong code, or a token the
// server no longer knows, asks for the code again; a server that isn't there, or that another tab
// has, is tried again with backoff; and turning the setting off drops the connection and its calls.
import { RELAY_SUBPROTOCOL, RelayClose, type CallMessage } from '@microquant/contracts/mcp-relay';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { relayConnection, type RelayConnection, type RelayResult } from '../src/local-ai/relay-connection.ts';
import { LOCAL_AI_KEYS, localAiStore, type LocalAiStore } from '../src/local-ai/settings.ts';
import { fakeOpen, memoryStorage, type FakeSocket } from './fake-relay.ts';

/** A window's events, which a test sends as another tab's. */
function fakeEvents() {
  const listeners = new Set<EventListener>();
  return {
    listeners,
    addEventListener: (_: string, listener: EventListener) => void listeners.add(listener),
    removeEventListener: (_: string, listener: EventListener) => void listeners.delete(listener),
    fire: (key: string | null) => listeners.forEach((listener) => listener({ key } as StorageEvent)),
  } as unknown as Window & { listeners: Set<EventListener>; fire(key: string | null): void };
}

describe('the settings', () => {
  it('are off and unpaired by default, and keep what the user sets in this browser', () => {
    const storage = memoryStorage();
    const store = localAiStore(storage, fakeEvents());
    expect(store.read()).toEqual({ on: false });
    expect(store.read()).toBe(store.read());

    store.set({ on: true, token: 't1' });
    expect(store.read()).toEqual({ on: true, token: 't1' });
    expect(Object.fromEntries(storage.kept)).toEqual({ [LOCAL_AI_KEYS.on]: 'on', [LOCAL_AI_KEYS.token]: 't1' });

    store.set({ on: false, token: null });
    expect(store.read()).toEqual({ on: false });
    expect(storage.kept.size).toBe(0);
  });

  it("tell their listeners of a change here and in another tab, and keep them for the page when storage refuses", () => {
    const events = fakeEvents();
    const storage = memoryStorage();
    const store = localAiStore(storage, events);
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    store.set({ on: true });
    storage.kept.set(LOCAL_AI_KEYS.token, 't2');
    events.fire(LOCAL_AI_KEYS.token);
    events.fire('microquant.errorReports');
    expect(listener).toHaveBeenCalledTimes(2);
    expect(store.read().token).toBe('t2');
    stop();
    expect(events.listeners.size).toBe(0);

    const refusing = localAiStore(
      { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => {} },
      fakeEvents(),
    );
    refusing.set({ on: true, token: 't' });
    expect(refusing.read()).toEqual({ on: true, token: 't' });
  });
});

const call = (id: string, name = 'list_dagboards', confirm = false): CallMessage => ({ type: 'call', id, name, arguments: {}, confirm, readOnly: !confirm });

let sockets: FakeSocket[];
let store: LocalAiStore;
let connection: RelayConnection | undefined;
let run: ReturnType<typeof vi.fn<(call: CallMessage, signal: AbortSignal) => Promise<RelayResult>>>;

const latest = () => sockets.at(-1)!;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function connect(settings: { on?: boolean; token?: string } = {}): RelayConnection {
  store.set(settings);
  connection = relayConnection({
    settings: store,
    run,
    open: fakeOpen(sockets),
  });
  return connection;
}

beforeEach(() => {
  sockets = [];
  store = localAiStore(memoryStorage(), fakeEvents());
  run = vi.fn(async ({ name }: CallMessage) => ({ text: `${name} output`, isError: false }));
});

afterEach(() => {
  connection?.close();
  connection = undefined;
  vi.useRealTimers();
});

describe('the connection', () => {
  it('connects to nothing while the setting is off, and asks for the code once it is on, the first time', () => {
    const relay = connect();
    expect(relay.state()).toEqual({ state: 'off' });
    relay.pair('7K2Q-M9XD');
    expect(sockets).toEqual([]);

    store.set({ on: true });
    expect(relay.state()).toEqual({ state: 'unpaired' });
    expect(sockets).toEqual([]);
  });

  it("pairs with the server's code, only on the loopback relay with its subprotocol, and keeps the token", () => {
    const relay = connect({ on: true });
    const listener = vi.fn();
    relay.subscribe(listener);
    relay.pair('  7k2q-m9xd ');
    expect(relay.state()).toEqual({ state: 'connecting', pairing: true });
    expect(latest()).toMatchObject({ url: 'ws://127.0.0.1:8787/relay', protocol: RELAY_SUBPROTOCOL });
    latest().accept();
    expect(latest().sent).toEqual([{ type: 'pair', code: '7k2q-m9xd' }]);
    latest().receive({ type: 'paired', token: 'secret-token' });
    expect(relay.state()).toEqual({ state: 'connected' });
    expect(store.read().token).toBe('secret-token');
    // The token's change doesn't reconnect
    expect(sockets).toHaveLength(1);
    expect(listener).toHaveBeenCalled();
  });

  it('says hello with the token on port 8787, whatever port an earlier version kept, and is connected once the server is ready', () => {
    const storage = memoryStorage();
    storage.kept.set('microquant.localAi.port', '9000');
    store = localAiStore(storage, fakeEvents());
    const relay = connect({ on: true, token: 'secret-token' });
    expect(latest().url).toBe('ws://127.0.0.1:8787/relay');
    latest().accept();
    expect(latest().sent).toEqual([{ type: 'hello', token: 'secret-token' }]);
    latest().receive({ type: 'ready' });
    expect(relay.state()).toEqual({ state: 'connected' });
  });

  it('runs each call, and answers it once with what the model gets', async () => {
    run.mockImplementationOnce(async () => {
      throw new Error('no monoserver');
    });
    connect({ on: true, token: 't' });
    latest().accept();
    // Before ready, none runs
    latest().receive(call('c0'));
    latest().receive({ type: 'ready' });
    latest().receive(call('c1', 'compute_dag'));
    latest().receive(call('c2', 'save_dagboard', true));
    latest().receive(call('c2', 'save_dagboard', true));
    await flush();
    expect(run.mock.calls.map(([{ id, confirm }]) => [id, confirm])).toEqual([['c1', false], ['c2', true]]);
    expect(latest().sent.slice(1)).toEqual([
      { type: 'result', id: 'c1', text: 'compute_dag failed: no monoserver', isError: true },
      { type: 'result', id: 'c2', text: 'save_dagboard output', isError: false },
    ]);
  });

  it('stops a call the server cancels, and answers nothing for it', async () => {
    let finish!: () => void;
    run.mockImplementationOnce(async (_, signal) => {
      await new Promise<void>((resolve) => (finish = resolve));
      return { text: signal.aborted ? 'stopped' : 'ran', isError: false };
    });
    connect({ on: true, token: 't' });
    latest().accept();
    latest().receive({ type: 'ready' });
    latest().receive(call('c1', 'save_dagboard', true));
    const [[, signal]] = run.mock.calls;
    latest().receive({ type: 'cancel', id: 'c1', reason: 'timeout' });
    expect(signal!.aborted).toBe(true);
    // With the server's reason, which the panel says
    expect(signal!.reason).toBe('timeout');
    finish();
    await flush();
    expect(latest().sent).toEqual([{ type: 'hello', token: 't' }]);
  });

  it('stops the calls that run when the connection drops, saying so', async () => {
    run.mockImplementationOnce(async () => new Promise<RelayResult>(() => undefined));
    connect({ on: true, token: 't' });
    latest().accept();
    latest().receive({ type: 'ready' });
    latest().receive(call('c1', 'save_dagboard', true));
    const [[, signal]] = run.mock.calls;
    latest().drop(1006);
    expect(signal!.aborted).toBe(true);
    expect(signal!.reason).toBe('disconnected');
  });

  it('asks for the code again after a wrong one, and after the server forgets the token', () => {
    const relay = connect({ on: true });
    relay.pair('WRONG');
    latest().accept();
    latest().drop(RelayClose.BAD_CODE);
    expect(relay.state()).toEqual({ state: 'unpaired', problem: "That isn't the server's pairing code: enter the code it printed last." });

    store.set({ token: 'old' });
    expect(relay.state()).toEqual({ state: 'connecting', pairing: false });
    latest().accept();
    latest().drop(RelayClose.UNPAIRED);
    expect(relay.state()).toMatchObject({ state: 'unpaired', problem: expect.stringContaining('paired again') });
    expect(store.read().token).toBeUndefined();
    expect(sockets).toHaveLength(2);
  });

  it("says why pairing failed when the server isn't there, or another tab has it, without trying again", () => {
    vi.useFakeTimers();
    const relay = connect({ on: true });
    relay.pair('7K2Q-M9XD');
    latest().drop(1006);
    expect(relay.state()).toMatchObject({ state: 'unpaired', problem: expect.stringContaining("didn't answer on port 8787") });
    relay.pair('7K2Q-M9XD');
    latest().accept();
    latest().drop(RelayClose.BUSY);
    expect(relay.state()).toMatchObject({ state: 'unpaired', problem: expect.stringContaining('Another dagboard.ai tab') });
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(2);
  });

  it("tries a server that isn't there again, waiting twice as long each time up to 30 seconds, and from the start once connected", () => {
    vi.useFakeTimers();
    const relay = connect({ on: true, token: 't' });
    const waits: number[] = [];
    for (let n = 0; n < 7; n++) {
      latest().drop(1006);
      const state = relay.state();
      waits.push(state.state === 'waiting' ? state.retryMs : -1);
      vi.advanceTimersByTime(waits.at(-1)! - 1);
      expect(sockets).toHaveLength(n + 1);
      vi.advanceTimersByTime(1);
    }
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);

    latest().accept();
    latest().receive({ type: 'ready' });
    latest().drop(1001);
    expect(relay.state()).toEqual({ state: 'waiting', busy: false, retryMs: 1_000 });
    vi.advanceTimersByTime(1_000);
    latest().accept();
    expect(latest().sent).toEqual([{ type: 'hello', token: 't' }]);
  });

  it('tries again while another tab has the server', () => {
    vi.useFakeTimers();
    const relay = connect({ on: true, token: 't' });
    latest().accept();
    latest().drop(RelayClose.BUSY);
    expect(relay.state()).toEqual({ state: 'waiting', busy: true, retryMs: 1_000 });
    vi.advanceTimersByTime(1_000);
    expect(sockets).toHaveLength(2);
  });

  it('keeps trying again after pairing, with the token, when the connection drops', () => {
    vi.useFakeTimers();
    const relay = connect({ on: true });
    relay.pair('7K2Q-M9XD');
    latest().accept();
    latest().receive({ type: 'paired', token: 'new' });
    latest().drop(1006);
    expect(relay.state()).toMatchObject({ state: 'waiting' });
    vi.advanceTimersByTime(1_000);
    latest().accept();
    expect(latest().sent).toEqual([{ type: 'hello', token: 'new' }]);
  });

  it('drops the connection, and stops its calls, once the setting is off, and connects again once it is on', async () => {
    vi.useFakeTimers();
    run.mockImplementation((_, signal) => new Promise((resolve) => signal.addEventListener('abort', () => resolve({ text: 'stopped', isError: true }))));
    const relay = connect({ on: true, token: 't' });
    const first = latest();
    first.accept();
    first.receive({ type: 'ready' });
    first.receive(call('c1'));
    const [[, signal]] = run.mock.calls;

    store.set({ on: false });
    expect(relay.state()).toEqual({ state: 'off' });
    expect(first.closed).toBe(1000);
    expect(signal!.aborted).toBe(true);
    // Its close, which the browser reports after, changes nothing
    first.drop(1000);
    expect(relay.state()).toEqual({ state: 'off' });
    await vi.runAllTimersAsync();
    expect(first.sent).toEqual([{ type: 'hello', token: 't' }]);
    expect(sockets).toHaveLength(1);

    store.set({ on: true });
    expect(sockets).toHaveLength(2);
    expect(latest().url).toBe('ws://127.0.0.1:8787/relay');

    // A wait for the server ends with the setting too
    latest().drop(1006);
    store.set({ on: false });
    await vi.runAllTimersAsync();
    expect(sockets).toHaveLength(2);
  });

  it("waits for the server when the browser won't open the socket", () => {
    vi.useFakeTimers();
    store.set({ on: true, token: 't' });
    connection = relayConnection({
      settings: store,
      run,
      open: () => {
        throw new DOMException('refused', 'SecurityError');
      },
    });
    expect(connection.state()).toEqual({ state: 'waiting', busy: false, retryMs: 1_000 });
  });
});
