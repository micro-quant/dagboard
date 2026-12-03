// The endpoint's JSON-RPC: the tool tests it shares with the account service's hosted
// endpoint (endpoint-testing.ts), on the endpoint itself, then what only a connection that lasts
// shows: what initialize learns of whether the client shows apps, and a call's answer with no word
// on where the app is for one that does; each call's random id by default; and an empty
// batch, which only a message on its own can be.
import { APP_RESOURCE_MIME_TYPE } from '@microquant/contracts/mcp-app';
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
