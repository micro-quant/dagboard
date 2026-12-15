// The one_file_build variant on the endpoint: off unless the endpoint is told to turn it on, as
// MCP_VARIANTS does, when the tools, the server's instructions and every answer are as they are
// without it. On, it adds build_from_module after the other tools, a write that saves a dagboard
// as save_dagboard does, gives get_dagboard its as_module, and puts the guide to the module format
// after the server's instructions, and marks each call it sends the app with the variant, in its
// answer and in the relay's call message, without which the app runs nothing that the variant adds.
import { addedGuide, type Operation } from '@microquant/contracts/ai';
import { APP_RESOURCE_URI, APP_VARIANTS, BUILD_FROM_MODULE, ENDPOINT_OPERATIONS, mcpOperationIn, ONE_FILE_BUILD, OPT_IN_VARIANTS } from '@microquant/contracts/mcp-app';
import { describe, expect, it, vi } from 'vitest';
import { createEndpoint, noAppText, serverInstructions, toolOf, type EndpointOptions, type ToolRelay } from '../src/endpoint.ts';
import { settingsFrom } from '../src/settings.ts';
import { tabCalls } from '../src/tab.ts';
import type { WebSocketConnection } from '../src/websocket.ts';

const APP_BASE = 'https://dagboard.ai/';

function endpoint(options: EndpointOptions = {}) {
  let calls = 0;
  const server = createEndpoint({ callId: () => `c${++calls}`, ...options });
  return async (method: string, params?: unknown) => (await server.handle({ jsonrpc: '2.0', id: 1, method, ...(params !== undefined && { params }) }, {}))!;
}

async function served(options: EndpointOptions = {}) {
  const call = endpoint(options);
  const tools = ((await call('tools/list')).result as { tools: Record<string, unknown>[] }).tools;
  const instructions = ((await call('initialize', { capabilities: {} })).result as { instructions: string }).instructions;
  return { call, tools, instructions };
}

// The tools as the endpoint served them before the variant: the endpoint's operations, as the app's variants change them for an MCP client
const DEFAULT_TOOLS = ENDPOINT_OPERATIONS.map((operation) => toolOf(mcpOperationIn(operation, APP_VARIANTS)));

// A relay whose tab is connected, which records each call it's handed
function fakeRelay() {
  const call = vi.fn<ToolRelay['call']>(async () => ({ text: '{"ok":true}', isError: false }));
  return { relay: { connected: () => true, call } satisfies ToolRelay, call };
}

// The call messages that a tab's calls send it
function sentCalls() {
  const sent: unknown[] = [];
  const connection: WebSocketConnection = { send: (text) => void sent.push(JSON.parse(text)), close: () => {}, onMessage: () => {}, onClose: () => {}, closed: false };
  return { calls: tabCalls(connection, { callTimeoutMs: 60_000, callId: () => 'r1' }), sent };
}

describe('one_file_build off', () => {
  it('is off by default, and none of the variants the app turns on', () => {
    expect(OPT_IN_VARIANTS).toEqual([ONE_FILE_BUILD]);
    expect(APP_VARIANTS).not.toContain(ONE_FILE_BUILD);
    expect(settingsFrom([], {}, '/home/me')).not.toHaveProperty('variants');
    expect(settingsFrom([], { MCP_VARIANTS: ' , ' }, '/home/me')).not.toHaveProperty('variants');
  });

  for (const [what, options] of [['by default', {}], ['with no variants', { variants: [] }]] as const) {
    it(`serves the same tools, instructions and answers as without it, ${what}`, async () => {
      const { call, tools, instructions } = await served(options);
      expect(tools).toEqual(DEFAULT_TOOLS);
      expect(tools.map(({ name }) => name)).not.toContain(BUILD_FROM_MODULE);
      expect(JSON.stringify(tools)).not.toContain('as_module');
      expect(instructions).toBe(serverInstructions(APP_BASE, false));
      expect(instructions).not.toContain(BUILD_FROM_MODULE);
      expect(await call('tools/call', { name: BUILD_FROM_MODULE, arguments: { resource_id: 'sales', module: 'x', runtime: null } })).toEqual({
        jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'Unknown tool: build_from_module' },
      });
      expect((await call('tools/call', { name: 'get_dagboard', arguments: { resource_id: 'sales' } })).result).toEqual((await endpoint()('tools/call', { name: 'get_dagboard', arguments: { resource_id: 'sales' } })).result);
      expect((await call('tools/call', { name: 'start_import', arguments: {} })).result).toMatchObject({ structuredContent: { operation: 'start_import' } });
    });

    it(`answers get_dagboard with as_module as it answers any argument it doesn't take, unmarked, ${what}`, async () => {
      const { call } = await served(options);
      const { result } = await call('tools/call', { name: 'get_dagboard', arguments: { resource_id: 'sales', with_code: null, as_module: true } });
      expect(result).toMatchObject({ isError: false });
      expect((result as { structuredContent: unknown }).structuredContent).toEqual({ operation: 'get_dagboard', call: 'c1', note: noAppText(APP_BASE) });
    });

    it(`hands the relay its calls unmarked, and refuses build_from_module before the relay, ${what}`, async () => {
      const { relay, call: relayed } = fakeRelay();
      const call = endpoint({ ...options, relay });
      await call('tools/call', { name: 'get_dagboard', arguments: { resource_id: 'sales', as_module: true } });
      expect(relayed).toHaveBeenCalledTimes(1);
      expect(relayed.mock.calls[0]).toHaveLength(3);
      expect(relayed.mock.calls[0]![1]).toEqual({ resource_id: 'sales', as_module: true });
      expect(await call('tools/call', { name: BUILD_FROM_MODULE, arguments: { resource_id: 'sales', module: 'x', runtime: null } })).toEqual({
        jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'Unknown tool: build_from_module' },
      });
      expect(relayed).toHaveBeenCalledTimes(1);
    });
  }

  it("sends the tab a call message without variants when it's handed none", () => {
    const { calls, sent } = sentCalls();
    const getDagboard = ENDPOINT_OPERATIONS.find(({ name }) => name === 'get_dagboard') as Operation<string>;
    void calls.run(getDagboard, { resource_id: 'sales', as_module: true });
    void calls.run(getDagboard, { resource_id: 'sales' }, undefined, []);
    expect(sent).toEqual([
      { type: 'call', id: 'r1', name: 'get_dagboard', arguments: { resource_id: 'sales', as_module: true }, confirm: false, readOnly: true },
      { type: 'call', id: 'r1', name: 'get_dagboard', arguments: { resource_id: 'sales' }, confirm: false, readOnly: true },
    ]);
  });
});

describe('one_file_build on', () => {
  it('adds build_from_module after the other tools, a write that saves a dagboard, and as_module to get_dagboard', async () => {
    const { tools } = await served({ variants: [ONE_FILE_BUILD] });
    expect(tools.map(({ name }) => name)).toEqual([...DEFAULT_TOOLS.map(({ name }) => name), BUILD_FROM_MODULE]);
    // Every tool but get_dagboard is as it was
    expect(tools.slice(0, -1).filter(({ name }) => name !== 'get_dagboard')).toEqual(DEFAULT_TOOLS.filter(({ name }) => name !== 'get_dagboard'));
    const build = tools.at(-1)!;
    expect(build).toMatchObject({
      name: BUILD_FROM_MODULE, title: 'Build a dagboard from a module',
      inputSchema: { type: 'object', required: ['resource_id', 'module', 'runtime', 'detail'], additionalProperties: false },
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: true },
      _meta: { ui: { resourceUri: APP_RESOURCE_URI } },
    });
    const getDagboard = tools.find(({ name }) => name === 'get_dagboard') as { description: string; inputSchema: { properties: Record<string, unknown>; required: string[] } };
    expect(getDagboard.inputSchema.required).toEqual(['resource_id', 'with_code', 'as_module']);
    expect(getDagboard.inputSchema.properties.as_module).toMatchObject({ type: ['boolean', 'null'] });
    expect(getDagboard.description).toContain('With as_module true, the result is the dagboard as the Python module build_from_module takes');
  });

  it('puts the guide to the module format after the server instructions', async () => {
    const { instructions } = await served({ variants: [ONE_FILE_BUILD] });
    const guide = addedGuide([ONE_FILE_BUILD]);
    expect(guide).toMatch(/^## Building from one module\n/);
    expect(instructions).toBe(`${serverInstructions(APP_BASE, false)}${guide}\n`);
  });

  it('answers a call of build_from_module as any call the app runs, once the user confirms it there', async () => {
    const { call } = await served({ variants: [ONE_FILE_BUILD] });
    const { result } = await call('tools/call', { name: BUILD_FROM_MODULE, arguments: { resource_id: 'sales', module: 'from dagboard import brick\n', runtime: null } });
    expect(result).toMatchObject({ structuredContent: { operation: BUILD_FROM_MODULE, call: 'c1', variants: [ONE_FILE_BUILD] }, isError: false });
    expect((result as { content: { text: string }[] }).content[0]!.text).toMatch(/^dagboard\.ai runs “Build a dagboard from a module” in the user's browser, in the app this client shows with the call, once the user confirms it there\./);
  });

  it('marks every call it sends the app with the variant, in its answer and through the relay', async () => {
    const { call } = await served({ variants: [ONE_FILE_BUILD, ONE_FILE_BUILD] });
    const { result } = await call('tools/call', { name: 'get_dagboard', arguments: { resource_id: 'sales', with_code: null, as_module: true } });
    expect((result as { structuredContent: unknown }).structuredContent).toEqual({ operation: 'get_dagboard', call: 'c1', note: noAppText(APP_BASE), variants: [ONE_FILE_BUILD] });
    const { relay, call: relayed } = fakeRelay();
    const viaRelay = endpoint({ variants: [ONE_FILE_BUILD], relay });
    const module = { resource_id: 'sales', module: 'x', runtime: null, detail: null };
    expect((await viaRelay('tools/call', { name: BUILD_FROM_MODULE, arguments: module })).result).toMatchObject({ isError: false });
    expect(relayed).toHaveBeenCalledWith(expect.objectContaining({ name: BUILD_FROM_MODULE }), module, expect.any(AbortSignal), [ONE_FILE_BUILD]);
    const { calls, sent } = sentCalls();
    void calls.run(relayed.mock.calls[0]![0], module, undefined, [ONE_FILE_BUILD]);
    expect(sent).toEqual([{ type: 'call', id: 'r1', name: BUILD_FROM_MODULE, arguments: module, confirm: true, readOnly: false, variants: [ONE_FILE_BUILD] }]);
  });

  it('is turned on by MCP_VARIANTS, which refuses a variant there is none of', () => {
    expect(settingsFrom([], { MCP_VARIANTS: ' one_file_build ,one_file_build' }, '/home/me').variants).toEqual([ONE_FILE_BUILD]);
    expect(() => settingsFrom([], { MCP_VARIANTS: 'nope' })).toThrow("MCP_VARIANTS must name variants of one_file_build, and nope isn't one");
    expect(() => createEndpoint({ variants: ['engine_fills'] })).toThrow('the endpoint has no variant engine_fills to turn on: it has one_file_build');
  });
});
