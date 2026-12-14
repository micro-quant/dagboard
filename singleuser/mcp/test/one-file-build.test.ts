// The one_file_build variant on the endpoint: off unless the endpoint is told to turn it on, as
// MCP_VARIANTS does, when the tools, the server's instructions and every answer are as they are
// without it. On, it adds build_from_module after the other tools, a write that saves a dagboard
// as save_dagboard does, gives get_dagboard its as_module, and puts the guide to the module format
// after the server's instructions.
import { addedGuide, operationIn } from '@microquant/contracts/ai';
import { APP_RESOURCE_URI, APP_VARIANTS, BUILD_FROM_MODULE, ENDPOINT_OPERATIONS, ONE_FILE_BUILD, OPT_IN_VARIANTS } from '@microquant/contracts/mcp-app';
import { describe, expect, it } from 'vitest';
import { createEndpoint, serverInstructions, toolOf, type EndpointOptions } from '../src/endpoint.ts';
import { settingsFrom } from '../src/settings.ts';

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

// The tools as the endpoint served them before the variant: the endpoint's operations, as the app's variants change them
const DEFAULT_TOOLS = ENDPOINT_OPERATIONS.map((operation) => toolOf(operationIn(operation, APP_VARIANTS)));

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
  }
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
    expect(result).toMatchObject({ structuredContent: { operation: BUILD_FROM_MODULE, call: 'c1' }, isError: false });
    expect((result as { content: { text: string }[] }).content[0]!.text).toMatch(/^dagboard\.ai runs “Build a dagboard from a module” in the user's browser, in the app this client shows with the call, once the user confirms it there\./);
  });

  it('is turned on by MCP_VARIANTS, which refuses a variant there is none of', () => {
    expect(settingsFrom([], { MCP_VARIANTS: ' one_file_build ,one_file_build' }, '/home/me').variants).toEqual([ONE_FILE_BUILD]);
    expect(() => settingsFrom([], { MCP_VARIANTS: 'nope' })).toThrow("MCP_VARIANTS must name variants of one_file_build, and nope isn't one");
    expect(() => createEndpoint({ variants: ['engine_fills'] })).toThrow('the endpoint has no variant engine_fills to turn on: it has one_file_build');
  });
});
