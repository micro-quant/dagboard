// The fake AI client that the checks of the app in an AI client's frame (../mcp-app.ts) run the
// app in: the frame policies its sandbox sends, the sandbox proxy's page, the client's page, and
// the servers that serve them.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from '../serve.ts';

/** Claude's frame policy, with the app's files at `app` as the resource's resourceDomains and connectDomains. */
export const claudePolicy = (app: string): string =>
  [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data: ${app}`,
    `style-src 'self' 'unsafe-inline' blob: data: ${app}`,
    `img-src 'self' data: blob: ${app}`,
    `font-src 'self' data: blob: ${app}`,
    `media-src 'self' data: blob: ${app}`,
    `connect-src 'self' ${app}`,
    "worker-src 'self' blob:",
    "frame-src 'self' blob: data:",
    "base-uri 'self'",
    "object-src 'none'",
  ].join('; ');

/**
 * The MCP Apps extension's reference frame policy, with the app's files at `app`: no `worker-src`,
 * so workers fall back to `script-src`, which has no blob:, and `frame-src 'none'`.
 */
export const referencePolicy = (app: string): string =>
  [
    "default-src 'none'",
    `script-src 'self' 'unsafe-inline' ${app}`,
    `style-src 'self' 'unsafe-inline' ${app}`,
    `connect-src 'self' ${app}`,
    `img-src 'self' data: ${app}`,
    `font-src 'self' ${app}`,
    `media-src 'self' data: ${app}`,
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
  ].join('; ');

// The sandbox proxy: the resource's page in a frame of the sandbox's origin, which keeps its policy,
// and the messages relayed between it and the client's page
export const SANDBOX = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>html, body, iframe { margin: 0; border: 0; width: 100%; height: 100%; display: block; }</style>
  </head>
  <body>
    <script>
      const inner = document.createElement('iframe');
      inner.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
      window.addEventListener('message', (event) => {
        if (event.source === window.parent) {
          if (event.data && event.data.method === 'ui/notifications/sandbox-resource-ready') {
            inner.srcdoc = event.data.params.html;
            document.body.append(inner);
          } else {
            inner.contentWindow?.postMessage(event.data, '*');
          }
        } else if (event.source === inner.contentWindow) {
          window.parent.postMessage(event.data, '*');
        }
      });
      window.parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready', params: {} }, '*');
    </script>
  </body>
</html>
`;

// The client's page: showCall() mounts a frame for a tool call and answers it as a host does,
// keeping what the app sends in window.calls; callAppTool() sends the draft's tools/call to the frame
// JSON in a script element, which can't hold </script>
const scriptJson = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');

export const host = (sandbox: string, resource: string) => `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>A fake AI client</title></head>
  <body>
    <div id="frames"></div>
    <script type="module">
      const SANDBOX = ${scriptJson(sandbox)};
      const RESOURCE = ${scriptJson(resource)};
      window.calls = [];
      let current;
      window.showCall = ({ name, args, call, theme = 'light', id, structured = {} }) => {
        const record = { name, initialized: false, modelContext: [], messages: [], sizes: [], appTools: [], serverTools: [], refused: [], opened: [] };
        window.calls.push(record);
        const frame = document.createElement('iframe');
        frame.src = SANDBOX;
        frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
        frame.style = 'width: 1100px; height: 640px; border: 0';
        let nextId = 1;
        const pending = new Map();
        const post = (message) => frame.contentWindow.postMessage({ jsonrpc: '2.0', ...message }, new URL(SANDBOX).origin);
        const answer = (id, result) => post({ id, result });
        window.addEventListener('message', (event) => {
          if (event.source !== frame.contentWindow || event.source === null) return;
          const message = event.data;
          switch (message.method) {
            case 'ui/notifications/sandbox-proxy-ready':
              return post({ method: 'ui/notifications/sandbox-resource-ready', params: { html: RESOURCE } });
            case 'ui/initialize':
              record.appInfo = message.params.appInfo;
              record.appCapabilities = message.params.appCapabilities;
              return answer(message.id, {
                protocolVersion: message.params.protocolVersion,
                hostInfo: { name: 'Claude', version: 'fake' },
                hostCapabilities: { openLinks: {}, updateModelContext: { text: {} }, message: { text: {} } },
                hostContext: { theme, displayMode: 'inline', availableDisplayModes: ['inline', 'fullscreen'], toolInfo: { id, tool: { name } } },
              });
            case 'ui/notifications/initialized':
              record.initialized = true;
              post({ method: 'ui/notifications/tool-input', params: { arguments: args } });
              return post({
                method: 'ui/notifications/tool-result',
                params: { content: [{ type: 'text', text: "dagboard.ai runs it in the user's browser." }], structuredContent: { ...structured, operation: name, call } },
              });
            case 'ui/update-model-context':
              record.modelContext.push(message.params);
              return answer(message.id, {});
            case 'ui/message':
              record.messages.push(message.params);
              return answer(message.id, {});
            case 'ui/request-display-mode':
              return answer(message.id, { mode: message.params.mode });
            case 'ui/open-link':
              record.opened.push(message.params.url);
              return answer(message.id, {});
            case 'ui/notifications/size-changed':
              return void record.sizes.push(message.params);
            case 'tools/call':
              // One of the endpoint's tools, which a host passes on to the server
              record.serverTools.push(message.params);
              return answer(message.id, { content: [{ type: 'text', text: 'Done in the account.' }], isError: false });
            case undefined: {
              const call = pending.get(message.id);
              pending.delete(message.id);
              return call?.(message);
            }
            default:
              if (message.id !== undefined) {
                record.refused.push(message.method);
                post({ id: message.id, error: { code: -32601, message: 'no ' + message.method } });
              }
          }
        });
        current = (method, params) => new Promise((resolve) => {
          const id = 'host-' + nextId++;
          pending.set(id, resolve);
          post({ id, method, params });
        });
        document.getElementById('frames').replaceChildren(frame);
      };
      window.callAppTool = async (name, args) => {
        const listed = await current('tools/list', {});
        const called = await current('tools/call', { name, arguments: args });
        window.calls.at(-1).appTools.push({ listed, called });
        return called;
      };
    </script>
  </body>
</html>
`;

export async function serveText(handle: (path: string) => { type: string; body: string; headers?: Record<string, string> } | undefined): Promise<Server> {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const found = handle(new URL(req.url ?? '/', 'http://host').pathname);
    if (found === undefined) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': found.type, 'Cache-Control': 'no-cache', ...found.headers }).end(found.body);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    sent: () => [],
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}

/** `server`'s URL under `name`, which the browser maps to the loopback. */
export const named = (server: Server, name: string) => server.url.replace('127.0.0.1', `${name}.localhost`);

interface CallRecord {
  initialized: boolean;
  appInfo?: { name: string };
  appCapabilities?: { availableDisplayModes?: string[]; tools?: unknown };
  modelContext: { content: { type: string; text: string }[] }[];
  messages: { role: string; content: { type: string; text: string }[] }[];
  sizes: { width: number; height: number }[];
  appTools: { listed: { result?: { tools: { name: string }[] } }; called: { result?: { content: { text: string }[]; isError: boolean } } }[];
  serverTools: { name: string; arguments: Record<string, unknown> }[];
  refused: string[];
  opened: string[];
}

declare global {
  interface Window {
    calls: CallRecord[];
    showCall(call: { name: string; args: unknown; call: string; theme?: 'light' | 'dark'; id?: string; structured?: Record<string, unknown> }): void;
    callAppTool(name: string, args: unknown): Promise<unknown>;
  }
}
