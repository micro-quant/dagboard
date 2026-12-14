// The endpoint's JSON-RPC: the tool tests it shares with the account service's hosted
// endpoint (endpoint-testing.ts), on the endpoint itself, then what only a connection that lasts
// shows: what initialize learns of whether the client shows apps, and a call's answer with no word
// on where the app is for one that does; each call's random id by default; and an empty
// batch, which only a message on its own can be. Then create_functions, a write that replaces no
// brick, and build_dagboard, a write that saves a dagboard as save_dagboard does, and what each adds
// to the tools a conversation sends.
import { operationIn } from '@microquant/contracts/ai';
import { APP_RESOURCE_MIME_TYPE, APP_VARIANTS, ENDPOINT_OPERATIONS } from '@microquant/contracts/mcp-app';
import { describe, expect, it } from 'vitest';
import { createEndpoint, INVALID_REQUEST, showsApps, UI_EXTENSION, type Connection } from '../src/endpoint.ts';
import { endpointCases } from '../src/endpoint-testing.ts';

endpointCases((options) => {
  const server = createEndpoint(options);
  return (message) => server.handle(message, {});
});

describe('a connection that lasts', () => {
  function endpoint(connection: Connection) {
    let calls = 0;
    const server = createEndpoint({ callId: () => `c${++calls}` });
    return async (method: string, params?: unknown) => {
      const answer = await server.handle({ jsonrpc: '2.0', id: 1, method, ...(params !== undefined && { params }) }, connection);
      expect(answer?.error).toBeUndefined();
      return answer!.result as Record<string, unknown>;
    };
  }

  it('learns from initialize whether the client shows apps, as the MCP Apps extension has it say', async () => {
    const connection: Connection = {};
    const result = endpoint(connection);
    const { instructions } = await result('initialize', { capabilities: { extensions: { [UI_EXTENSION]: { mimeTypes: [APP_RESOURCE_MIME_TYPE] } } } });
    expect(connection.showsApps).toBe(true);
    expect(instructions).not.toContain('If this client shows no app');
    // The user is in the client while a write waits for them in the app
    expect(instructions).toContain('A write runs only once the user confirms it in the app, and its call waits for that: before you make one, tell the user to confirm it in dagboard.ai.');
    expect((await result('tools/call', { name: 'list_dagboards' })).structuredContent).toEqual({ operation: 'list_dagboards', call: 'c1' });
    await result('initialize', { capabilities: {} });
    expect(connection.showsApps).toBe(false);
    expect(showsApps({ extensions: { [UI_EXTENSION]: { mimeTypes: ['text/html'] } } })).toBe(false);
    expect(showsApps({ extensions: { [UI_EXTENSION]: {} } })).toBe(false);
    expect(showsApps(undefined)).toBe(false);
  });

  it('answers a call with no word on where the app is, for a client that shows apps', async () => {
    const result = endpoint({ showsApps: true });
    expect(await result('tools/call', { name: 'compute_dag', arguments: { dagboard_json: '{"secret": 42}' } })).toEqual({
      content: [{ type: 'text', text: 'dagboard.ai runs “Compute a dagboard” in the user\'s browser, in the app this client shows with the call. The app tells you what came of it once it has run.' }],
      structuredContent: { operation: 'compute_dag', call: 'c1' },
      isError: false,
    });
  });
});

describe('JSON-RPC', () => {
  it('gives each call a random id by default', async () => {
    const server = createEndpoint();
    const id = async () => ((await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_dagboards' } }))!.result as { structuredContent: { call: string } }).structuredContent.call;
    const [a, b] = [await id(), await id()];
    expect(a).toMatch(/^[0-9a-f-]{36}$/);
    expect(a).not.toBe(b);
  });

  it('refuses an array as one message', async () => {
    expect(await createEndpoint().handle([])).toEqual({ jsonrpc: '2.0', id: null, error: { code: INVALID_REQUEST, message: 'Invalid Request' } });
  });
});

describe('create_functions', () => {
  async function tools() {
    const answer = await createEndpoint().handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, {});
    return (answer!.result as { tools: Record<string, unknown>[] }).tools;
  }

  it('is listed after search_functions, a write that replaces no brick, which the user confirms in the app', async () => {
    const listed = await tools();
    const names = listed.map(({ name }) => name);
    expect(names.indexOf('create_functions')).toBe(names.indexOf('search_functions') + 1);
    const createAll = ENDPOINT_OPERATIONS.find(({ name }) => name === 'create_functions')!;
    expect(listed.find(({ name }) => name === 'create_functions')).toMatchObject({
      title: 'Create bricks',
      description: operationIn(createAll, APP_VARIANTS).description,
      inputSchema: createAll.inputSchema,
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
    });
    const server = createEndpoint({ callId: () => 'c1' });
    const answer = await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_functions', arguments: { bricks: [] } } }, { showsApps: true });
    expect((answer!.result as { content: { text: string }[] }).content[0]!.text).toBe(
      'dagboard.ai runs “Create bricks” in the user\'s browser, in the app this client shows with the call, once the user confirms it there. The app tells you what came of it once it has run.',
    );
  });

  it("adds at most 1,600 characters to the JSON of the tools' names, titles, descriptions and input schemas", () => {
    // Every client that loads the tools sends them with each request
    const size = (operations: typeof ENDPOINT_OPERATIONS) =>
      JSON.stringify(operations.map(({ name, title, description, inputSchema }) => ({ name, title, description, inputSchema }))).length;
    expect(size(ENDPOINT_OPERATIONS) - size(ENDPOINT_OPERATIONS.filter(({ name }) => name !== 'create_functions'))).toBeLessThanOrEqual(1_600);
  });
});

describe('build_dagboard', () => {
  async function tools() {
    const answer = await createEndpoint().handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, {});
    return (answer!.result as { tools: Record<string, unknown>[] }).tools;
  }

  it('is listed after create_functions, a write that may replace a dagboard, as save_dagboard is, which the user confirms in the app', async () => {
    const listed = await tools();
    const names = listed.map(({ name }) => name);
    expect(names.indexOf('build_dagboard')).toBe(names.indexOf('create_functions') + 1);
    const buildAll = ENDPOINT_OPERATIONS.find(({ name }) => name === 'build_dagboard')!;
    expect(listed.find(({ name }) => name === 'build_dagboard')).toMatchObject({
      title: 'Build a dagboard',
      description: operationIn(buildAll, APP_VARIANTS).description,
      inputSchema: buildAll.inputSchema,
      annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: true },
    });
    const server = createEndpoint({ callId: () => 'c1' });
    const answer = await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'build_dagboard', arguments: { resource_id: 'sales', bricks: null, dagboard: {} } } }, { showsApps: true });
    expect((answer!.result as { content: { text: string }[] }).content[0]!.text).toBe(
      'dagboard.ai runs “Build a dagboard” in the user\'s browser, in the app this client shows with the call, once the user confirms it there. The app tells you what came of it once it has run.',
    );
  });

  it("adds at most 2,500 characters to the JSON of the tools' names, titles, descriptions and input schemas", () => {
    // Every client that loads the tools sends them with each request
    const size = (operations: typeof ENDPOINT_OPERATIONS) =>
      JSON.stringify(operations.map(({ name, title, description, inputSchema }) => ({ name, title, description, inputSchema }))).length;
    expect(size(ENDPOINT_OPERATIONS) - size(ENDPOINT_OPERATIONS.filter(({ name }) => name !== 'build_dagboard'))).toBeLessThanOrEqual(2_500);
  });
});
