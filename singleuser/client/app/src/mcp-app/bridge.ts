// The app's side of the conversation with the AI client that shows it: the MCP Apps
// extension's messages, JSON-RPC over postMessage to the parent window, which is the client's
// sandbox. It asks ui/initialize and says ui/notifications/initialized once the client answers, and
// sends nothing before; it takes messages only from the parent window. Then it gets the tool call
// that the client rendered the app for: its arguments, and the endpoint's answer. It gives the
// model what the app ran with ui/update-model-context, which the client adds to the model's next
// turn, and ui/message, which starts that turn, and asks it to open a link with ui/open-link. It also answers tools/list and tools/call, which
// the extension's draft lets a client send to the app's own tools, so a client that does gets the
// app's result as the tool's. It calls the endpoint's tools through the client too, with
// tools/call, which the hosted endpoint's account needs. Studio's dagboard view speaks the
// same messages, and single-user can't import it.
import { MCP_APPS_PROTOCOL_VERSION } from '@microquant/contracts/mcp-app';
import { messageOf } from '../errors.ts';

export type DisplayMode = 'inline' | 'fullscreen' | 'pip';

/** The modes the app can be shown in, which it tells the client. */
export const APP_DISPLAY_MODES: DisplayMode[] = ['inline', 'fullscreen'];

/** An MCP tool, as tools/list gives it. */
export interface ToolDescription {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}

/** What the client says about where it shows the app, as far as the app reads it. */
export interface HostContext {
  theme?: 'light' | 'dark';
  displayMode?: DisplayMode;
  availableDisplayModes?: string[];
  /** The tool call that the client rendered the app for. */
  toolInfo?: { id?: string | number; tool?: Partial<ToolDescription> };
  containerDimensions?: { height?: number; maxHeight?: number; width?: number; maxWidth?: number };
}

/** A tool call's result, as MCP gives it. */
export interface CallToolResult {
  content?: { type: string; text?: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  _meta?: Record<string, unknown>;
}

/** A tool result's text: its text blocks, one per line, trimmed. */
export const textOf = (result: CallToolResult): string =>
  (result.content ?? [])
    .map((block) => (block.type === 'text' ? (block.text ?? '') : ''))
    .join('\n')
    .trim();

/** The app's own tools, which a client that supports them lists and calls. */
export interface AppTools {
  list(): ToolDescription[];
  call(name: string, args: Record<string, unknown>): Promise<CallToolResult>;
}

/** The client refused a request, with a JSON-RPC error. */
export class HostError extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.name = 'HostError';
    this.code = code;
  }
}

export interface HostBridge {
  /** The client's name and version, as ui/initialize answered them. */
  host: { name?: string; version?: string };
  /** The client's context, as ui/initialize answered it, with every change since. */
  context(): HostContext;
  /** Calls `listener` with the whole context after each change. Returns what stops it. */
  onContextChanged(listener: (context: HostContext) => void): () => void;
  /** The arguments of the tool call the app is shown for. Rejects if the client cancels the call. */
  toolArguments: Promise<Record<string, unknown>>;
  /** The endpoint's answer to that call. Rejects if the client cancels the call. */
  toolResult: Promise<CallToolResult>;
  /** Gives the model `content` for its next turn, in place of what the app gave it before. */
  updateModelContext(content: { text: string; structured?: Record<string, unknown> }): Promise<void>;
  /** Adds a user's message to the conversation, which starts the model's next turn. */
  sendMessage(text: string): Promise<void>;
  /** Calls one of the endpoint's tools, such as an app-only one, through the client, and resolves with its result. */
  callServerTool(name: string, args: Record<string, unknown>): Promise<CallToolResult>;
  /** Asks the client to show the app in `mode`, and resolves with the mode it shows it in. */
  requestDisplayMode(mode: DisplayMode): Promise<DisplayMode>;
  /** Asks the client to open `url` in the user's browser. Rejects if it won't. */
  openLink(url: string): Promise<void>;
  /** Tells the client the app's size, unless it's the size last told. */
  sizeChanged(size: { width: number; height: number }): void;
  /** Calls `listener` before the client removes the app, and answers the client once it's done. */
  onTeardown(listener: () => void | Promise<void>): void;
  /** Stops listening to the client. */
  close(): void;
}

interface JsonRpcMessage {
  jsonrpc: '2.0';
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code: number; message: string };
}

const isMessage = (data: unknown): data is JsonRpcMessage =>
  typeof data === 'object' && data !== null && (data as { jsonrpc?: unknown }).jsonrpc === '2.0';

// JSON-RPC's codes
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;

interface ConnectOptions {
  /** The app's window. Default: the window. */
  view?: Window;
  /** The client's window. Default: the parent window. */
  host?: Window;
  /** The app's name and version, which it tells the client. */
  appInfo: { name: string; version: string };
  /** The app's own tools. */
  tools?: AppTools;
}

/** Connects to the client that shows the app in a frame. Rejects when the page isn't in one. */
export async function connectToHost({ view = window, host = window.parent, appInfo, tools }: ConnectOptions): Promise<HostBridge> {
  if (host === view) {
    throw new Error('dagboard.ai shows here only in an AI client.');
  }
  let nextId = 1;
  const pending = new Map<string | number, { resolve: (result: unknown) => void; reject: (error: Error) => void }>();
  let context: HostContext = {};
  const contextListeners = new Set<(context: HostContext) => void>();
  const teardownListeners: (() => void | Promise<void>)[] = [];
  let lastSize: string | undefined;

  const post = (message: Omit<JsonRpcMessage, 'jsonrpc'>) => host.postMessage({ jsonrpc: '2.0', ...message }, '*');
  const request = <T>(method: string, params: Record<string, unknown>) =>
    new Promise<T>((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve: resolve as (result: unknown) => void, reject });
      post({ id, method, params });
    });
  const notify = (method: string, params: Record<string, unknown> = {}) => post({ method, params });

  // Settled by the tool's notifications, which can come as soon as the app says it's initialized
  let settleArguments!: { resolve: (args: Record<string, unknown>) => void; reject: (error: Error) => void };
  const toolArguments = new Promise<Record<string, unknown>>((resolve, reject) => (settleArguments = { resolve, reject }));
  let settleResult!: { resolve: (result: CallToolResult) => void; reject: (error: Error) => void };
  const toolResult = new Promise<CallToolResult>((resolve, reject) => (settleResult = { resolve, reject }));
  // Whoever doesn't wait for them doesn't see their rejections
  toolArguments.catch(() => undefined);
  toolResult.catch(() => undefined);

  const changeContext = (change: Record<string, unknown>) => {
    context = { ...context, ...change };
    contextListeners.forEach((listener) => listener(context));
  };

  const answerRequest = async ({ id, method, params = {} }: JsonRpcMessage) => {
    switch (method) {
      case 'ui/resource-teardown':
        for (const listener of teardownListeners) {
          await Promise.resolve()
            .then(listener)
            .catch((error: unknown) => console.error('Tearing down failed', error));
        }
        post({ id, result: {} });
        return;
      case 'ping':
        post({ id, result: {} });
        return;
      case 'tools/list':
        if (tools !== undefined) {
          post({ id, result: { tools: tools.list() } });
          return;
        }
        break;
      case 'tools/call':
        if (tools !== undefined) {
          const { name, arguments: args = {} } = params as { name?: unknown; arguments?: unknown };
          if (typeof name !== 'string' || typeof args !== 'object' || args === null || Array.isArray(args)) {
            post({ id, error: { code: INVALID_PARAMS, message: 'tools/call needs a tool name and an object of arguments' } });
            return;
          }
          try {
            post({ id, result: await tools.call(name, args as Record<string, unknown>) });
          } catch (error) {
            post({ id, error: { code: INVALID_PARAMS, message: messageOf(error) } });
          }
          return;
        }
        break;
      default:
        // Any other method the AI client calls, answered below as one dagboard.ai doesn't have
        break;
    }
    post({ id, error: { code: METHOD_NOT_FOUND, message: `dagboard.ai has no method ${method}` } });
  };

  const onNotification = ({ method, params = {} }: JsonRpcMessage) => {
    switch (method) {
      case 'ui/notifications/tool-input':
        settleArguments.resolve((params.arguments as Record<string, unknown> | undefined) ?? {});
        return;
      case 'ui/notifications/tool-result':
        settleResult.resolve(params as CallToolResult);
        return;
      case 'ui/notifications/tool-cancelled': {
        const error = new Error(
          typeof params.reason === 'string' && params.reason ? `The AI client cancelled the call: ${params.reason}` : 'The AI client cancelled the call.',
        );
        settleArguments.reject(error);
        settleResult.reject(error);
        return;
      }
      case 'ui/notifications/host-context-changed':
        changeContext(params);
        return;
      default:
        // Any other notification the AI client sends, such as tool-input-partial, the app doesn't need
        return;
    }
  };

  const onMessage = (event: MessageEvent) => {
    if (event.source !== host || !isMessage(event.data)) {
      return;
    }
    const message = event.data;
    if (message.method === undefined) {
      const call = message.id === undefined ? undefined : pending.get(message.id);
      if (call) {
        pending.delete(message.id!);
        if (message.error) {
          call.reject(new HostError(message.error.code, message.error.message));
        } else {
          call.resolve(message.result);
        }
      }
    } else if (message.id !== undefined) {
      void answerRequest(message);
    } else {
      onNotification(message);
    }
  };
  view.addEventListener('message', onMessage);

  const initialized = await request<{ hostInfo?: { name?: string; version?: string }; hostContext?: HostContext }>('ui/initialize', {
    appInfo,
    appCapabilities: { availableDisplayModes: APP_DISPLAY_MODES, ...(tools !== undefined && { tools: { listChanged: false } }) },
    protocolVersion: MCP_APPS_PROTOCOL_VERSION,
  }).catch((error: unknown) => {
    view.removeEventListener('message', onMessage);
    throw error;
  });
  context = initialized?.hostContext ?? {};
  notify('ui/notifications/initialized');

  return {
    host: initialized?.hostInfo ?? {},
    context: () => context,
    onContextChanged: (listener) => {
      contextListeners.add(listener);
      return () => contextListeners.delete(listener);
    },
    toolArguments,
    toolResult,
    updateModelContext: async ({ text, structured }) => {
      await request('ui/update-model-context', { content: [{ type: 'text', text }], ...(structured !== undefined && { structuredContent: structured }) });
    },
    sendMessage: async (text) => {
      await request('ui/message', { role: 'user', content: [{ type: 'text', text }] });
    },
    callServerTool: (name, args) => request<CallToolResult>('tools/call', { name, arguments: args }),
    requestDisplayMode: (mode) => request<{ mode: DisplayMode }>('ui/request-display-mode', { mode }).then((result) => result.mode),
    openLink: async (url) => {
      await request('ui/open-link', { url });
    },
    sizeChanged: ({ width, height }) => {
      const size = `${width}x${height}`;
      if (size !== lastSize) {
        lastSize = size;
        notify('ui/notifications/size-changed', { width, height });
      }
    },
    onTeardown: (listener) => {
      teardownListeners.push(listener);
    },
    close: () => view.removeEventListener('message', onMessage),
  };
}
