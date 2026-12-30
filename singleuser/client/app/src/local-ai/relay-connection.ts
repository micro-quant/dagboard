// The tab's connection to the relay of dagboard.ai's MCP server on the user's computer,
// at ws://127.0.0.1:8787/relay (@microquant/contracts/mcp-relay), only while the user
// lets local AI apps use the workspace (settings.ts). A page can't listen on a port, so the tab
// connects out to the server, which passes it the AI app's tool calls. The port is always
// DEFAULT_RELAY_PORT, the one the page's CSP names (vite/headers.ts): a ws: source there also
// lets WebKit's page call http: and https: on its host and port, so a source for any port would
// let the page reach every server on 127.0.0.1.
//
// The first time, the user enters the pairing code the server printed: the tab connects, sends it
// once, and keeps the token the server gives back. After that it says hello with the token each
// time it connects. Each call runs with `run`, and its result goes back to the server once, unless
// the server cancelled it, which aborts it. A server that's not running, or that another tab
// uses, is tried again with backoff, from 1 second up to 30, while the setting stays on. A wrong
// code, or a token the server no longer knows, asks for the code again. Turning the setting off
// drops the connection, and with it the calls that run.
//
// The same connection goes to dagboard.ai's hosted relay instead (`hosted`), for AI apps on the
// internet, such as Claude on the web and on the phone: there's no pairing, since the tab makes
// its own key, 32 random bytes that it keeps in the settings in place of the token, the first time
// they're on, and says hello with it. The key names the MCP URL the user adds in their AI app
// (hostedMcpUrl). A relay that doesn't take the key, which no tab makes, gets a new one.
import { t } from '@microquant/model/core/i18n/locale';
import {
  DEFAULT_RELAY_PORT, readServerMessage, RELAY_SUBPROTOCOL, RelayClose, relayUrl, type CallMessage, type TabMessage,
} from '@microquant/contracts/mcp-relay';
import { useSyncExternalStore } from 'react';
import { messageOf } from '../errors.ts';
import type { LocalAiStore } from './settings.ts';

/** Where the connection is. */
export type RelayState =
  /** The setting is off. */
  | { state: 'off' }
  /** The tab needs the server's pairing code, with why the last try failed, if it did. */
  | { state: 'unpaired'; problem?: string }
  | { state: 'connecting'; pairing: boolean }
  /** An AI app's server has the tab, and passes it the calls. */
  | { state: 'connected' }
  /** The server isn't there, or another tab has it (`busy`): the tab tries again in `retryMs`. */
  | { state: 'waiting'; busy: boolean; retryMs: number };

/** What the model gets of a call. */
export interface RelayResult {
  text: string;
  isError: boolean;
}

/** The little of a WebSocket the connection uses. */
export type RelaySocket = Pick<WebSocket, 'send' | 'close' | 'onopen' | 'onmessage' | 'onclose'>;

export interface Timers {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
}

/** The hosted relay, which the tab reaches at `url` with a key of its own. */
export interface HostedRelayTarget {
  /** The tab's WebSocket URL there (hostedRelayUrl). */
  url: string;
  /** Makes a new key. Default: newRelayKey. */
  newKey?: () => string;
}

/** A new key for the hosted relay: 32 random bytes, in base64url without padding. */
export function newRelayKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export interface RelayConnectionOptions {
  settings: LocalAiStore;
  /** The hosted relay, in place of the MCP server on the user's computer. Default: none. */
  hosted?: HostedRelayTarget;
  /**
   * Runs a call on the workspace, and resolves with what the model gets. `signal` aborts once the
   * server cancels it, with the cancel's reason, `cancelled` or `timeout`, or once the connection
   * drops, with `disconnected`.
   */
  run(call: CallMessage, signal: AbortSignal): Promise<RelayResult>;
  /** Opens a WebSocket to `url` with the subprotocol. Default: the window's WebSocket. */
  open?: (url: string, protocol: string) => RelaySocket;
  timers?: Timers;
  /** The first wait before trying again, in ms, which doubles each try up to `maxMs`. Default: 1 and 30 seconds. */
  backoff?: { firstMs?: number; maxMs?: number };
}

export interface RelayConnection {
  state(): RelayState;
  /** Calls `listener` after each change of state. Returns what stops it. */
  subscribe(listener: () => void): () => void;
  /** Pairs the tab with the server's one-time `code`, while the tab is unpaired. */
  pair(code: string): void;
  /** Drops the connection for good, and follows the settings no more. */
  close(): void;
}

/** What the tab says when it closes the connection itself. */
const CLOSED_HERE = 1000;

const windowSocket = (url: string, protocol: string): RelaySocket => new WebSocket(url, protocol);

const send = (to: RelaySocket, message: TabMessage) => to.send(JSON.stringify(message));

export function relayConnection(options: RelayConnectionOptions): RelayConnection {
  const tab = new RelayTab(options);
  const unfollow = options.settings.subscribe(() => tab.follow());
  tab.follow();
  return {
    state: () => tab.state(),
    subscribe: (listener) => tab.subscribe(listener),
    pair: (code) => tab.pair(code),
    close() {
      unfollow();
      tab.close();
    },
  };
}

// The tab's side of the connection: its state, its socket or the timer of its next try, and the
// calls that run on it
class RelayTab {
  private current: RelayState = { state: 'off' };
  private readonly listeners = new Set<() => void>();
  private socket: RelaySocket | undefined;
  private retry: unknown;
  private tries = 0;
  // Whether the socket pairs the tab with a code, until the server has paired it: a connection
  // that drops after that tries again with the token
  private pairing = false;
  // The token the socket, or the next try, says hello with: a new key for the hosted relay connects again
  private helloWith: string | undefined;
  private readonly running = new Map<string, AbortController>();
  private readonly settings: LocalAiStore;
  private readonly run: RelayConnectionOptions['run'];
  private readonly open: (url: string, protocol: string) => RelaySocket;
  private readonly timers: Timers;
  private readonly firstMs: number;
  private readonly maxMs: number;
  private readonly hosted: Required<HostedRelayTarget> | undefined;

  constructor({ settings, hosted, run, open = windowSocket, timers = globalThis, backoff: { firstMs = 1_000, maxMs = 30_000 } = {} }: RelayConnectionOptions) {
    this.settings = settings;
    this.hosted = hosted === undefined ? undefined : { url: hosted.url, newKey: hosted.newKey ?? newRelayKey };
    this.run = run;
    this.open = open;
    this.timers = timers;
    this.firstMs = firstMs;
    this.maxMs = maxMs;
  }

  state(): RelayState {
    return this.current;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  pair(code: string): void {
    const trimmed = code.trim();
    if (this.settings.read().on && trimmed !== '' && (this.current.state === 'unpaired' || this.current.state === 'waiting')) {
      this.tries = 0;
      this.connect(trimmed);
    }
  }

  close(): void {
    this.drop();
    this.set({ state: 'off' });
  }

  /** Follows the settings: off drops the connection, and on connects with the token, or asks for the code. */
  follow(): void {
    const { on, token } = this.settings.read();
    if (!on) {
      if (this.current.state !== 'off') {
        this.drop();
        this.tries = 0;
        this.set({ state: 'off' });
      }
      return;
    }
    if (token === undefined && this.hosted !== undefined) {
      // The change follows again, and connects with the key
      return this.settings.set({ token: this.hosted.newKey() });
    }
    if (this.hosted !== undefined && (this.socket !== undefined || this.retry !== undefined) && this.helloWith !== token) {
      // A new key: the old URL ends with the connection
      this.tries = 0;
      return this.connect();
    }
    if (this.socket !== undefined || this.retry !== undefined) {
      return;
    }
    if (token === undefined) {
      if (this.current.state !== 'unpaired') {
        this.unpaired();
      }
      return;
    }
    this.tries = 0;
    this.connect();
  }

  private set(next: RelayState): void {
    this.current = next;
    this.listeners.forEach((listener) => listener());
  }

  private stopCalls(): void {
    this.running.forEach((controller) => controller.abort('disconnected'));
    this.running.clear();
  }

  // Drops the socket and the next try, and the calls that run
  private drop(): void {
    if (this.retry !== undefined) {
      this.timers.clearTimeout(this.retry);
      this.retry = undefined;
    }
    const dropped = this.socket;
    this.socket = undefined;
    this.stopCalls();
    dropped?.close(CLOSED_HERE, 'Local AI apps are off in this tab');
  }

  private unpaired(problem?: string): void {
    this.drop();
    this.set(problem === undefined ? { state: 'unpaired' } : { state: 'unpaired', problem });
  }

  private tryAgain(busy: boolean): void {
    const retryMs = Math.min(this.maxMs, this.firstMs * 2 ** this.tries);
    this.tries += 1;
    this.retry = this.timers.setTimeout(() => {
      this.retry = undefined;
      this.connect();
    }, retryMs);
    this.set({ state: 'waiting', busy, retryMs });
  }

  // Connects, and pairs with `code` or says hello with the kept token
  private connect(code?: string): void {
    this.drop();
    const { token } = this.settings.read();
    if (code === undefined && token === undefined) {
      return this.unpaired();
    }
    this.helloWith = token;
    let opened: RelaySocket;
    try {
      opened = this.open(this.hosted?.url ?? relayUrl(DEFAULT_RELAY_PORT), RELAY_SUBPROTOCOL);
    } catch (error) {
      // Such as a browser that refuses it outright
      return code === undefined ? this.tryAgain(false) : this.unpaired(t("The tab can't reach dagboard.ai's MCP server: {error}", { error: messageOf(error) }));
    }
    this.socket = opened;
    this.pairing = code !== undefined;
    this.set({ state: 'connecting', pairing: this.pairing });
    opened.onopen = () => {
      if (this.socket === opened) {
        send(opened, code !== undefined ? { type: 'pair', code } : { type: 'hello', token: token! });
      }
    };
    opened.onmessage = ({ data }) => this.heard(opened, data);
    opened.onclose = ({ code: closed }) => this.closed(opened, closed);
  }

  // A message from the server on `opened`: the tab is paired or ready, a call to run, or a call's cancel
  private heard(opened: RelaySocket, data: unknown): void {
    const message = this.socket === opened && typeof data === 'string' ? readServerMessage(data) : undefined;
    switch (message?.type) {
      case 'paired':
        this.pairing = false;
        this.tries = 0;
        this.set({ state: 'connected' });
        // After the state, so the settings' change finds the tab connected
        this.settings.set({ token: message.token });
        return;
      case 'ready':
        this.tries = 0;
        this.set({ state: 'connected' });
        return;
      case 'call':
        if (this.current.state === 'connected') {
          this.call(opened, message);
        }
        return;
      case 'cancel':
        this.running.get(message.id)?.abort(message.reason);
        this.running.delete(message.id);
        return;
      case undefined:
        // A message for a socket since replaced, or not one the relay sends
        return;
    }
  }

  // `opened` closed: a pairing the server ended or a wrong code asks for the code again, a
  // paired connection tries again, and a pairing that didn't connect says why
  private closed(opened: RelaySocket, closed: number): void {
    if (this.socket !== opened) {
      return;
    }
    this.socket = undefined;
    this.stopCalls();
    if (closed === RelayClose.UNPAIRED && this.hosted !== undefined) {
      // A key the relay doesn't take: the change follows again, with a new one
      return this.settings.set({ token: null });
    }
    if (closed === RelayClose.UNPAIRED) {
      this.settings.set({ token: null });
      return this.unpaired(t("dagboard.ai's MCP server has been paired again since, maybe with another browser: enter the code it printed last."));
    }
    if (closed === RelayClose.BAD_CODE) {
      return this.unpaired(t("That isn't the server's pairing code: enter the code it printed last."));
    }
    if (!this.pairing) {
      return this.tryAgain(closed === RelayClose.BUSY);
    }
    this.unpaired(
      closed === RelayClose.BUSY
        ? t('Another dagboard.ai tab is connected to the server: disconnect it there first.')
        : t("dagboard.ai's MCP server didn't answer on port {port}: check that your AI app has started it, and that your browser lets this site reach apps on your device.", { port: String(DEFAULT_RELAY_PORT) }),
    );
  }

  // Runs a call the server passed on `to`, once, and sends its result back on it, unless the
  // server cancelled it or the connection dropped
  private call(to: RelaySocket, message: CallMessage): void {
    if (this.running.has(message.id)) {
      return;
    }
    const controller = new AbortController();
    this.running.set(message.id, controller);
    void this.run(message, controller.signal)
      .catch((error: unknown): RelayResult => ({ text: `${message.name} failed: ${messageOf(error)}`, isError: true }))
      .then(({ text, isError }) => {
        if (this.running.get(message.id) !== controller) {
          // Cancelled, or the connection dropped
          return;
        }
        this.running.delete(message.id);
        if (this.socket === to) {
          send(to, { type: 'result', id: message.id, text, isError });
        }
      });
  }
}

// One state, the same each time it's read, as React's external stores need
const OFF: RelayState = { state: 'off' };

/** A connection that's off and stays off, for one a page hasn't started or a build doesn't have. */
export const IDLE_CONNECTION: RelayConnection = {
  state: () => OFF,
  subscribe: () => () => undefined,
  pair: () => undefined,
  close: () => undefined,
};

/** The connection's state, which renders again when it changes. */
export function useRelayState(connection: RelayConnection): RelayState {
  return useSyncExternalStore(connection.subscribe, connection.state);
}
