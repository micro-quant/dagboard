// The relay to the user's open app tab: main.ts listens on
// ws://127.0.0.1:<port>/relay, 8787 by default, beside stdio or --http, and the app's tab connects
// out to it, on 8787 only, since a page can't listen. Each tool call that needs the workspace then
// goes to the tab, which runs it on the user's own workspace and answers what the model gets
// (@microquant/contracts/mcp-relay). With no tab, the endpoint answers as it does without a relay.
//
// Who may connect: a request whose Host is this machine, against DNS rebinding as for --http, and
// whose Origin is the app's (MCP_APP_BASE), with the relay's subprotocol. Then the tab's first
// message pairs it, with the one-time code that the server prints on stderr, or says hello with
// the token a pairing gave. The server keeps only the token's SHA-256, in one file for this
// machine (TokenStore), so every server the user's clients start knows the paired tab; a new
// pairing replaces it. One tab at a time: another is refused while one is connected.
//
// Calls: one at a time per tool, each with a timeout, cancelled in the tab when the client cancels
// it or it times out, and answered with an error when the tab disconnects first. The log says when
// a tab connects or leaves and why a connection was refused, never a call's arguments or outcome,
// and never a token.
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname } from 'node:path';
import type { Duplex } from 'node:stream';
import type { Operation } from '@microquant/contracts/ai';
import { confirmedInApp, readOnlyInApp } from '@microquant/contracts/mcp-app';
import {
  MAX_RELAY_MESSAGE_BYTES, readTabMessage, RELAY_PATH, RELAY_SUBPROTOCOL, RelayClose, type CallMessage, type CancelMessage, type ServerMessage,
} from '@microquant/contracts/mcp-relay';
import type { RelayOutcome, ToolRelay } from './endpoint.ts';
import { isLoopbackHost } from './http.ts';
import { acceptKey, webSocket, type WebSocketConnection } from './websocket.ts';

/** Where the paired token's SHA-256 is kept, as hex. */
interface TokenStore {
  read(): string | undefined;
  write(sha256: string): void;
}

/** The store in the file at `path`, readable by the user alone, which holds `{"tokenSha256": "<hex>"}`. */
export function fileTokenStore(path: string): TokenStore {
  return {
    read() {
      try {
        const { tokenSha256 } = JSON.parse(readFileSync(path, 'utf8')) as { tokenSha256?: unknown };
        return typeof tokenSha256 === 'string' && /^[0-9a-f]{64}$/.test(tokenSha256) ? tokenSha256 : undefined;
      } catch {
        return undefined;
      }
    },
    write(sha256) {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(path, `${JSON.stringify({ tokenSha256: sha256 })}\n`, { mode: 0o600 });
      chmodSync(path, 0o600);
    },
  };
}

/** A store in memory, for tests. */
export function memoryTokenStore(): TokenStore {
  let kept: string | undefined;
  return { read: () => kept, write: (sha256) => (kept = sha256) };
}

// The pairing code's letters: Crockford's base 32, with no I, L, O or U to misread
const CODE_LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A new pairing code, such as `7K2Q-M9XD`: 40 random bits. */
function newPairingCode(): string {
  const letters = Array.from({ length: 8 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]);
  return `${letters.slice(0, 4).join('')}-${letters.slice(4).join('')}`;
}

/** A code as the user typed it, in capitals, without spaces or hyphens. */
const normalCode = (code: string): string => code.toUpperCase().replace(/[\s-]/g, '');

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

/** The wrong pairing codes after which the code changes, and the server prints the new one. */
export const MAX_CODE_ATTEMPTS = 5;

export interface RelayOptions {
  /** The app's files, whose origin is the only page that may connect. */
  appBase: string;
  store: TokenStore;
  /** Where each line goes. Default: stderr. */
  log?: (line: string) => void;
  /** How long a call may take in the tab, the user's confirmation included, in ms. Default: 5 minutes. */
  callTimeoutMs?: number;
  /** How long a new connection has to pair or say hello, in ms. Default: 10 seconds. */
  helloTimeoutMs?: number;
  /** How often it pings the tab, in ms, to find one that's gone. Default: 30 seconds. */
  pingIntervalMs?: number;
  /** Makes each pairing code. Default: newPairingCode. */
  newCode?: () => string;
  /** Makes each call's id. Default: a random UUID. */
  callId?: () => string;
}

export interface Relay extends ToolRelay {
  /** For the server's `upgrade` event: the tab's WebSocket, or a refusal. */
  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void;
  /** For the server's plain requests, which aren't the relay's: refused. */
  handleRequest(req: IncomingMessage, res: ServerResponse): void;
  /** The code that pairs a tab now, which changes once it's used or after MAX_CODE_ATTEMPTS wrong ones. */
  readonly pairingCode: string;
  /** Ends the tab's connection, and with it the calls it runs. */
  close(): void;
}

const CANCELLED: RelayOutcome = { text: 'Cancelled', isError: true };

// Resolves once `signal` aborts
const aborted = (signal: AbortSignal): Promise<RelayOutcome> =>
  new Promise((resolve) => (signal.aborted ? resolve(CANCELLED) : signal.addEventListener('abort', () => resolve(CANCELLED), { once: true })));

/** What the model gets for a call whose turn comes with no tab connected. */
const notConnected = (title: string, appBase: string): RelayOutcome => ({
  text:
    `The user's dagboard.ai tab disconnected, so “${title}” didn't run. ` +
    `Ask the user to open dagboard.ai at ${appBase} and let local AI apps use the workspace there, then call it again.`,
  isError: true,
});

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

const STATUS_TEXT: Record<number, string> = { 400: 'Bad Request', 403: 'Forbidden', 404: 'Not Found', 426: 'Upgrade Required' };

/** The path a request asks for, without its query. */
const pathOf = (req: IncomingMessage): string => new URL(req.url ?? '/', 'http://relay').pathname;

/** Why a handshake is refused: its status, its text, and the line the log gets, if any. */
interface Refusal {
  status: number;
  text: string;
  log?: string;
}

/**
 * The handshake's Sec-WebSocket-Key, for a request the relay takes, or why it's refused: a Host
 * that isn't this machine, another path, a page that isn't the app's at `appOrigin`, a handshake
 * that isn't WebSocket's version 13, or one without the relay's subprotocol, checked in that order.
 */
function checkHandshake(req: IncomingMessage, appOrigin: string): { key: string } | Refusal {
  if (!isLoopbackHost(req.headers.host)) {
    return { status: 403, text: 'Only for this machine', log: "Refused a connection whose Host isn't this machine" };
  }
  if (pathOf(req) !== RELAY_PATH) {
    return { status: 404, text: 'Not found' };
  }
  if (req.headers.origin !== appOrigin) {
    return { status: 403, text: "Only for dagboard.ai's tab", log: `Refused a connection from a page that isn't the app's ${appOrigin}` };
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

// A refusal before the handshake, written to the socket, which then closes
function refuse(socket: Duplex, status: number, text: string): void {
  socket.end(
    `HTTP/1.1 ${status} ${STATUS_TEXT[status]}\r\nConnection: close\r\nCache-Control: no-store\r\n` +
    `Content-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`,
  );
}

// The handshake's answer, after which the socket speaks WebSocket with the relay's subprotocol
function accept(socket: Duplex, key: string): void {
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${acceptKey(key)}\r\nSec-WebSocket-Protocol: ${RELAY_SUBPROTOCOL}\r\n\r\n`,
  );
}

/** A plain request's status: 403 for a Host that isn't this machine, 426 on the relay's path, which wants a WebSocket, and 404 elsewhere. */
const plainStatus = (req: IncomingMessage): number => {
  if (!isLoopbackHost(req.headers.host)) {
    return 403;
  }
  return pathOf(req) === RELAY_PATH ? 426 : 404;
};

/**
 * Runs each tool's calls one at a time, in the order they come, while other tools' go on: a call
 * starts once the tool's call before it has its outcome. A call the client cancels while it waits
 * its turn answers at once, and never reaches the tab.
 */
function oneCallPerTool(): (name: string, signal: AbortSignal | undefined, run: () => Promise<RelayOutcome>) => Promise<RelayOutcome> {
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

/** The message that asks the tab to run `operation` with `args`, marked when the user confirms it there and when it only reads. */
const callMessage = (id: string, operation: Operation<string>, args: Record<string, unknown>): CallMessage => ({
  type: 'call', id, name: operation.name, arguments: args, confirm: confirmedInApp(operation), readOnly: readOnlyInApp(operation),
});

interface Pending {
  /** The operation's title. */
  title: string;
  settle(outcome: RelayOutcome): void;
}

export function createRelay({
  appBase, store, log = (line) => console.error(line), callTimeoutMs = 5 * 60_000, helloTimeoutMs = 10_000, pingIntervalMs = 30_000,
  newCode = newPairingCode, callId = randomUUID,
}: RelayOptions): Relay {
  const appOrigin = new URL(appBase).origin;
  let code = newCode();
  let wrongCodes = 0;
  let tab: WebSocketConnection | undefined;
  const pending = new Map<string, Pending>();
  const inTurn = oneCallPerTool();

  const nextCode = (why: string) => {
    code = newCode();
    wrongCodes = 0;
    log(`${why}. The next pairing code is ${code}`);
  };

  const send = (connection: WebSocketConnection, message: ServerMessage) => connection.send(JSON.stringify(message));

  const becomeTab = (connection: WebSocketConnection) => {
    tab = connection;
    log('A dagboard.ai tab connected: tools run on its workspace');
  };

  const leave = (connection: WebSocketConnection, code: number) => {
    if (tab !== connection) {
      return;
    }
    tab = undefined;
    log(`The dagboard.ai tab disconnected (${code}): tools answer as with no tab`);
    for (const [id, call] of pending) {
      pending.delete(id);
      call.settle(disconnectedMidCall(call.title));
    }
  };

  // A tab that pairs with `typed`, the code the user typed: with the right one, it gets a new
  // token, whose SHA-256 the store keeps in place of any before, and the code changes
  const pair = (connection: WebSocketConnection, typed: string) => {
    if (normalCode(typed) !== normalCode(code)) {
      log('Refused a tab whose pairing code was wrong');
      if (++wrongCodes >= MAX_CODE_ATTEMPTS) {
        nextCode(`${MAX_CODE_ATTEMPTS} wrong pairing codes`);
      }
      return connection.close(RelayClose.BAD_CODE, 'Wrong pairing code');
    }
    const token = randomBytes(32).toString('base64url');
    try {
      store.write(sha256(token));
    } catch (error) {
      log(`Can't keep the paired token: ${(error as Error).message}`);
      return connection.close(1011, "The server can't keep the pairing");
    }
    becomeTab(connection);
    send(connection, { type: 'paired', token });
    nextCode('Paired a dagboard.ai tab, in place of any paired before');
  };

  // A tab that says hello with `token`, which a pairing gave it, and which must be the paired one
  const hello = (connection: WebSocketConnection, token: string) => {
    const kept = store.read();
    if (kept === undefined || !timingSafeEqual(Buffer.from(sha256(token), 'hex'), Buffer.from(kept, 'hex'))) {
      log("Refused a tab whose token isn't the paired one");
      return connection.close(RelayClose.UNPAIRED, 'Not paired: pair again');
    }
    becomeTab(connection);
    send(connection, { type: 'ready' });
  };

  // The tab's first message, which pairs it or says hello, or the connection ends
  const authenticate = (connection: WebSocketConnection, text: string) => {
    const message = readTabMessage(text);
    if (message === undefined || message.type === 'result') {
      return connection.close(RelayClose.PROTOCOL, 'The first message must pair or say hello');
    }
    if (tab !== undefined) {
      return connection.close(RelayClose.BUSY, 'Another dagboard.ai tab is connected');
    }
    return message.type === 'pair' ? pair(connection, message.code) : hello(connection, message.token);
  };

  // A message from the tab once it's the tab: a call's result settles it
  const tabMessage = (text: string) => {
    // A type this version doesn't know is ignored, as the contract asks
    const message = readTabMessage(text);
    if (message?.type === 'result') {
      const call = pending.get(message.id);
      pending.delete(message.id);
      call?.settle({ text: message.text, isError: message.isError });
    }
  };

  // A new connection, which has helloTimeoutMs to pair or say hello, and is then the tab
  const listen = (connection: WebSocketConnection) => {
    let ready = false;
    const deadline = setTimeout(() => connection.close(RelayClose.TIMEOUT, 'No pairing or hello in time'), helloTimeoutMs);
    deadline.unref();
    connection.onMessage = (text) => {
      if (ready) {
        return tabMessage(text);
      }
      clearTimeout(deadline);
      authenticate(connection, text);
      ready = tab === connection;
    };
    connection.onClose = (code) => {
      clearTimeout(deadline);
      leave(connection, code);
    };
  };

  const handleUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => socket.destroy());
    const handshake = checkHandshake(req, appOrigin);
    if (!('key' in handshake)) {
      if (handshake.log !== undefined) {
        log(handshake.log);
      }
      return refuse(socket, handshake.status, handshake.text);
    }
    accept(socket, handshake.key);
    listen(webSocket(socket, head, { maxMessageBytes: MAX_RELAY_MESSAGE_BYTES, pingIntervalMs }));
  };

  // Sends one call to the tab, and answers its outcome
  const run = (operation: Operation<string>, args: Record<string, unknown>, signal?: AbortSignal): Promise<RelayOutcome> => {
    const connection = tab;
    if (connection === undefined) {
      return Promise.resolve(notConnected(operation.title, appBase));
    }
    if (signal?.aborted) {
      return Promise.resolve(CANCELLED);
    }
    const id = callId();
    return new Promise((resolve) => {
      // Ends the call in the tab, unless it settled already
      const cancel = (reason: CancelMessage['reason']) => {
        if (pending.delete(id)) {
          send(connection, { type: 'cancel', id, reason });
          return true;
        }
        return false;
      };
      const timer = setTimeout(() => {
        if (cancel('timeout')) {
          settle(timedOut(operation.title, callTimeoutMs));
        }
      }, callTimeoutMs);
      const aborted = () => {
        if (cancel('cancelled')) {
          settle(CANCELLED);
        }
      };
      const settle = (outcome: RelayOutcome) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', aborted);
        resolve(outcome);
      };
      signal?.addEventListener('abort', aborted, { once: true });
      pending.set(id, { title: operation.title, settle });
      send(connection, callMessage(id, operation, args));
    });
  };

  return {
    connected: () => tab !== undefined,
    call: (operation, args, signal) => inTurn(operation.name, signal, () => run(operation, args, signal)),
    handleUpgrade,
    handleRequest(req, res) {
      const status = plainStatus(req);
      res.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8', ...(status === 426 && { Upgrade: 'websocket' }) });
      res.end(status === 426 ? `A WebSocket, with the subprotocol ${RELAY_SUBPROTOCOL}` : STATUS_TEXT[status]);
    },
    get pairingCode() {
      return code;
    },
    close() {
      tab?.close(1001, 'The server is stopping');
    },
  };
}
