// The hosted relay, over fake tabs that speak its WebSocket and an AI app that speaks MCP's
// Streamable HTTP to it, on a server of the test's: a tab that says hello with its key gets the
// calls of the MCP URL that names that key, and no other's; a key with no tab answers that the
// tab isn't connected; the key as a bearer token; cancellation, which only the key's own requests
// reach; a disconnect mid-call; the refusals of another origin or subprotocol, a pairing, a key it
// doesn't take, a second tab with the same key, a full relay and silence; its plain answers; and a
// log with no key or call in it.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { RELAY_PATH, RelayClose } from '@microquant/contracts/mcp-relay';
import { afterEach, describe, expect, it } from 'vitest';
import type { JsonRpcMessage } from '../src/endpoint.ts';
import { createHostedRelay, HOSTED_RELAY_SETTING, type HostedRelayOptions } from '../src/hosted-relay.ts';
import { APP, APP_ORIGIN, closeAll, connect, servers, until, type FakeTab } from './fake-tab.ts';

afterEach(closeAll);

const newKey = () => randomBytes(32).toString('base64url');

interface Answer {
  status: number;
  body: string;
  json?: JsonRpcMessage | JsonRpcMessage[];
}

/** A hosted relay on a port of the test's, an AI app's MCP requests to it, and its log. */
async function hosted(options: Partial<HostedRelayOptions> = {}) {
  const logged: string[] = [];
  let ids = 0;
  const relay = createHostedRelay({ appBase: APP, log: (line) => logged.push(line), callId: () => `r${++ids}`, ...options });
  const server = createServer(relay.handleRequest);
  server.on('upgrade', relay.handleUpgrade);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  /** A request of the AI app's to `path`. */
  const fetchText = async (path: string, init: RequestInit = {}): Promise<Answer> => {
    const res = await fetch(`${base}${path}`, init);
    const body = await res.text();
    return { status: res.status, body, ...(res.headers.get('content-type') === 'application/json' && { json: JSON.parse(body) }) };
  };
  let next = 0;
  /** A JSON-RPC request of the AI app's for `key`, at /mcp/<key>, or as a bearer token at /mcp. */
  const rpc = (key: string, method: string, params: Record<string, unknown> = {}, { bearer = false, signal }: { bearer?: boolean; signal?: AbortSignal } = {}) => {
    const id = ++next;
    const answer = fetchText(bearer ? '/mcp' : `/mcp/${key}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(bearer && { Authorization: `Bearer ${key}` }) },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      ...(signal !== undefined && { signal }),
    });
    return { id, answer };
  };
  const call = (key: string, name: string, args: Record<string, unknown> = {}, options: { bearer?: boolean; signal?: AbortSignal } = {}) =>
    rpc(key, 'tools/call', { name, arguments: args }, options);
  const cancel = (key: string, requestId: number) =>
    fetchText(`/mcp/${key}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId } }) });

  /** A tab that said hello with `key`, and is ready. */
  const tabWith = async (key: string): Promise<FakeTab> => {
    const { tab } = await connect(port);
    tab!.send({ type: 'hello', token: key });
    expect(await tab!.next()).toEqual({ type: 'ready' });
    return tab!;
  };
  return { relay, port, fetchText, rpc, call, cancel, tabWith, logged };
}

const resultOf = (answer: Answer) => (answer.json as JsonRpcMessage).result as { content: { text: string }[]; isError: boolean; structuredContent: Record<string, unknown> };

describe('a tab and its MCP URL', () => {
  it("get the calls of the URL that names the tab's key, round-trip, and no other key's", async () => {
    const { call, rpc, tabWith, relay, logged } = await hosted();
    const key = newKey();
    const tab = await tabWith(key);
    expect(relay.tabs()).toBe(1);

    const init = await rpc(key, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai', version: '1' } }).answer;
    expect(init.status).toBe(200);
    expect((init.json as JsonRpcMessage).result).toMatchObject({ serverInfo: { name: expect.any(String) } });
    const listed = await rpc(key, 'tools/list').answer;
    expect(((listed.json as JsonRpcMessage).result as { tools: unknown[] }).tools.length).toBeGreaterThan(10);

    const read = call(key, 'compute_dag', { dagboard_json: '{"secret": 42}' });
    expect(await tab.next()).toEqual({ type: 'call', id: 'r1', name: 'compute_dag', arguments: { dagboard_json: '{"secret": 42}' }, confirm: false, readOnly: true });
    tab.send({ type: 'result', id: 'r1', text: '{"nodes": 3}', isError: false });
    const answer = resultOf(await read.answer);
    expect(answer.content).toEqual([{ type: 'text', text: '{"nodes": 3}' }]);
    expect(answer.structuredContent).toMatchObject({ operation: 'compute_dag', ranInTab: true, outputJson: { nodes: 3 } });
    // The same answer as the local relay's
    expect(answer.structuredContent).toEqual({ operation: 'compute_dag', call: expect.any(String), ranInTab: true, outputJson: { nodes: 3 } });
    expect(answer.isError).toBe(false);

    const write = call(key, 'save_dagboard', { dagboard_json: '{}' });
    const saving = await tab.next();
    expect(saving).toMatchObject({ type: 'call', name: 'save_dagboard', confirm: true, readOnly: false });
    tab.send({ type: 'result', id: (saving as { id: string }).id, text: 'The user declined to save the dagboard.', isError: true });
    expect(resultOf(await write.answer).isError).toBe(true);
    expect(resultOf(await write.answer).content).toEqual([{ type: 'text', text: 'The user declined to save the dagboard.' }]);
    expect(resultOf(await write.answer).structuredContent).toEqual({
      operation: 'save_dagboard', call: expect.any(String), ranInTab: true, output: 'The user declined to save the dagboard.',
    });

    // Another key's call never reaches this tab
    const other = resultOf(await call(newKey(), 'compute_dag', { dagboard_json: '{}' }).answer);
    expect(other.isError).toBe(true);
    expect(other.content[0]!.text).toContain("tab isn't connected");
    expect(tab.unread).toEqual([]);

    const text = logged.join('\n');
    expect(text).not.toContain(key);
    expect(text).not.toMatch(/secret|nodes|declined/);
    expect(logged.some((line) => /^POST \/mcp 200 \d+ms$/.test(line))).toBe(true);
  });

  it('takes the key as a bearer token at /mcp', async () => {
    const { call, tabWith } = await hosted();
    const key = newKey();
    const tab = await tabWith(key);
    const read = call(key, 'list_dagboards', {}, { bearer: true });
    const sent = await tab.next();
    expect(sent).toMatchObject({ type: 'call', name: 'list_dagboards' });
    tab.send({ type: 'result', id: (sent as { id: string }).id, text: '[]', isError: false });
    expect(resultOf(await read.answer).content[0]!.text).toBe('[]');
  });

  it("answers, with no tab for the key, that the tab isn't connected and how to connect it, and read_instructions itself", async () => {
    const { call, rpc } = await hosted();
    const key = newKey();
    expect((await rpc(key, 'initialize', { protocolVersion: '2025-06-18', capabilities: {} }).answer).status).toBe(200);
    const answer = resultOf(await call(key, 'save_dagboard', { dagboard_json: '{}' }).answer);
    expect(answer.isError).toBe(true);
    expect(answer.content[0]!.text).toContain(HOSTED_RELAY_SETTING);
    expect(answer.content[0]!.text).toContain(APP);
    const instructions = resultOf(await call(key, 'read_instructions', { sections: ['widgets'] }).answer);
    expect(instructions.isError).toBeFalsy();
  });

  it("stop a call when its key's client cancels it, in the tab, and not when another key's does", async () => {
    const { call, cancel, tabWith } = await hosted();
    const key = newKey();
    const tab = await tabWith(key);
    const running = call(key, 'compute_dag', { dagboard_json: '{}' });
    expect(await tab.next()).toMatchObject({ type: 'call', id: 'r1' });
    expect((await cancel(newKey(), running.id)).status).toBe(202);
    expect((await cancel(key, running.id)).status).toBe(202);
    expect(await tab.next()).toEqual({ type: 'cancel', id: 'r1', reason: 'cancelled' });
    expect(tab.unread).toEqual([]);
  });

  it('answer an error when the tab disconnects mid-call, and that it isn\'t connected after', async () => {
    const { call, tabWith, relay } = await hosted();
    const key = newKey();
    const tab = await tabWith(key);
    const running = call(key, 'compute_dag', { dagboard_json: '{}' });
    await tab.next();
    tab.destroy();
    expect(resultOf(await running.answer).content[0]!.text).toContain('may or may not have run');
    await until(() => relay.tabs() === 0);
    expect(resultOf(await call(key, 'compute_dag', { dagboard_json: '{}' }).answer).content[0]!.text).toContain("tab isn't connected");
  });

  it('time out a call, which cancels it in the tab', async () => {
    const { call, tabWith } = await hosted({ callTimeoutMs: 50 });
    const key = newKey();
    const tab = await tabWith(key);
    const running = call(key, 'compute_dag', { dagboard_json: '{}' });
    await tab.next();
    expect(resultOf(await running.answer).content[0]!.text).toContain("didn't finish");
    expect(await tab.next()).toEqual({ type: 'cancel', id: 'r1', reason: 'timeout' });
  });
});

describe('who may connect a tab', () => {
  it('refuses a page from another origin, another subprotocol and another path', async () => {
    const { port, logged } = await hosted();
    expect((await connect(port, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await connect(port, { origin: '' })).status).toBe(403);
    expect((await connect(port, { protocol: '' })).status).toBe(400);
    expect((await connect(port, { path: '/other' })).status).toBe(404);
    // Any Host: it's on the internet
    expect((await connect(port, { host: 'relay.example' })).tab).toBeDefined();
    expect(logged).toContain(`Refused a connection from a page that isn't the app's ${APP_ORIGIN}`);
  });

  it('takes a tab from one of tabOrigins too, such as a test deployment', async () => {
    const { port, logged } = await hosted({ tabOrigins: ['https://test.example/app/'] });
    expect((await connect(port, { origin: 'https://test.example' })).tab).toBeDefined();
    expect((await connect(port)).tab).toBeDefined();
    expect((await connect(port, { origin: 'https://evil.example' })).status).toBe(403);
    expect(logged).toContain(`Refused a connection from a page that isn't the app's ${APP_ORIGIN} or https://test.example`);
  });

  it("refuses a pairing, a key it doesn't take, a second tab with the same key, a full relay and silence", async () => {
    const { port, tabWith } = await hosted({ maxTabs: 2, helloTimeoutMs: 50 });
    const pairing = (await connect(port)).tab!;
    pairing.send({ type: 'pair', code: 'AB12-CD34' });
    expect((await pairing.closed).code).toBe(RelayClose.PROTOCOL);

    const short = (await connect(port)).tab!;
    short.send({ type: 'hello', token: 'short' });
    expect((await short.closed).code).toBe(RelayClose.UNPAIRED);

    const key = newKey();
    await tabWith(key);
    const second = (await connect(port)).tab!;
    second.send({ type: 'hello', token: key });
    expect((await second.closed).code).toBe(RelayClose.BUSY);

    await tabWith(newKey());
    const third = (await connect(port)).tab!;
    third.send({ type: 'hello', token: newKey() });
    expect((await third.closed).code).toBe(RelayClose.FULL);

    const silent = (await connect(port)).tab!;
    expect((await silent.closed).code).toBe(RelayClose.TIMEOUT);
  });

  it('takes the key again once its tab has left', async () => {
    const { port, tabWith, relay } = await hosted();
    const key = newKey();
    const first = await tabWith(key);
    first.close();
    await until(() => relay.tabs() === 0);
    await tabWith(key);
    expect(relay.tabs()).toBe(1);
    expect(port).toBeGreaterThan(0);
  });
});

describe('plain requests', () => {
  it('answer / for health checks, that /relay wants a WebSocket, and 404 for a path or key it doesn\'t take', async () => {
    const { fetchText } = await hosted();
    expect(await fetchText('/')).toMatchObject({ status: 200 });
    expect((await fetchText(RELAY_PATH)).status).toBe(426);
    expect((await fetchText('/other')).status).toBe(404);
    expect((await fetchText('/mcp', { method: 'POST', body: '{}' })).status).toBe(404);
    expect((await fetchText('/mcp/short', { method: 'POST', body: '{}' })).status).toBe(404);
    expect((await fetchText(`/mcp/${newKey()}/more`, { method: 'POST', body: '{}' })).status).toBe(404);
    expect((await fetchText('/mcp', { method: 'POST', body: '{}', headers: { Authorization: 'Bearer short' } })).status).toBe(404);
  });

  it('answer MCP as the local endpoint does: 405 but for POST, 400 for JSON that does not parse, 202 for a notification', async () => {
    const { fetchText } = await hosted();
    const path = `/mcp/${newKey()}`;
    expect((await fetchText(path)).status).toBe(405);
    expect((await fetchText(path, { method: 'POST', body: '{' })).status).toBe(400);
    expect((await fetchText(path, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) })).status).toBe(202);
  });
});
