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
import { MAX_RELAY_MESSAGE_BYTES, readTabMessage, RELAY_PATH, RELAY_SUBPROTOCOL, RelayClose } from '@microquant/contracts/mcp-relay';
import { appHome } from './endpoint/texts.ts';
import type { RelayOutcome, ToolRelay } from './endpoint.ts';
import { isLoopbackHost } from './http.ts';
import {
  accept, checkTabHandshake, oneCallPerTool, pathOf, refuse, sendTo, STATUS_TEXT, tabCalls, type Refusal, type TabCalls,
} from './tab.ts';
import { webSocket, type WebSocketConnection } from './websocket.ts';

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

/** What the model gets for a call whose turn comes with no tab connected. */
const notConnected = (title: string, appBase: string): RelayOutcome => ({
  text:
    `The user's dagboard.ai tab disconnected, so “${title}” didn't run. ` +
    `Ask the user to open dagboard.ai at ${appHome(appBase)} and let local AI apps use the workspace there, then call it again.`,
  isError: true,
});

/**
 * The handshake's Sec-WebSocket-Key, for a request the relay takes, or why it's refused: a Host
 * that isn't this machine, another path, then what every relay checks (checkTabHandshake), in that order.
 */
function checkHandshake(req: IncomingMessage, appOrigin: string): { key: string } | Refusal {
  if (!isLoopbackHost(req.headers.host)) {
    return { status: 403, text: 'Only for this machine', log: "Refused a connection whose Host isn't this machine" };
  }
  if (pathOf(req) !== RELAY_PATH) {
    return { status: 404, text: 'Not found' };
  }
  return checkTabHandshake(req, appOrigin);
}

/** A plain request's status: 403 for a Host that isn't this machine, 426 on the relay's path, which wants a WebSocket, and 404 elsewhere. */
const plainStatus = (req: IncomingMessage): number => {
  if (!isLoopbackHost(req.headers.host)) {
    return 403;
  }
  return pathOf(req) === RELAY_PATH ? 426 : 404;
};

export function createRelay({
  appBase, store, log = (line) => console.error(line), callTimeoutMs = 5 * 60_000, helloTimeoutMs = 10_000, pingIntervalMs = 30_000,
  newCode = newPairingCode, callId = randomUUID,
}: RelayOptions): Relay {
  const appOrigin = new URL(appBase).origin;
  let code = newCode();
  let wrongCodes = 0;
  let tab: { connection: WebSocketConnection; calls: TabCalls } | undefined;
  const inTurn = oneCallPerTool();

  const nextCode = (why: string) => {
    code = newCode();
    wrongCodes = 0;
    log(`${why}. The next pairing code is ${code}`);
  };

  const becomeTab = (connection: WebSocketConnection) => {
    tab = { connection, calls: tabCalls(connection, { callTimeoutMs, callId }) };
    log('A dagboard.ai tab connected: tools run on its workspace');
  };

  const leave = (connection: WebSocketConnection, code: number) => {
    if (tab?.connection !== connection) {
      return;
    }
    const { calls } = tab;
    tab = undefined;
    log(`The dagboard.ai tab disconnected (${code}): tools answer as with no tab`);
    calls.disconnected();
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
    sendTo(connection, { type: 'paired', token });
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
    sendTo(connection, { type: 'ready' });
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
      tab?.calls.result(message);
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
      ready = tab?.connection === connection;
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
  const run = (operation: Operation<string>, args: Record<string, unknown>, signal?: AbortSignal, variants?: readonly string[]): Promise<RelayOutcome> =>
    tab === undefined ? Promise.resolve(notConnected(operation.title, appBase)) : tab.calls.run(operation, args, signal, variants);

  return {
    connected: () => tab !== undefined,
    call: (operation, args, signal, variants) => inTurn(operation.name, signal, () => run(operation, args, signal, variants)),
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
      tab?.connection.close(1001, 'The server is stopping');
    },
  };
}
