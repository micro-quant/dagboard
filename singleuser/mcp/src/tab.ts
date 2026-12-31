// What the relay on the user's machine (relay.ts) and the hosted relay (hosted-relay.ts) share of
// an app tab that connects to them: the WebSocket handshake, which takes only the app's page and
// the relay's subprotocol, and the calls that go to one connected tab. A call goes to the tab as
// a `call` message and settles once with the tab's `result`, or with an error when it times out,
// which cancels it in the tab, when the client cancels it, which cancels it there too, or when the
// tab disconnects first. Each tool's calls run one at a time, in the order they come.
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Operation } from '@microquant/contracts/ai';
import { confirmedInApp, readOnlyInApp } from '@microquant/contracts/mcp-app';
import { RELAY_SUBPROTOCOL, type CallMessage, type CancelMessage, type ResultMessage, type ServerMessage } from '@microquant/contracts/mcp-relay';
import type { RelayOutcome } from './endpoint.ts';
import { acceptKey, type WebSocketConnection } from './websocket.ts';

/** What the model gets for a call the client cancelled. */
export const CANCELLED: RelayOutcome = { text: 'Cancelled', isError: true };

// Resolves once `signal` aborts
const aborted = (signal: AbortSignal): Promise<RelayOutcome> =>
  new Promise((resolve) => (signal.aborted ? resolve(CANCELLED) : signal.addEventListener('abort', () => resolve(CANCELLED), { once: true })));

/** What the model gets for a call whose tab disconnected before it answered. */
const disconnectedMidCall = (title: string): RelayOutcome => ({
  text:
    `The user's dagboard.ai tab disconnected before “${title}” finished, so it may or may not have run. ` +
    'Ask the user to check in the app, and to reconnect it, before calling it again.',
  isError: true,
});

/** What the model gets for a call that took longer than `timeoutMs` in the tab. */
const timedOut = (title: string, timeoutMs: number): RelayOutcome => ({
  text: `“${title}” didn't finish in the user's dagboard.ai tab within ${Math.round(timeoutMs / 1000)} seconds, so it was stopped, and may have run in part.`,
  isError: true,
});

export const STATUS_TEXT: Record<number, string> = {
  400: 'Bad Request', 403: 'Forbidden', 404: 'Not Found', 426: 'Upgrade Required', 503: 'Service Unavailable',
};

/** The path a request asks for, without its query. */
export const pathOf = (req: IncomingMessage): string => new URL(req.url ?? '/', 'http://relay').pathname;

/** Why a handshake is refused: its status, its text, and the line the log gets, if any. */
export interface Refusal {
  status: number;
  text: string;
  log?: string;
}

/**
 * The handshake's Sec-WebSocket-Key, or why it's refused: a page that isn't the app's at
 * `appOrigin`, or at one of them when it's a list, a handshake that isn't WebSocket's version 13,
 * or one without the relay's subprotocol, checked in that order.
 */
export function checkTabHandshake(req: IncomingMessage, appOrigin: string | readonly string[]): { key: string } | Refusal {
  const origins = typeof appOrigin === 'string' ? [appOrigin] : appOrigin;
  if (req.headers.origin === undefined || !origins.includes(req.headers.origin)) {
    return { status: 403, text: "Only for dagboard.ai's tab", log: `Refused a connection from a page that isn't the app's ${origins.join(' or ')}` };
  }
  const key = req.headers['sec-websocket-key'];
  const protocols = (req.headers['sec-websocket-protocol'] ?? '').split(',').map((protocol) => protocol.trim());
  if (req.headers.upgrade?.toLowerCase() !== 'websocket' || req.headers['sec-websocket-version'] !== '13' || typeof key !== 'string') {
    return { status: 400, text: 'A WebSocket handshake, version 13' };
  }
  if (!protocols.includes(RELAY_SUBPROTOCOL)) {
    return { status: 400, text: `The relay speaks ${RELAY_SUBPROTOCOL}` };
  }
  return { key };
}

/** A refusal before the handshake, written to the socket, which then closes. */
export function refuse(socket: Duplex, status: number, text: string): void {
  socket.end(
    `HTTP/1.1 ${status} ${STATUS_TEXT[status]}\r\nConnection: close\r\nCache-Control: no-store\r\n` +
    `Content-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`,
  );
}

/** The handshake's answer, after which the socket speaks WebSocket with the relay's subprotocol. */
export function accept(socket: Duplex, key: string): void {
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${acceptKey(key)}\r\nSec-WebSocket-Protocol: ${RELAY_SUBPROTOCOL}\r\n\r\n`,
  );
}

/** Sends `message` to the tab on `connection`. */
export const sendTo = (connection: WebSocketConnection, message: ServerMessage): void => connection.send(JSON.stringify(message));

/**
 * Runs each tool's calls one at a time, in the order they come, while other tools' go on: a call
 * starts once the tool's call before it has its outcome. A call the client cancels while it waits
 * its turn answers at once, and never reaches the tab.
 */
export function oneCallPerTool(): (name: string, signal: AbortSignal | undefined, run: () => Promise<RelayOutcome>) => Promise<RelayOutcome> {
  // Each tool's last call, after which its next one goes to the tab
  const tails = new Map<string, Promise<void>>();
  return (name, signal, run) => {
    const ran = (tails.get(name) ?? Promise.resolve()).then(run);
    const answer = signal === undefined ? ran : Promise.race([ran, aborted(signal)]);
    const tail = ran.then(() => {});
    tails.set(name, tail);
    void tail.then(() => {
      if (tails.get(name) === tail) {
        tails.delete(name);
      }
    });
    return answer;
  };
}

/**
 * The message that asks the tab to run `operation` with `args`, marked when the user confirms it
 * there, when it only reads, and with the opt-in variants the endpoint turned on, if any.
 */
const callMessage = (id: string, operation: Operation<string>, args: Record<string, unknown>, variants?: readonly string[]): CallMessage => ({
  type: 'call', id, name: operation.name, arguments: args, confirm: confirmedInApp(operation), readOnly: readOnlyInApp(operation),
  ...(variants !== undefined && variants.length > 0 && { variants: [...variants] }),
});

interface Pending {
  /** The operation's title. */
  title: string;
  settle(outcome: RelayOutcome): void;
}

export interface TabCallsOptions {
  /** How long a call may take in the tab, the user's confirmation included, in ms. */
  callTimeoutMs: number;
  /** Makes each call's id. */
  callId: () => string;
}

/** The calls that go to one connected tab. */
export interface TabCalls {
  /** Sends a call to the tab, marked with `variants`, if any, and answers its outcome. */
  run(operation: Operation<string>, args: Record<string, unknown>, signal?: AbortSignal, variants?: readonly string[]): Promise<RelayOutcome>;
  /** The tab's result of a call, which settles it, unless it settled already. */
  result(message: ResultMessage): void;
  /** The tab disconnected: every call that waits for it answers that it may or may not have run. */
  disconnected(): void;
}

export function tabCalls(connection: WebSocketConnection, { callTimeoutMs, callId }: TabCallsOptions): TabCalls {
  const pending = new Map<string, Pending>();
  return {
    run(operation, args, signal, variants) {
      if (signal?.aborted) {
        return Promise.resolve(CANCELLED);
      }
      const id = callId();
      return new Promise((resolve) => {
        // Ends the call in the tab, unless it settled already
        const cancel = (reason: CancelMessage['reason']) => {
          if (pending.delete(id)) {
            sendTo(connection, { type: 'cancel', id, reason });
            return true;
          }
          return false;
        };
        const timer = setTimeout(() => {
          if (cancel('timeout')) {
            settle(timedOut(operation.title, callTimeoutMs));
          }
        }, callTimeoutMs);
        const abort = () => {
          if (cancel('cancelled')) {
            settle(CANCELLED);
          }
        };
        const settle = (outcome: RelayOutcome) => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', abort);
          resolve(outcome);
        };
        signal?.addEventListener('abort', abort, { once: true });
        pending.set(id, { title: operation.title, settle });
        sendTo(connection, callMessage(id, operation, args, variants));
      });
    },
    result({ id, text, isError }) {
      const call = pending.get(id);
      pending.delete(id);
      call?.settle({ text, isError });
    },
    disconnected() {
      for (const [id, call] of pending) {
        pending.delete(id);
        call.settle(disconnectedMidCall(call.title));
      }
    },
  };
}
