// The relay between dagboard.ai's local MCP server and the user's open app tab: the server (singleuser/mcp) listens on ws://127.0.0.1:<port>/relay, the tab connects out
// to it, and each tool call that needs the workspace goes to the tab, which runs it as the frame
// does (mcp-app.ts) and answers what the model gets. The tab and the server share these messages,
// so both ends are here.
//
// The version is the WebSocket subprotocol, RELAY_SUBPROTOCOL, which the tab asks for and the
// server answers with, or refuses the connection. Each message is one JSON text frame with a
// `type`. Either end ignores a type it doesn't know, so a version can grow messages and fields;
// any other change is a new version.
//
// The first message from the tab is `pair`, with the one-time code the server printed, once per
// machine, or `hello`, with the token pairing gave. The server answers `paired` or `ready`, or
// closes the connection with a RelayClose code. Then the server sends `call`s and `cancel`s, and
// the tab answers each call once with its `result`.

/** The subprotocol, and with it the version, of the messages below. */
export const RELAY_SUBPROTOCOL = 'dagboard-relay.v1';

/** The path the server listens on, at ws://127.0.0.1:<port>. */
export const RELAY_PATH = '/relay';

/**
 * The port the server listens on unless its settings say another, and the only one the app's tab
 * connects to: the app's page policy names no other, since a ws: source there also lets WebKit's
 * page call http: and https: on its host and port.
 */
export const DEFAULT_RELAY_PORT = 8787;

/** The relay's URL on this machine at `port`. */
export const relayUrl = (port: number = DEFAULT_RELAY_PORT): string => `ws://127.0.0.1:${port}${RELAY_PATH}`;

/** Tab → server, first: pairs this tab with the code the server printed, which works once. */
export interface PairMessage {
  type: 'pair';
  code: string;
}

/** Tab → server, first: the token a pairing gave, which the tab keeps for this machine. */
export interface HelloMessage {
  type: 'hello';
  token: string;
}

/** Tab → server: the outcome of a call, once. */
export interface ResultMessage {
  type: 'result';
  /** The call's id. */
  id: string;
  /** What the model gets: the operation's output, or why it failed or the user declined it. */
  text: string;
  isError: boolean;
}

/** Server → tab: pairing worked, and the connection is ready. The tab keeps the token, for `hello` next time. */
export interface PairedMessage {
  type: 'paired';
  token: string;
}

/** Server → tab: the token is the paired one, and the connection is ready. */
export interface ReadyMessage {
  type: 'ready';
}

/** Server → tab: a tool call to run on the workspace, which the tab answers with one ResultMessage. */
export interface CallMessage {
  type: 'call';
  /** New for each call. */
  id: string;
  /** The operation, as contracts/ai names it: one of APP_OPERATIONS (mcp-app.ts). */
  name: string;
  /** The model's arguments. */
  arguments: Record<string, unknown>;
  /** Whether the user confirms it in the tab before it runs: a write, as confirmedInApp says. */
  confirm: boolean;
  /** Whether it leaves the workspace as it is, as readOnlyInApp says. */
  readOnly: boolean;
}

/** Server → tab: the call is over for the model, so the tab stops it, or drops its prompt, and sends no result. */
export interface CancelMessage {
  type: 'cancel';
  id: string;
  reason: 'cancelled' | 'timeout';
}

export type TabMessage = PairMessage | HelloMessage | ResultMessage;
export type ServerMessage = PairedMessage | ReadyMessage | CallMessage | CancelMessage;

/** The close codes with which the server refuses a connection, or ends it, and its reason says why. */
export const RelayClose = {
  /** A message that isn't JSON with a type, or a first one that's neither pair nor hello. */
  PROTOCOL: 4000,
  /** The token isn't the paired one, or no tab is paired yet: pair again. */
  UNPAIRED: 4001,
  /** The pairing code is wrong, or spent. */
  BAD_CODE: 4002,
  /** Another tab is connected. */
  BUSY: 4003,
  /** No first message in time. */
  TIMEOUT: 4004,
} as const;

/** The most the server reads of one message, in bytes. */
export const MAX_RELAY_MESSAGE_BYTES = 32 * 1024 * 1024;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The tab's message in `text`, or undefined when it isn't one this version knows. */
export function readTabMessage(text: string): TabMessage | undefined {
  let message: unknown;
  try {
    message = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isObject(message)) {
    return undefined;
  }
  const { type } = message;
  if (type === 'pair' && typeof message.code === 'string') {
    return { type, code: message.code };
  }
  if (type === 'hello' && typeof message.token === 'string') {
    return { type, token: message.token };
  }
  if (type === 'result' && typeof message.id === 'string' && typeof message.text === 'string' && typeof message.isError === 'boolean') {
    return { type, id: message.id, text: message.text, isError: message.isError };
  }
  return undefined;
}

/** The server's message in `text`, or undefined when it isn't one this version knows. */
export function readServerMessage(text: string): ServerMessage | undefined {
  let message: unknown;
  try {
    message = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isObject(message)) {
    return undefined;
  }
  const { type } = message;
  if (type === 'paired' && typeof message.token === 'string') {
    return { type, token: message.token };
  }
  if (type === 'ready') {
    return { type };
  }
  if (
    type === 'call' && typeof message.id === 'string' && typeof message.name === 'string' && isObject(message.arguments) &&
    typeof message.confirm === 'boolean' && typeof message.readOnly === 'boolean'
  ) {
    return { type, id: message.id, name: message.name, arguments: message.arguments, confirm: message.confirm, readOnly: message.readOnly };
  }
  if (type === 'cancel' && typeof message.id === 'string' && (message.reason === 'cancelled' || message.reason === 'timeout')) {
    return { type, id: message.id, reason: message.reason };
  }
  return undefined;
}
