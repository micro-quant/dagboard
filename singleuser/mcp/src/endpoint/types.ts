// The endpoint's options and interfaces: the relay to the user's app tab, what it knows of the
// client, and the request a method answers.
import type { Operation } from '@microquant/contracts/ai';
import type { JsonRpcMessage } from './protocol.ts';

export interface EndpointOptions {
  /** The app's files, under which the frame's entry is, and where a client with no app opens it. Default: https://dagboard.ai/. */
  appBase?: string;
  /**
   * The hosts the frame may call beside the app's own origin, as origins such as
   * `https://api.github.com`. A brick in the frame reaches only these, and the app's.
   */
  connectDomains?: readonly string[];
  /** Makes each call's id. Default: a random UUID. */
  callId?: () => string;
  /** The relay to the user's app tab, which runs the calls while a tab is connected. Default: none. */
  relay?: ToolRelay;
  /**
   * The prototype variants to turn on beside the app's, of OPT_IN_VARIANTS
   * (@microquant/contracts/mcp-app), whose operations the endpoint then offers too, with their guide
   * after its instructions. Default: none, so the endpoint offers what it does without them.
   */
  variants?: readonly string[];
}

/** What a call that ran in the user's tab gives the model. */
export interface RelayOutcome {
  text: string;
  isError: boolean;
}

/** Where calls run while the user's app tab is connected (../relay.ts). */
export interface ToolRelay {
  /** Whether a tab is connected now. */
  connected(): boolean;
  /**
   * Runs `operation` in the tab, and answers its outcome, or why it didn't run, once `signal`, if
   * any, aborts it or it fails. `variants` are the prototype variants the endpoint turned on, which
   * the tab runs the operations and arguments of; none when left out.
   */
  call(operation: Operation<string>, args: Record<string, unknown>, signal?: AbortSignal, variants?: readonly string[]): Promise<RelayOutcome>;
}

/**
 * What the server knows of the client it talks to: over stdio, the one client of the process, and
 * over HTTP, with no sessions, nothing.
 */
export interface Connection {
  /** Whether the client said in `initialize` that it shows MCP apps' UI resources. */
  showsApps?: boolean;
  /** The calls in the tab that the client may still cancel, by their requests' ids, as MCP's notifications/cancelled names them. */
  calls?: Map<string | number | null, AbortController>;
}

export interface Endpoint {
  /**
   * The answer to one JSON-RPC message, or undefined for a notification, a response or a request
   * the client cancelled. `initialize` records in `connection` what the client shows. `signal`
   * aborts a call in the tab, as when the client went away.
   */
  handle(message: unknown, connection?: Connection, signal?: AbortSignal): Promise<JsonRpcMessage | undefined>;
}

// The request a method answers: its id, its connection, and what aborts it
export interface Request {
  id: string | number | null;
  connection: Connection;
  signal?: AbortSignal;
}
