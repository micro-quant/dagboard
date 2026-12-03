// The server over stdio: in the test's process, a client that initializes, lists the tools,
// prompts and resources, calls a tool and reads the UI resource it names, which loads the app from
// its files; a batch, a line that isn't JSON, and the end of the input. Then as users run it: the
// npm package, packed and run with npx from its tarball in a folder with nothing else, over stdio
// and with --http on 127.0.0.1, or on a port another program has; and Claude Desktop's extension,
// packed with mcpb and unpacked.
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { unpackExtension } from '@anthropic-ai/mcpb';
import { instructionSections } from '@microquant/contracts/ai';
import { APP_RESOURCE_MIME_TYPE, APP_RESOURCE_URI, ENDPOINT_OPERATIONS, readAnswer } from '@microquant/contracts/mcp-app';
import { DEFAULT_RELAY_PORT } from '@microquant/contracts/mcp-relay';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LEGAL_FILES, mcpbManifest, packMcpb } from '../build/mcpb.ts';
import { createEndpoint, PROTOCOL_VERSIONS, SERVER_INFO, UI_EXTENSION } from '../src/endpoint.ts';
import { serveStdio } from '../src/stdio.ts';

const PACKAGE = resolve(fileURLToPath(new URL('..', import.meta.url)));
const SHOWS_APPS = { extensions: { [UI_EXTENSION]: { mimeTypes: [APP_RESOURCE_MIME_TYPE] } } };

type Message = { id?: unknown; result?: Record<string, unknown>; error?: { code: number } };

/** A client of the lines on `output`, which writes its requests to `input`, until `child`, if any, exits. */
function client(input: NodeJS.WritableStream, output: NodeJS.ReadableStream, child?: ChildProcessWithoutNullStreams) {
  const waiting = new Map<unknown, [(message: Message) => void, (error: Error) => void]>();
  let stderr = '';
  child?.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  child?.on('exit', (code) => {
    for (const [, fail] of waiting.values()) {
      fail(new Error(`the server exited with ${code}: ${stderr}`));
    }
  });
  const lines: unknown[] = [];
  let rest = '';
  output.on('data', (chunk: Buffer) => {
    rest += chunk.toString();
    let end;
    while ((end = rest.indexOf('\n')) >= 0) {
      const message = JSON.parse(rest.slice(0, end)) as Message;
      rest = rest.slice(end + 1);
      lines.push(message);
      const id = Array.isArray(message) ? 'batch' : message.id;
      waiting.get(id)?.[0](message);
      waiting.delete(id);
    }
  });
  let next = 0;
  const ask = (method: string, params?: unknown): Promise<Message> => {
    const id = ++next;
    const answer = new Promise<Message>((done, fail) => waiting.set(id, [done, fail]));
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, ...(params !== undefined && { params }) })}\n`);
    return answer;
  };
  const result = async (method: string, params?: unknown) => {
    const { result, error } = await ask(method, params);
    expect(error).toBeUndefined();
    return result!;
  };
  return { ask, result, lines };
}

/** What every way of running the server answers, as the hosted endpoint did. */
async function expectServes(result: ReturnType<typeof client>['result']) {
  const initialized = await result('initialize', { protocolVersion: PROTOCOL_VERSIONS[0], capabilities: SHOWS_APPS, clientInfo: { name: 'test', version: '1' } });
  expect(initialized).toMatchObject({ protocolVersion: PROTOCOL_VERSIONS[0], serverInfo: SERVER_INFO, capabilities: { tools: {}, prompts: {}, resources: {} } });
  const { tools } = (await result('tools/list')) as { tools: { name: string; _meta?: { ui: { resourceUri: string } } }[] };
  expect(tools.map(({ name }) => name)).toEqual(ENDPOINT_OPERATIONS.map(({ name }) => name));
  const { prompts } = (await result('prompts/list')) as { prompts: { name: string }[] };
  expect(prompts.map(({ name }) => name)).toEqual(instructionSections.map(({ id }) => id));
  const { resources } = (await result('resources/list')) as { resources: { uri: string }[] };
  expect(resources[0]!.uri).toBe(APP_RESOURCE_URI);
  return tools;
}

describe('stdio', () => {
  it('serves a client that calls a tool and reads the UI resource it names, which loads the app from its files', async () => {
    const [input, output] = [new PassThrough(), new PassThrough()];
    const served = serveStdio(createEndpoint({ appBase: 'https://app.example/' }), input, output);
    const { result } = client(input, output);
    const tools = await expectServes(result);

    const called = await result('tools/call', { name: 'compute_dag', arguments: { dagboard_json: '{}' } });
    expect(readAnswer(called.structuredContent)).toMatchObject({ operation: 'compute_dag' });
    // This client said in initialize that it shows apps, so no note on where the app is
    expect(called.structuredContent).not.toHaveProperty('note');
    const uri = tools.find(({ name }) => name === 'compute_dag')!._meta!.ui.resourceUri;
    const { contents } = (await result('resources/read', { uri })) as { contents: { mimeType: string; text: string }[] };
    expect(contents[0]!.mimeType).toBe(APP_RESOURCE_MIME_TYPE);
    expect(contents[0]!.text).toContain('<script type="module" src="https://app.example/mcp-app/app.js"></script>');

    input.end();
    await served;
  });

  it("answers a batch, a line that isn't JSON, and nothing for notifications or blank lines", async () => {
    const [input, output] = [new PassThrough(), new PassThrough()];
    const logged: string[] = [];
    const served = serveStdio(createEndpoint(), input, output, { log: (line) => logged.push(line) });
    const { lines } = client(input, output);
    input.write('\n{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    input.write('[{"jsonrpc":"2.0","id":"a","method":"ping"},{"jsonrpc":"2.0","method":"notifications/initialized"}]\n');
    input.write('{"jsonrpc":\n');
    input.end();
    await served;
    await new Promise((done) => setImmediate(done));
    // Each answer goes once it's ready, so in any order
    expect(lines).toHaveLength(2);
    expect(lines).toEqual(expect.arrayContaining([
      [{ jsonrpc: '2.0', id: 'a', result: {} }],
      { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } },
    ]));
    expect(logged).toEqual(['A line of the input is not JSON']);
  });
});

/** Starts `command` as a client starts the server, and stops it at the end of the test. */
function started(command: string, args: string[], cwd: string, env: Record<string, string> = {}): ChildProcessWithoutNullStreams {
  return spawn(command, args, {
    cwd,
    // The relay on a port of its own, so no test waits on another's or the machine's 8787
    env: { PATH: process.env.PATH!, HOME: cwd, npm_config_cache: join(cwd, '.npm'), npm_config_update_notifier: 'false', MCP_RELAY_PORT: '0', ...env },
    shell: process.platform === 'win32',
  });
}

describe('as users run it', () => {
  let folder: string;
  let tarball: string;
  const children: ChildProcessWithoutNullStreams[] = [];

  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'mcp-package-'));
    // npm pack builds the bundle first (prepack), and packs only what package.json's files name
    const packed = spawnSync('npm', ['pack', '--pack-destination', folder, '--json'], { cwd: PACKAGE, encoding: 'utf8', shell: process.platform === 'win32' });
    expect(packed.status, packed.stderr).toBe(0);
    const [{ filename, files }] = JSON.parse(packed.stdout) as [{ filename: string; files: { path: string }[] }];
    expect(files.map(({ path }) => path).sort()).toEqual(['LICENSE', 'NOTICE', 'README.md', 'dist/server.mjs', 'package.json']);
    tarball = join(folder, filename);
  }, 60_000);

  afterAll(() => {
    for (const child of children) {
      child.kill('SIGTERM');
    }
    rmSync(folder, { recursive: true, force: true });
  });

  it("answers over stdio from npx, in a folder with no node_modules, with the relay and its pairing code on stderr, and that the app won't reach a relay on another port", async () => {
    const run = mkdtempSync(join(folder, 'run-'));
    // As `npx @micro-quant/mcp` runs the package's one command, from the registry's tarball
    const child = started('npx', ['--yes', `file:${tarball}`], run, { MCP_APP_BASE: 'https://app.example/' });
    children.push(child);
    const relayed = new Promise<RegExpExecArray>((done) => {
      let text = '';
      child.stderr.on('data', (chunk: Buffer) => {
        text += chunk.toString();
        const found = /relay at (ws:\/\/127\.0\.0\.1:\d+\/relay), for your dagboard\.ai tab at https:\/\/app\.example\. To pair the tab, enter the code ([0-9A-Z]{4}-[0-9A-Z]{4})/.exec(text);
        // The relay is on a free port, which the app's tab doesn't connect to
        if (found && text.includes(`dagboard.ai's app connects to the relay on port ${DEFAULT_RELAY_PORT} only, so its tab won't reach this one`)) {
          done(found);
        }
      });
    });
    const { result } = client(child.stdin, child.stdout, child);
    await expectServes(result);
    // Only for the app's page
    const refused = await fetch((await relayed)[1]!.replace('ws:', 'http:'));
    expect(refused.status).toBe(426);
    const { contents } = (await result('resources/read', { uri: APP_RESOURCE_URI })) as { contents: { text: string }[] };
    expect(contents[0]!.text).toContain('src="https://app.example/mcp-app/app.js"');
    child.stdin.end();
    expect(await new Promise((done) => child.on('exit', done))).toBe(0);
  }, 60_000);

  it('serves Streamable HTTP on 127.0.0.1 with --http', async () => {
    const run = mkdtempSync(join(folder, 'run-'));
    const child = started('npx', ['--yes', `file:${tarball}`, '--http', '--port', '0'], run);
    children.push(child);
    const url = await new Promise<string>((done, fail) => {
      let text = '';
      child.stderr.on('data', (chunk: Buffer) => {
        text += chunk.toString();
        const found = /at (http:\/\/127\.0\.0\.1:\d+\/mcp)/.exec(text);
        if (found) {
          done(found[1]!);
        }
      });
      child.on('exit', (code) => fail(new Error(`the server exited with ${code}: ${text}`)));
    });
    const answer = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(((await answer.json()) as { result: { tools: unknown[] } }).result.tools).toHaveLength(ENDPOINT_OPERATIONS.length);
  }, 60_000);

  it('stops with one line saying what to do when the port for --http is taken', async () => {
    const run = mkdtempSync(join(folder, 'run-'));
    const taken = createServer();
    await new Promise<void>((done) => taken.listen(0, '127.0.0.1', done));
    const { port } = taken.address() as AddressInfo;
    try {
      const child = started('npx', ['--yes', `file:${tarball}`, '--http', '--port', String(port)], run);
      children.push(child);
      let text = '';
      child.stderr.on('data', (chunk: Buffer) => (text += chunk.toString()));
      expect(await new Promise((done) => child.on('exit', done))).toBe(1);
      expect(text).toContain(`can't listen on port ${port}, which another program uses: pick another with --port`);
      expect(text).not.toContain('Unhandled');
    } finally {
      taken.close();
    }
  }, 60_000);

  it("packs Claude Desktop's extension, whose manifest runs the bundle with node over stdio", async () => {
    const out = join(folder, 'dagboard-ai.mcpb');
    await packMcpb({ bundle: join(PACKAGE, 'dist', 'server.mjs'), out, work: join(folder, 'mcpb') });
    const unpacked = join(folder, 'unpacked');
    expect(await unpackExtension({ mcpbPath: out, outputDir: unpacked, silent: true })).toBe(true);
    expect(readdirSync(unpacked).sort()).toEqual(['LICENSE', 'NOTICE', 'manifest.json', 'server']);
    for (const file of LEGAL_FILES) {
      expect(readFileSync(join(unpacked, file), 'utf8')).toBe(readFileSync(join(PACKAGE, file), 'utf8'));
    }
    const { version } = JSON.parse(readFileSync(join(PACKAGE, 'package.json'), 'utf8')) as { version: string };
    const manifest = JSON.parse(readFileSync(join(unpacked, 'manifest.json'), 'utf8')) as ReturnType<typeof mcpbManifest> & { server: { mcp_config: { args: string[] } } };
    expect(manifest).toEqual(mcpbManifest(version));
    expect(version).toBe(SERVER_INFO.version);

    // As Claude Desktop starts it, with ${__dirname} the unpacked folder
    const args = manifest.server.mcp_config.args.map((arg) => arg.replace('${__dirname}', unpacked));
    const child = started(process.execPath, args, folder);
    children.push(child);
    await expectServes(client(child.stdin, child.stdout, child).result);
    child.stdin.end();
  }, 60_000);
});
