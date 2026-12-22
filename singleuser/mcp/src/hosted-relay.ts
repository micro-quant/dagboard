// The hosted relay, which lets AI apps on the internet, such as Claude on the web and on the phone,
// use the workspace in the user's open app tab: those apps run in their maker's cloud, so they
// can't reach the MCP server on the user's computer, and the tab can't listen. So both connect
// out to the hosted relay, at relay.dagboard.ai (HOSTED_RELAY): the tab over a WebSocket at
// /relay, and the AI app over MCP's Streamable HTTP at /mcp/<key>. A service imports this module
// and serves it (handleUpgrade, handleRequest).
//
// The key: the tab makes 32 random bytes, keeps them in the browser's storage, and says hello with
// them, and the app shows the user the MCP URL that names them, to add in their AI app with no
// sign-in. The relay keeps the connected tabs in memory alone, by the key's SHA-256, and passes
// each call to the tab of its key. So it keeps no user data and no secret, and the key is the
// only thing that lets a request reach the tab: whoever has the URL can use the workspace while
// the tab is connected, as the user's AI app does, with each write confirmed in the tab. A new key
// in the app ends the old URL. A client that sends headers may give the key as
// `Authorization: Bearer <key>` to /mcp instead.
//
// Who may connect a tab: a page whose Origin is the app's, or one of tabOrigins, such as a test
// deployment's, with the relay's subprotocol, whose
// first message, within helloTimeoutMs, is hello with a key; and one tab per key at a time, so a
// second is refused while one is connected, and at most maxTabs in all.
//
// MCP: each well-formed key gets the endpoint (endpoint.ts) with the same tools, prompts and
// resources as the server on the user's computer. With its tab connected, a tool call goes to the
// tab, as the local relay's do, with the same timeout, cancellation and one call at a time per
// tool (tab.ts). With none, it answers that the tab isn't connected and how to connect it, since
// the relay can't tell a key whose tab is away from one that never had a tab, and keeps none.
//
// The log says when a tab connects or leaves, and each MCP request's method, status and time,
// never a key, a body, a call's arguments or its outcome. The service in front of it keeps its
// own request logs, which hold the path, and with it the key, unless they're turned off.
import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Operation } from '@microquant/contracts/ai';
import { HOSTED_MCP_PATH, isRelayKey, readTabMessage, RELAY_PATH, RELAY_SUBPROTOCOL, RelayClose } from '@microquant/contracts/mcp-relay';
import { appHome } from './endpoint/texts.ts';
import { createEndpoint, type Connection, type Endpoint, type RelayOutcome, type ToolRelay } from './endpoint.ts';
import { answerMcp, COMMON, type Send } from './http.ts';
import { accept, checkTabHandshake, oneCallPerTool, pathOf, refuse, sendTo, STATUS_TEXT, tabCalls, type TabCalls } from './tab.ts';
import { webSocket, type WebSocketConnection } from './websocket.ts';

/** Where the app tells the user to let AI apps on the internet use the workspace. */
export const HOSTED_RELAY_SETTING = 'Settings → AI → Let AI apps on the internet use this workspace';

export interface HostedRelayOptions {
  /** The app's files, whose origin is the only page that may connect a tab, and where the model sends the user. */
  appBase: string;
  /** More origins whose pages may connect a tab, such as a test deployment's. Default: none. */
  tabOrigins?: readonly string[];
  /** The hosts the AI client's frame may call beside the app's own origin, as the endpoint's. Default: none. */
  connectDomains?: readonly string[];
  /** Where each line goes. Default: stderr. */
  log?: (line: string) => void;
  /** How long a call may take in the tab, the user's confirmation included, in ms. Default: 5 minutes. */
  callTimeoutMs?: number;
  /** How long a new connection has to say hello, in ms. Default: 10 seconds. */
  helloTimeoutMs?: number;
  /** How often it pings each tab, in ms, to find one that's gone. Default: 30 seconds. */
  pingIntervalMs?: number;
  /** The most tabs connected at once. Default: 10,000. */
  maxTabs?: number;
  /** The most it reads of one message from a tab, in bytes. Default: 8 MiB. */
  maxMessageBytes?: number;
  /** Makes each call's id. Default: a random UUID. */
  callId?: () => string;
}

export interface HostedRelay {
  /** For the server's `upgrade` event: a tab's WebSocket at /relay, or a refusal. */
  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void;
  /** For the server's plain requests: MCP at /mcp/<key>, and a short answer at / for health checks. */
  handleRequest(req: IncomingMessage, res: ServerResponse): void;
  /** How many tabs are connected now. */
  tabs(): number;
  /** Ends every tab's connection, and with them the calls they run. */
  close(): void;
}

/** What the model gets for a call whose key has no tab connected. */
const notConnected = (title: string, appBase: string): RelayOutcome => ({
  text:
    `The user's dagboard.ai tab isn't connected, so “${title}” didn't run. ` +
    `Ask the user to open dagboard.ai at ${appHome(appBase)} on their computer, and turn on ${HOSTED_RELAY_SETTING}, ` +
    'with the URL they added here, then call it again.',
  isError: true,
});

const hashOf = (key: string): string => createHash('sha256').update(key, 'utf8').digest('hex');

/** The key a request to the MCP endpoint names, in its path or as a bearer token, or undefined for another path; '' for one with no key it takes. */
function mcpKey(req: IncomingMessage): string | undefined {
  const path = pathOf(req);
  if (path === HOSTED_MCP_PATH) {
    const bearer = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization ?? '')?.[1];
    return bearer !== undefined && isRelayKey(bearer) ? bearer : '';
  }
  if (!path.startsWith(`${HOSTED_MCP_PATH}/`)) {
    return undefined;
  }
  const key = path.slice(HOSTED_MCP_PATH.length + 1);
  return isRelayKey(key) ? key : '';
}

/** A tab connected with its key. */
interface Tab {
  connection: WebSocketConnection;
  calls: TabCalls;
  /** The MCP endpoint of its key, whose calls go to it. */
  endpoint: Endpoint;
  /** The calls in the tab that notifications/cancelled finds by id: its key's alone. */
  cancellable: NonNullable<Connection['calls']>;
}

export function createHostedRelay({
  appBase, tabOrigins = [], connectDomains = [], log = (line) => console.error(line), callTimeoutMs = 5 * 60_000, helloTimeoutMs = 10_000, pingIntervalMs = 30_000,
  maxTabs = 10_000, maxMessageBytes = 8 * 1024 * 1024, callId = randomUUID,
}: HostedRelayOptions): HostedRelay {
  const appOrigins = [new URL(appBase).origin, ...tabOrigins.map((origin) => new URL(origin).origin)];
  // The connected tabs, by their key's SHA-256
  const tabs = new Map<string, Tab>();

  // Every key without a tab gets this endpoint, whose calls answer that the tab isn't connected
  const away: ToolRelay = { connected: () => true, call: async (operation) => notConnected(operation.title, appBase) };
  const awayEndpoint = createEndpoint({ appBase, connectDomains, callId, relay: away });

  // The relay of the tab with `hash`, for as long as that tab is connected
  const tabRelay = (hash: string, calls: TabCalls): ToolRelay => {
    const inTurn = oneCallPerTool();
    const run = (operation: Operation<string>, args: Record<string, unknown>, signal?: AbortSignal): Promise<RelayOutcome> =>
      tabs.get(hash)?.calls === calls ? calls.run(operation, args, signal) : Promise.resolve(notConnected(operation.title, appBase));
    return { connected: () => true, call: (operation, args, signal) => inTurn(operation.name, signal, () => run(operation, args, signal)) };
  };

  // A tab that says hello with `key`, which becomes the tab of its key, unless another is
  const hello = (connection: WebSocketConnection, key: string): string | undefined => {
    if (!isRelayKey(key)) {
      connection.close(RelayClose.UNPAIRED, 'Not a key this relay takes');
      return undefined;
    }
    const hash = hashOf(key);
    if (tabs.has(hash)) {
      connection.close(RelayClose.BUSY, 'Another dagboard.ai tab is connected with this key');
      return undefined;
    }
    if (tabs.size >= maxTabs) {
      log(`Refused a tab: ${maxTabs} are connected`);
      connection.close(RelayClose.FULL, 'The relay is full: try again later');
      return undefined;
    }
    const calls = tabCalls(connection, { callTimeoutMs, callId });
    tabs.set(hash, { connection, calls, endpoint: createEndpoint({ appBase, connectDomains, callId, relay: tabRelay(hash, calls) }), cancellable: new Map() });
    sendTo(connection, { type: 'ready' });
    log(`A tab connected (${tabs.size} in all)`);
    return hash;
  };

  // A new connection, which has helloTimeoutMs to say hello, and is then the tab of its key
  const listen = (connection: WebSocketConnection) => {
    let hash: string | undefined;
    let first = true;
    const deadline = setTimeout(() => connection.close(RelayClose.TIMEOUT, 'No hello in time'), helloTimeoutMs);
    deadline.unref();
    connection.onMessage = (text) => {
      const message = readTabMessage(text);
      if (!first) {
        // A type this version doesn't know is ignored, as the contract asks
        if (hash !== undefined && message?.type === 'result') {
          tabs.get(hash)?.calls.result(message);
        }
        return;
      }
      first = false;
      clearTimeout(deadline);
      if (message?.type !== 'hello') {
        connection.close(RelayClose.PROTOCOL, 'The first message must say hello with the key');
        return;
      }
      hash = hello(connection, message.token);
    };
    connection.onClose = (code) => {
      clearTimeout(deadline);
      const tab = hash === undefined ? undefined : tabs.get(hash);
      if (tab?.connection !== connection) {
        return;
      }
      tabs.delete(hash!);
      tab.calls.disconnected();
      log(`A tab disconnected (${code}; ${tabs.size} in all)`);
    };
  };

  return {
    handleUpgrade(req, socket, head) {
      socket.on('error', () => socket.destroy());
      if (pathOf(req) !== RELAY_PATH) {
        return refuse(socket, 404, 'Not found');
      }
      const handshake = checkTabHandshake(req, appOrigins);
      if (!('key' in handshake)) {
        if (handshake.log !== undefined) {
          log(handshake.log);
        }
        return refuse(socket, handshake.status, handshake.text);
      }
      accept(socket, handshake.key);
      listen(webSocket(socket, head, { maxMessageBytes, pingIntervalMs }));
    },

    handleRequest(req, res) {
      const start = performance.now();
      const key = mcpKey(req);
      const send: Send = (status, body, headers = {}) => {
        const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
        res.writeHead(status, {
          ...COMMON,
          ...(body !== undefined && { 'Content-Type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json' }),
          ...headers,
        });
        res.end(text);
        if (key !== undefined) {
          // The path holds the key, so the line names only the endpoint
          log(`${req.method} ${HOSTED_MCP_PATH} ${status} ${Math.round(performance.now() - start)}ms`);
        }
      };
      if (key === undefined) {
        const path = pathOf(req);
        if (path === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
          return send(200, "dagboard.ai's relay");
        }
        if (path === RELAY_PATH) {
          return send(426, `A WebSocket, with the subprotocol ${RELAY_SUBPROTOCOL}`, { Upgrade: 'websocket' });
        }
        return send(404, STATUS_TEXT[404]);
      }
      if (key === '') {
        return send(404, `Not found: the MCP URL is ${HOSTED_MCP_PATH}/<key>, as dagboard.ai's ${HOSTED_RELAY_SETTING} shows it`);
      }
      const tab = tabs.get(hashOf(key));
      void answerMcp(req, res, tab?.endpoint ?? awayEndpoint, tab?.cancellable ?? new Map(), send).catch(() => {
        if (!res.headersSent) {
          send(500, 'Internal error');
        }
      });
    },

    tabs: () => tabs.size,

    close() {
      for (const { connection } of tabs.values()) {
        connection.close(1001, 'The relay is stopping');
      }
    },
  };
}
