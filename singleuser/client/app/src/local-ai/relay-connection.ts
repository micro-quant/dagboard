// The tab's connection to the relay of dagboard.ai's MCP server on the user's computer,
// at ws://127.0.0.1:<port>/relay (@microquant/contracts/mcp-relay), only while the user
// lets local AI apps use the workspace (settings.ts). A page can't listen on a port, so the tab
// connects out to the server, which passes it the AI app's tool calls.
//
// The first time, the user enters the pairing code the server printed: the tab connects, sends it
// once, and keeps the token the server gives back. After that it says hello with the token each
// time it connects. Each call runs with `run`, and its result goes back to the server once, unless
// the server cancelled it, which aborts it. A server that's not running, or that another tab
// uses, is tried again with backoff, from 1 second up to 30, while the setting stays on. A wrong
// code, or a token the server no longer knows, asks for the code again. Turning the setting off,
// or changing the port, drops the connection, and with it the calls that run.
import { t } from '@microquant/model/core/i18n/locale';
import {
  readServerMessage, RELAY_SUBPROTOCOL, RelayClose, relayUrl, type CallMessage, type TabMessage,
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

export interface RelayConnectionOptions {
  settings: LocalAiStore;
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

export function relayConnection({
  settings, run, open = windowSocket, timers = globalThis, backoff: { firstMs = 1_000, maxMs = 30_000 } = {},
}: RelayConnectionOptions): RelayConnection {
  let current: RelayState = { state: 'off' };
  const listeners = new Set<() => void>();
  let socket: RelaySocket | undefined;
  let retry: unknown;
  // The port of the socket, or of the next try
  let target: number | undefined;
  let tries = 0;
  const running = new Map<string, AbortController>();

  const set = (next: RelayState) => {
    current = next;
    listeners.forEach((listener) => listener());
  };

  const stopCalls = () => {
    running.forEach((controller) => controller.abort('disconnected'));
    running.clear();
  };

  // Drops the socket and the next try, and the calls that run
  const drop = () => {
    if (retry !== undefined) {
      timers.clearTimeout(retry);
      retry = undefined;
    }
    const dropped = socket;
    socket = undefined;
    target = undefined;
    stopCalls();
    dropped?.close(CLOSED_HERE, 'Local AI apps are off in this tab');
  };

  const unpaired = (problem?: string) => {
    drop();
    set(problem === undefined ? { state: 'unpaired' } : { state: 'unpaired', problem });
  };

  const tryAgain = (busy: boolean) => {
    const retryMs = Math.min(maxMs, firstMs * 2 ** tries);
    tries += 1;
    target = settings.read().port;
    retry = timers.setTimeout(() => {
      retry = undefined;
      connect();
    }, retryMs);
    set({ state: 'waiting', busy, retryMs });
  };

  const send = (to: RelaySocket, message: TabMessage) => to.send(JSON.stringify(message));

  const call = (to: RelaySocket, message: CallMessage) => {
    if (running.has(message.id)) {
      return;
    }
    const controller = new AbortController();
    running.set(message.id, controller);
    void run(message, controller.signal)
      .catch((error: unknown): RelayResult => ({ text: `${message.name} failed: ${messageOf(error)}`, isError: true }))
      .then(({ text, isError }) => {
        if (running.get(message.id) !== controller) {
          // Cancelled, or the connection dropped
          return;
        }
        running.delete(message.id);
        if (socket === to) {
          send(to, { type: 'result', id: message.id, text, isError });
        }
      });
  };

  // Connects, and pairs with `code` or says hello with the kept token
  const connect = (code?: string) => {
    drop();
    const { port, token } = settings.read();
    if (code === undefined && token === undefined) {
      return unpaired();
    }
    let opened: RelaySocket;
    try {
      opened = open(relayUrl(port), RELAY_SUBPROTOCOL);
    } catch (error) {
      // Such as a browser that refuses it outright
      return code === undefined ? tryAgain(false) : unpaired(t("The tab can't reach dagboard.ai's MCP server: {error}", { error: messageOf(error) }));
    }
    socket = opened;
    target = port;
    // Until the server pairs the tab: a connection that drops after that tries again with the token
    let pairing = code !== undefined;
    set({ state: 'connecting', pairing });
    opened.onopen = () => {
      if (socket === opened) {
        send(opened, code !== undefined ? { type: 'pair', code } : { type: 'hello', token: token! });
      }
    };
    opened.onmessage = ({ data }) => {
      const message = socket === opened && typeof data === 'string' ? readServerMessage(data) : undefined;
      switch (message?.type) {
        case 'paired':
          pairing = false;
          tries = 0;
          set({ state: 'connected' });
          // After the state, so the settings' change finds the tab connected on its port
          settings.set({ token: message.token });
          return;
        case 'ready':
          tries = 0;
          set({ state: 'connected' });
          return;
        case 'call':
          if (current.state === 'connected') {
            call(opened, message);
          }
          return;
        case 'cancel':
          running.get(message.id)?.abort(message.reason);
          running.delete(message.id);
          return;
        case undefined:
          // A message for a socket since replaced, or not one the relay sends
          return;
      }
    };
    opened.onclose = ({ code: closed }) => {
      if (socket !== opened) {
        return;
      }
      socket = undefined;
      stopCalls();
      if (closed === RelayClose.UNPAIRED) {
        settings.set({ token: null });
        return unpaired(t("dagboard.ai's MCP server has been paired again since, maybe with another browser: enter the code it printed last."));
      }
      if (closed === RelayClose.BAD_CODE) {
        return unpaired(t("That isn't the server's pairing code: enter the code it printed last."));
      }
      if (!pairing) {
        return tryAgain(closed === RelayClose.BUSY);
      }
      unpaired(
        closed === RelayClose.BUSY
          ? t('Another dagboard.ai tab is connected to the server: disconnect it there first.')
          : t("dagboard.ai's MCP server didn't answer on port {port}: check that your AI app has started it, and that your browser lets this site reach apps on your device.", { port: String(port) }),
      );
    };
  };

  // Follows the settings
  const follow = () => {
    const { on, port, token } = settings.read();
    if (!on) {
      if (current.state !== 'off') {
        drop();
        tries = 0;
        set({ state: 'off' });
      }
      return;
    }
    if (target === port && (socket !== undefined || retry !== undefined)) {
      return;
    }
    if (token === undefined) {
      if (current.state !== 'unpaired') {
        unpaired();
      }
      return;
    }
    tries = 0;
    connect();
  };

  const unfollow = settings.subscribe(follow);
  follow();

  return {
    state: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    pair(code) {
      const trimmed = code.trim();
      if (settings.read().on && trimmed !== '' && (current.state === 'unpaired' || current.state === 'waiting')) {
        tries = 0;
        connect(trimmed);
      }
    },
    close() {
      unfollow();
      drop();
      set({ state: 'off' });
    },
  };
}

/** The connection's state, which renders again when it changes. */
export function useRelayState(connection: RelayConnection): RelayState {
  return useSyncExternalStore(connection.subscribe, connection.state);
}
