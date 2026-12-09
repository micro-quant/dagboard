// The server over MCP's Streamable HTTP, for a client on this machine, with no sessions and no
// streams: each POST to the path carries one JSON-RPC message, or a batch, and gets JSON back, or
// 202 for notifications alone. GET and DELETE get 405, since there's no stream to open and no
// session to end. main.ts listens on 127.0.0.1 only, and a request must name this machine as its
// host and, from a page, come from a page on this machine, as MCP asks of a local server against
// DNS rebinding: so CORS lets in only those pages, such as an MCP inspector's.
// A call in the user's tab stops when the client goes away before its answer, or cancels it with
// notifications/cancelled in another POST. The log has each request's method, status and time,
// never a body.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { PARSE_ERROR, PROTOCOL_VERSIONS, type Connection, type Endpoint, type JsonRpcMessage } from './endpoint.ts';

/** The largest request body it reads. */
export const MAX_BODY_BYTES = 1024 * 1024;

const CORS = {
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-Id',
  'Access-Control-Max-Age': '86400',
  Vary: 'Origin',
};

/** The headers of every answer. */
export const COMMON = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Whether `host`, a Host header such as `127.0.0.1:8080`, names this machine. */
export function isLoopbackHost(host: string | undefined): boolean {
  if (host === undefined) {
    return false;
  }
  try {
    return LOOPBACK.has(new URL(`http://${host}`).hostname);
  } catch {
    return false;
  }
}

/** Whether `origin`, an Origin header, is a page's on this machine. */
export function isLoopbackOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return (url.protocol === 'http:' || url.protocol === 'https:') && LOOPBACK.has(url.hostname);
  } catch {
    return false;
  }
}

interface HttpOptions {
  /** The endpoint's path. Default: /mcp. */
  path?: string;
  /** Where each request's line goes. Default: stderr. */
  log?: (line: string) => void;
}

class TooLarge extends Error {}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const read = (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        // The rest isn't read: the answer closes the connection
        req.off('data', read);
        req.pause();
        reject(new TooLarge());
        return;
      }
      chunks.push(chunk);
    };
    req.on('data', read);
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Writes a request's answer: its status, its body, as text or JSON, and its headers. */
export type Send = (status: number, body?: unknown, headers?: Record<string, string>) => void;

/**
 * Answers a request at the endpoint's path, once the caller has checked who may ask: 204 for a
 * preflight, 405 but for POST, then the JSON-RPC message, or the batch, of its body, which
 * `endpoint` answers with `calls`, the calls in the tab that notifications/cancelled finds by id.
 * The calls of a request stop when its client goes away before their answer.
 */
export async function answerMcp(req: IncomingMessage, res: ServerResponse, endpoint: Endpoint, calls: NonNullable<Connection['calls']>, send: Send): Promise<void> {
  if (req.method === 'OPTIONS') {
    return send(204);
  }
  if (req.method !== 'POST') {
    return send(405, 'Only POST: this endpoint has no streams or sessions', { Allow: 'POST, OPTIONS' });
  }
  const version = req.headers['mcp-protocol-version'];
  if (typeof version === 'string' && !(PROTOCOL_VERSIONS as readonly string[]).includes(version)) {
    return send(400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: `Unsupported MCP-Protocol-Version: ${version}` } });
  }
  let body: string;
  try {
    body = await readBody(req);
  } catch (error) {
    res.on('finish', () => req.destroy());
    return error instanceof TooLarge ? send(413, 'Request too large', { Connection: 'close' }) : send(400, 'Bad request', { Connection: 'close' });
  }
  let message: unknown;
  try {
    message = JSON.parse(body);
  } catch {
    return send(400, { jsonrpc: '2.0', id: null, error: { code: PARSE_ERROR, message: 'Parse error' } });
  }
  // No session, so each request is a connection of its own
  const gone = new AbortController();
  res.on('close', () => gone.abort());
  const handle = (one: unknown) => endpoint.handle(one, { calls }, gone.signal);
  if (Array.isArray(message)) {
    const answers = (await Promise.all(message.map(handle))).filter((answer): answer is JsonRpcMessage => answer !== undefined);
    return answers.length === 0 ? send(202) : send(200, answers);
  }
  const answer = await handle(message);
  return answer === undefined ? send(202) : send(200, answer);
}

/** The request handler for `endpoint`, at `path`, for this machine only. */
export function httpHandler(endpoint: Endpoint, { path = '/mcp', log = (line) => console.error(line) }: HttpOptions = {}) {
  // The calls in the tab of every request, which notifications/cancelled finds by id
  const calls: NonNullable<Connection['calls']> = new Map();
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const start = performance.now();
    const origin = req.headers.origin;
    const send: Send = (status, body, headers = {}) => {
      const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
      res.writeHead(status, {
        ...COMMON,
        ...(origin !== undefined && isLoopbackOrigin(origin) && { ...CORS, 'Access-Control-Allow-Origin': origin }),
        ...(body !== undefined && { 'Content-Type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json' }),
        ...headers,
      });
      res.end(text);
      log(`${req.method} ${status} ${Math.round(performance.now() - start)}ms`);
    };
    if (!isLoopbackHost(req.headers.host) || (origin !== undefined && !isLoopbackOrigin(origin))) {
      return send(403, 'Only for this machine');
    }
    const url = new URL(req.url ?? '/', 'http://endpoint');
    if (url.pathname !== path) {
      return send(404, 'Not found');
    }
    return answerMcp(req, res, endpoint, calls, send);
  };
}
