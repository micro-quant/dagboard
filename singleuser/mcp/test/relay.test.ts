// The relay to the user's app tab, over a fake tab that speaks its WebSocket
// on a server of the test's: pairing with the printed code, which works once, then hello with the
// token, whose hash alone is kept; a call that round-trips, marked when the user confirms it; one
// call at a time per tool; a timeout and the client's cancellation, which cancel it in the tab; a
// disconnect mid-call; the refusals of a page from another origin, a Host that isn't this machine,
// another subprotocol, an unpaired token, a wrong code, a second tab and silence; the fallback
// with no tab; and a log with no token or call in it.
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APP_OPERATIONS } from '@microquant/contracts/mcp-app';
import { RELAY_PATH, RelayClose } from '@microquant/contracts/mcp-relay';
import { afterEach, describe, expect, it } from 'vitest';
import { createEndpoint, type Connection, type JsonRpcMessage } from '../src/endpoint.ts';
import { createRelay, fileTokenStore, MAX_CODE_ATTEMPTS, memoryTokenStore, type Relay, type RelayOptions } from '../src/relay.ts';
import { APP, APP_ORIGIN, closeAll, connect, servers, until } from './fake-tab.ts';

afterEach(closeAll);

/** A relay on a port of the test's, with an endpoint that uses it, a client of that endpoint, and the log. */
async function relayed(options: Partial<RelayOptions> = {}) {
  const logged: string[] = [];
  let codes = 0;
  let ids = 0;
  const relay: Relay = createRelay({
    appBase: APP,
    store: memoryTokenStore(),
    log: (line) => logged.push(line),
    newCode: () => `CODE-000${++codes}`,
    callId: () => `r${++ids}`,
    ...options,
  });
  const server = createServer(relay.handleRequest);
  server.on('upgrade', relay.handleUpgrade);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  const endpoint = createEndpoint({ appBase: APP, relay, callId: () => 'c' });
  const connection: Connection = {};
  let next = 0;
  const call = (name: string, args: Record<string, unknown> = {}): { id: number; answer: Promise<JsonRpcMessage | undefined> } => {
    const id = ++next;
    return { id, answer: endpoint.handle({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }, connection) };
  };
  const cancel = (requestId: number) => endpoint.handle({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId } }, connection);
  /** A tab that paired with the code. */
  const paired = async () => {
    const { tab } = await connect(port);
    tab!.send({ type: 'pair', code: relay.pairingCode });
    const message = await tab!.next();
    expect(message.type).toBe('paired');
    return { tab: tab!, token: (message as { token: string }).token };
  };
  return { relay, port, endpoint, call, cancel, paired, logged };
}

describe('pairing', () => {
  it('pairs a tab with the code the server printed, once, and gives it a token whose hash alone the server keeps', async () => {
    const store = memoryTokenStore();
    const { relay, port, paired, logged } = await relayed({ store });
    const first = relay.pairingCode;
    const { tab, token } = await paired();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(store.read()).toBe(createHash('sha256').update(token).digest('hex'));
    expect(relay.connected()).toBe(true);
    // The code is spent, and the next is printed
    expect(relay.pairingCode).not.toBe(first);
    expect(logged).toContain(`Paired a dagboard.ai tab, in place of any paired before. The next pairing code is ${relay.pairingCode}`);

    tab.close();
    await tab.closed;
    await until(() => !relay.connected());
    const again = (await connect(port)).tab!;
    again.send({ type: 'hello', token });
    expect(await again.next()).toEqual({ type: 'ready' });
    expect(relay.connected()).toBe(true);
    expect(logged.join('\n')).not.toContain(token);
  });

  it("closes the connection, and keeps serving, when it can't keep the token", async () => {
    const { relay, port, logged } = await relayed({ store: { read: () => undefined, write: () => { throw new Error('EACCES'); } } });
    const { tab } = await connect(port);
    tab!.send({ type: 'pair', code: relay.pairingCode });
    expect(await tab!.closed).toEqual({ code: 1011, reason: "The server can't keep the pairing" });
    expect(relay.connected()).toBe(false);
    expect(logged).toContain("Can't keep the paired token: EACCES");
  });

  it('takes the code as the user types it, in small letters or without the hyphen', async () => {
    const { relay, port } = await relayed();
    const { tab } = await connect(port);
    tab!.send({ type: 'pair', code: ` ${relay.pairingCode.toLowerCase().replace('-', '')} ` });
    expect((await tab!.next()).type).toBe('paired');
  });

  it('refuses a spent or wrong code, and changes the code after too many wrong ones', async () => {
    const { relay, port, logged } = await relayed();
    const first = relay.pairingCode;
    for (let i = 0; i < MAX_CODE_ATTEMPTS; i++) {
      const { tab } = await connect(port);
      tab!.send({ type: 'pair', code: 'NOPE-NOPE' });
      expect(await tab!.closed).toEqual({ code: RelayClose.BAD_CODE, reason: 'Wrong pairing code' });
    }
    expect(relay.pairingCode).not.toBe(first);
    expect(logged).toContain(`${MAX_CODE_ATTEMPTS} wrong pairing codes. The next pairing code is ${relay.pairingCode}`);
    const { tab } = await connect(port);
    tab!.send({ type: 'pair', code: first });
    expect((await tab!.closed).code).toBe(RelayClose.BAD_CODE);
    expect(relay.connected()).toBe(false);
  });

  it("refuses a connection without the paired token, before any pairing or after another's", async () => {
    const { port, paired } = await relayed();
    const unpaired = (await connect(port)).tab!;
    unpaired.send({ type: 'hello', token: 'a-guess' });
    expect(await unpaired.closed).toEqual({ code: RelayClose.UNPAIRED, reason: 'Not paired: pair again' });

    const { tab, token } = await paired();
    tab.close();
    await tab.closed;
    // A new pairing replaces the token
    const { tab: other } = await paired();
    other.close();
    await other.closed;
    const old = (await connect(port)).tab!;
    old.send({ type: 'hello', token });
    expect((await old.closed).code).toBe(RelayClose.UNPAIRED);
  });

  it('refuses a first message that neither pairs nor says hello, one that never comes, and a second tab', async () => {
    const { port, paired } = await relayed({ helloTimeoutMs: 50 });
    const wrong = (await connect(port)).tab!;
    wrong.send({ type: 'result', id: 'x', text: '', isError: false });
    expect((await wrong.closed).code).toBe(RelayClose.PROTOCOL);
    const silent = (await connect(port)).tab!;
    expect((await silent.closed).code).toBe(RelayClose.TIMEOUT);

    const { token } = await paired();
    const second = (await connect(port)).tab!;
    second.send({ type: 'hello', token });
    expect(await second.closed).toEqual({ code: RelayClose.BUSY, reason: 'Another dagboard.ai tab is connected' });
  });
});

describe('who may connect', () => {
  it("refuses a page from another origin, or from none, a Host that isn't this machine, and another subprotocol", async () => {
    const { port, logged } = await relayed();
    expect((await connect(port, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await connect(port, { origin: 'http://127.0.0.1:5173' })).status).toBe(403);
    expect((await connect(port, { origin: '' })).status).toBe(403);
    // As a DNS name rebound to 127.0.0.1 would send
    expect((await connect(port, { host: `evil.example:${port}` })).status).toBe(403);
    expect((await connect(port, { host: `localhost:${port}` })).tab).toBeDefined();
    expect((await connect(port, { protocol: '' })).status).toBe(400);
    expect((await connect(port, { protocol: 'dagboard-relay.v0' })).status).toBe(400);
    expect((await connect(port, { path: '/other' })).status).toBe(404);
    expect(logged).toContain(`Refused a connection from a page that isn't the app's ${APP_ORIGIN}`);
    expect(logged).toContain("Refused a connection whose Host isn't this machine");
  });

  it('answers a plain request that it wants a WebSocket, and nothing else', async () => {
    const { port } = await relayed();
    const plain = await fetch(`http://127.0.0.1:${port}${RELAY_PATH}`);
    expect([plain.status, plain.headers.get('upgrade')]).toEqual([426, 'websocket']);
    expect((await fetch(`http://127.0.0.1:${port}/`)).status).toBe(404);
  });
});

describe('calls', () => {
  it('round-trip: the tab gets the name, the arguments and an id, marked when the user confirms it, and its answer goes to the model', async () => {
    const { call, paired, logged } = await relayed();
    const { tab } = await paired();
    const read = call('compute_dag', { dagboard_json: '{"secret": 42}' });
    expect(await tab.next()).toEqual({ type: 'call', id: 'r1', name: 'compute_dag', arguments: { dagboard_json: '{"secret": 42}' }, confirm: false, readOnly: true });
    tab.send({ type: 'result', id: 'r1', text: '{"nodes": 3}', isError: false });
    expect(await read.answer).toEqual({
      jsonrpc: '2.0',
      id: read.id,
      result: {
        content: [{ type: 'text', text: '{"nodes": 3}' }],
        structuredContent: { operation: 'compute_dag', call: 'c', ranInTab: true, outputJson: { nodes: 3 } },
        isError: false,
      },
    });

    const write = call('save_dagboard', { dagboard_json: '{}' });
    expect(await tab.next()).toMatchObject({ type: 'call', id: 'r2', name: 'save_dagboard', confirm: true, readOnly: false });
    tab.send({ type: 'result', id: 'r2', text: 'The user declined to save the dagboard.', isError: true });
    expect(((await write.answer)!.result as { isError: boolean }).isError).toBe(true);
    // Text that isn't JSON, such as an error's message, is the answer's output as it is
    expect((await write.answer)!.result).toEqual({
      content: [{ type: 'text', text: 'The user declined to save the dagboard.' }],
      structuredContent: { operation: 'save_dagboard', call: 'c', ranInTab: true, output: 'The user declined to save the dagboard.' },
      isError: true,
    });

    // The import's data files and import_bundle: a write that isn't confirmed, and one that saves nothing
    call('start_import', { files: null });
    expect(await tab.next()).toMatchObject({ name: 'start_import', confirm: false, readOnly: false });
    call('import_bundle', {});
    expect(await tab.next()).toMatchObject({ name: 'import_bundle', confirm: false, readOnly: false });
    expect(logged.join('\n')).not.toMatch(/secret|nodes|declined/);
  });

  it("go to the tab for every tool the app runs, but read_instructions, which the server answers itself", async () => {
    const { call, paired } = await relayed();
    const { tab } = await paired();
    const instructions = await call('read_instructions', { sections: ['widgets'] }).answer;
    expect((instructions!.result as { content: { text: string }[] }).content[0]!.text).toContain('#');
    expect(tab.unread).toEqual([]);
    for (const [i, { name }] of APP_OPERATIONS.entries()) {
      call(name);
      expect(await tab.next(), name).toMatchObject({ type: 'call', id: `r${i + 1}`, name });
    }
  });

  it('run one at a time per tool, while other tools go on', async () => {
    const { call, paired } = await relayed();
    const { tab } = await paired();
    const first = call('compute_dag', { n: 1 });
    const second = call('compute_dag', { n: 2 });
    const other = call('list_dagboards');
    expect(await tab.next()).toMatchObject({ id: 'r1', arguments: { n: 1 } });
    expect(await tab.next()).toMatchObject({ id: 'r2', name: 'list_dagboards' });
    await new Promise((done) => setTimeout(done, 20));
    expect(tab.unread).toEqual([]);
    tab.send({ type: 'result', id: 'r2', text: '[]', isError: false });
    await other.answer;
    tab.send({ type: 'result', id: 'r1', text: 'one', isError: false });
    expect(await tab.next()).toMatchObject({ id: 'r3', arguments: { n: 2 } });
    tab.send({ type: 'result', id: 'r3', text: 'two', isError: false });
    const texts = await Promise.all([first.answer, second.answer].map(async (answer) => ((await answer)!.result as { content: { text: string }[] }).content[0]!.text));
    expect(texts).toEqual(['one', 'two']);
  });

  it('answer an error when the tab disconnects mid-call, and as with no tab after', async () => {
    const { relay, call, paired } = await relayed();
    const { tab } = await paired();
    const read = call('list_dagboards');
    await tab.next();
    tab.close();
    expect((await read.answer)!.result).toEqual({
      content: [{
        type: 'text',
        text: "The user's dagboard.ai tab disconnected before “List dagboards” finished, so it may or may not have run. Ask the user to check in the app, and to reconnect it, before calling it again.",
      }],
      structuredContent: expect.objectContaining({ ranInTab: true }),
      isError: true,
    });
    expect(relay.connected()).toBe(false);
    const after = await call('list_dagboards').answer;
    expect((after!.result as { structuredContent: unknown }).structuredContent).toEqual({ operation: 'list_dagboards', call: 'c', note: expect.any(String) });
  });

  it("time out, which cancels the call in the tab, whose late result goes nowhere", async () => {
    const { call, paired } = await relayed({ callTimeoutMs: 50 });
    const { tab } = await paired();
    const slow = call('compute_dag');
    await tab.next();
    expect(await tab.next()).toEqual({ type: 'cancel', id: 'r1', reason: 'timeout' });
    const { content, isError } = (await slow.answer)!.result as { content: { text: string }[]; isError: boolean };
    expect([content[0]!.text, isError]).toEqual(["“Compute a dagboard” didn't finish in the user's dagboard.ai tab within 0 seconds, so it was stopped, and may have run in part.", true]);
    tab.send({ type: 'result', id: 'r1', text: 'late', isError: false });
    // The next call of the tool goes on
    call('compute_dag');
    expect(await tab.next()).toMatchObject({ type: 'call', id: 'r2' });
  });

  it("stop when the client cancels them, in the tab, with no answer, and a queued one never reaches it", async () => {
    const { call, cancel, paired } = await relayed();
    const { tab } = await paired();
    const running = call('compute_dag');
    const queued = call('compute_dag');
    await tab.next();
    await cancel(queued.id);
    expect(await queued.answer).toBeUndefined();
    await cancel(running.id);
    expect(await tab.next()).toEqual({ type: 'cancel', id: 'r1', reason: 'cancelled' });
    expect(await running.answer).toBeUndefined();
    await new Promise((done) => setTimeout(done, 20));
    expect(tab.unread).toEqual([]);
  });

  it('ignore a message type the version doesn\'t know, and a result for no call', async () => {
    const { call, paired } = await relayed();
    const { tab } = await paired();
    tab.send({ type: 'status', busy: true });
    tab.send({ type: 'result', id: 'nope', text: '', isError: false });
    const read = call('list_dagboards');
    await tab.next();
    tab.send({ type: 'result', id: 'r1', text: '[]', isError: false });
    expect(((await read.answer)!.result as { isError: boolean }).isError).toBe(false);
  });
});

describe('with no tab', () => {
  it('every tool answers as the endpoint does with no relay', async () => {
    const { call } = await relayed();
    const plain = createEndpoint({ appBase: APP, callId: () => 'c' });
    for (const { name } of APP_OPERATIONS) {
      const relayedAnswer = await call(name).answer;
      expect(relayedAnswer!.result, name).toEqual(
        (await plain.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } }))!.result,
      );
    }
  });
});

describe('the token file', () => {
  it("keeps the hash for the user alone, and reads nothing from a file that isn't one", () => {
    const folder = mkdtempSync(join(tmpdir(), 'mcp-relay-'));
    try {
      const path = join(folder, 'config', 'dagboard-mcp', 'relay.json');
      const store = fileTokenStore(path);
      expect(store.read()).toBeUndefined();
      store.write('a'.repeat(64));
      expect(store.read()).toBe('a'.repeat(64));
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ tokenSha256: 'a'.repeat(64) });
      if (process.platform !== 'win32') {
        expect(statSync(path).mode & 0o777).toBe(0o600);
        expect(statSync(join(folder, 'config', 'dagboard-mcp')).mode & 0o777).toBe(0o700);
      }
      store.write('not hex');
      expect(store.read()).toBeUndefined();
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
