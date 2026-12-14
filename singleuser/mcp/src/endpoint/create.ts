// The endpoint itself: its MCP methods, and the answer to each JSON-RPC message.
import { randomUUID } from 'node:crypto';
import { addedGuide, addedOperations, instructionSections, operationIn, sectionIn, sectionMarkdown } from '@microquant/contracts/ai';
import { APP_VARIANTS, ENDPOINT_OPERATIONS, OPT_IN_VARIANTS, READ_INSTRUCTIONS, type EndpointAnswer } from '@microquant/contracts/mcp-app';
import { showsApps } from './apps.ts';
import { asObject, Cancelled, INTERNAL_ERROR, INVALID_PARAMS, INVALID_REQUEST, METHOD_NOT_FOUND, PROTOCOL_VERSIONS, RpcError, SERVER_INFO, type JsonRpcMessage } from './protocol.ts';
import { createRelayed } from './relayed.ts';
import { createResources } from './resources.ts';
import { callText, noAppText, serverInstructions } from './texts.ts';
import { instructionsAnswer, toolOf } from './tools.ts';
import type { Connection, Endpoint, EndpointOptions, Request } from './types.ts';

export function createEndpoint({ appBase = 'https://dagboard.ai/', connectDomains = [], callId = randomUUID, relay, variants = [] }: EndpointOptions = {}): Endpoint {
  const unknown = variants.filter((id) => !OPT_IN_VARIANTS.includes(id));
  if (unknown.length > 0) {
    throw new Error(`the endpoint has no variant ${unknown.join(', ')} to turn on: it has ${OPT_IN_VARIANTS.join(', ')}`);
  }
  // The app runs the operations, so its variants give their descriptions and the sections, with
  // the prototypes' the endpoint was told to turn on, whose operations come after the others
  const optIn = [...new Set(variants)];
  const turnedOn = [...APP_VARIANTS, ...optIn];
  const operations = [...ENDPOINT_OPERATIONS.map((operation) => operationIn(operation, turnedOn)), ...addedOperations(turnedOn)];
  const guide = addedGuide(turnedOn);
  const tools = operations.map(toolOf);
  const byName = new Map(operations.map((operation) => [operation.name, operation]));
  const sections = new Map(instructionSections.map((section) => [section.id, sectionIn(section, APP_VARIANTS)]));
  const { resources, read } = createResources(appBase, connectDomains, sections);
  // The app runs a prototype's operations and arguments only for a call that says its variant is on
  const relayed = createRelayed(callId, optIn);

  const methods: Record<string, (params: Record<string, unknown>, connection: Connection, request: Request) => unknown> = {
    initialize: ({ protocolVersion, capabilities }, connection) => {
      connection.showsApps = showsApps(capabilities);
      return {
        protocolVersion: PROTOCOL_VERSIONS.find((version) => version === protocolVersion) ?? PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false }, prompts: { listChanged: false }, resources: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: `${serverInstructions(appBase, connection.showsApps)}${guide === '' ? '' : `${guide}\n`}`,
      };
    },
    ping: () => ({}),
    'tools/list': () => ({ tools }),
    'tools/call': ({ name, arguments: args }, connection, request) => {
      const operation = typeof name === 'string' ? byName.get(name) : undefined;
      if (operation === undefined) {
        throw new RpcError(INVALID_PARAMS, `Unknown tool: ${String(name)}`);
      }
      if (args !== undefined && args !== null && (typeof args !== 'object' || Array.isArray(args))) {
        return { content: [{ type: 'text', text: 'The arguments must be a JSON object.' }], isError: true };
      }
      if (operation.name === READ_INSTRUCTIONS) {
        return instructionsAnswer((args ?? {}) as Record<string, unknown>);
      }
      if (relay?.connected()) {
        return relayed(relay, operation, (args ?? {}) as Record<string, unknown>, request);
      }
      const answer: EndpointAnswer = {
        operation: operation.name,
        call: callId(),
        ...(optIn.length > 0 && { variants: optIn }),
        // For a client that gives the model this in place of the text, such as Claude Code
        ...(!connection.showsApps && { note: noAppText(appBase) }),
      };
      return { content: [{ type: 'text', text: callText(operation, appBase, connection.showsApps) }], structuredContent: answer, isError: false };
    },
    'prompts/list': () => ({
      prompts: instructionSections.map(({ id, title, description }) => ({ name: id, title, description, arguments: [] })),
    }),
    'prompts/get': ({ name }) => {
      const section = typeof name === 'string' ? sections.get(name) : undefined;
      if (section === undefined) {
        throw new RpcError(INVALID_PARAMS, `Unknown prompt: ${String(name)}`);
      }
      return { description: section.description, messages: [{ role: 'user', content: { type: 'text', text: sectionMarkdown(section) } }] };
    },
    'resources/list': () => ({ resources }),
    'resources/templates/list': () => ({ resourceTemplates: [] }),
    'resources/read': ({ uri }) => ({ contents: [read(uri)] }),
  };

  return {
    async handle(message, connection = {}, signal) {
      if (typeof message !== 'object' || message === null || Array.isArray(message) || (message as JsonRpcMessage).jsonrpc !== '2.0') {
        return { jsonrpc: '2.0', id: null, error: { code: INVALID_REQUEST, message: 'Invalid Request' } };
      }
      const { id, method, params } = message as JsonRpcMessage;
      if (method === 'notifications/cancelled' && id === undefined) {
        const requestId = (params as { requestId?: unknown } | undefined)?.requestId;
        if (typeof requestId === 'string' || typeof requestId === 'number') {
          connection.calls?.get(requestId)?.abort();
        }
        return undefined;
      }
      // A notification, or an answer to a request this server never sends
      if (typeof method !== 'string' || id === undefined) {
        return undefined;
      }
      try {
        const run = Object.hasOwn(methods, method) ? methods[method] : undefined;
        if (run === undefined) {
          throw new RpcError(METHOD_NOT_FOUND, `Method not found: ${method}`);
        }
        const request: Request = { id: id ?? null, connection, ...(signal !== undefined && { signal }) };
        return { jsonrpc: '2.0', id, result: await run(asObject(params), connection, request) };
      } catch (error) {
        if (error instanceof Cancelled) {
          return undefined;
        }
        if (error instanceof RpcError) {
          return { jsonrpc: '2.0', id, error: { code: error.code, message: error.message, ...(error.data !== undefined && { data: error.data }) } };
        }
        return { jsonrpc: '2.0', id, error: { code: INTERNAL_ERROR, message: 'Internal error' } };
      }
    },
  };
}
