// The endpoint's tool tests, for each server that serves it: this package's
// own tests run them on the endpoint itself, and the account service's hosted endpoint
// runs them over HTTP, with an access token, against its
// MCP route group, so both serve the same tools, prompts and resources. Each message goes on a
// connection of its own, as over Streamable HTTP with no sessions, so the client never said it shows
// apps. They check: initialize, with the revision asked for or its latest, and the instructions;
// the operations as tools that name the app's UI resource, with their hints and no output schema,
// search_functions, create_functions and build_dagboard after the chat's, then the import's, then create_widgets'; read_instructions, which
// the endpoint answers itself; a call's answer, which the app reads, with a new id each
// time and no data, and where the app is; the UI resource's page and frame policy; the
// instructions and the widget catalogue as prompts and resources; and JSON-RPC's errors.
// The server never imports this module.
import { createWidgets, importCode, instructionSections, instructionsMarkdown, operationIn, operations, sectionIn, sectionMarkdown, widgetCatalog } from '@microquant/contracts/ai';
import { APP_RESOURCE_MIME_TYPE, APP_RESOURCE_URI, APP_VARIANTS, ENDPOINT_SECTIONS, IMPORT_FILE_OPERATIONS, readAnswer, START_IMPORT_FIRST } from '@microquant/contracts/mcp-app';
import { describe, expect, it } from 'vitest';
import {
  CHATGPT_TOOL_META, INVALID_PARAMS, INVALID_REQUEST, MAX_SERVER_INSTRUCTIONS, METHOD_NOT_FOUND, PROTOCOL_VERSIONS, RESOURCE_NOT_FOUND, SERVER_INFO, WIDGET_DESCRIPTION,
  type EndpointOptions, type JsonRpcMessage,
} from './endpoint.ts';

/**
 * Serves the endpoint made with `options`, and gives the function that sends it one JSON-RPC
 * message, each on a connection of its own, and answers its answer, or undefined for none.
 */
export type OpenEndpoint = (options: EndpointOptions) => (message: unknown) => Promise<JsonRpcMessage | undefined>;

/** The endpoint's tool tests, on the endpoints that `open` serves. */
export function endpointCases(open: OpenEndpoint): void {
  function endpoint(options: EndpointOptions = {}) {
    let calls = 0;
    const send = open({ callId: () => `c${++calls}`, ...options });
    const ask = (method: string, params?: unknown) => send({ jsonrpc: '2.0', id: 1, method, ...(params !== undefined && { params }) });
    const result = async (method: string, params?: unknown) => {
      const answer = await ask(method, params);
      expect(answer?.error).toBeUndefined();
      return answer!.result as Record<string, unknown>;
    };
    return { send, ask, result };
  }

  describe('initialize', () => {
    it('answers with the revision asked for, or its latest, its capabilities and the instructions', async () => {
      const { result } = endpoint();
      const initialized = await result('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Claude', version: '1' } });
      expect(initialized).toEqual({
        protocolVersion: '2025-06-18',
        capabilities: { tools: { listChanged: false }, prompts: { listChanged: false }, resources: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: expect.stringContaining("Each tool runs in dagboard.ai's app"),
      });
      // Short, since a client sends them with every request: the Operations section is read_instructions'
      expect((initialized.instructions as string).length).toBeLessThanOrEqual(MAX_SERVER_INSTRUCTIONS);
      expect(initialized.instructions).not.toContain(`# ${instructionSections[0]!.title}\n`);
      expect(initialized.instructions).toContain('gives the other sections too, such as operations');
      // The Operations section as the app's operations behave: compute_dag validates, so no validate_dagboard step
      const usage = ((await result('tools/call', { name: 'read_instructions', arguments: { sections: ['operations'] } })).content as { text: string }[])[0]!.text;
      expect(usage).toBe(sectionMarkdown(sectionIn(instructionSections[0]!, APP_VARIANTS)));
      expect(usage).toContain('Prove your result computes with compute_dag, which validates it first and answers with its bad nodes, then save it with save_dagboard.');
      expect(usage).not.toContain('Check your result with validate_dagboard');
      expect(initialized.instructions).toContain("If no app shows with a tool's answer, nothing ran: tell the user to open dagboard.ai at https://dagboard.ai/~ and");
      expect((await result('initialize', { protocolVersion: '2099-01-01' })).protocolVersion).toBe(PROTOCOL_VERSIONS[0]);
      expect((await result('initialize')).protocolVersion).toBe(PROTOCOL_VERSIONS[0]);
    });
  });

  describe('the tools', () => {
    it('are read_instructions, then the operations, each naming the UI resource, with their hints and no output schema', async () => {
      const { tools } = (await endpoint().result('tools/list')) as { tools: Record<string, unknown>[] };
      expect(tools.map(({ name }) => name)).toEqual(
        [
          'read_instructions', ...operations.map(({ name }) => name), 'search_functions', 'create_functions', 'build_dagboard',
          ...[...importCode.mcp.operations, ...createWidgets.mcp.operations].map(({ name }) => name),
        ],
      );
      for (const tool of tools.slice(1)) {
        // With ChatGPT's status lines
        expect(tool._meta).toEqual({ ui: { resourceUri: APP_RESOURCE_URI }, ...CHATGPT_TOOL_META });
      }
      for (const tool of tools) {
        expect(tool).not.toHaveProperty('outputSchema');
      }
      const named = (name: string) => tools.find((tool) => tool.name === name)!;
      expect(named('compute_dag')).toMatchObject({
        title: 'Compute a dagboard',
        inputSchema: operations.find(({ name }) => name === 'compute_dag')!.inputSchema,
        annotations: { readOnlyHint: true, openWorldHint: true },
      });
      // Each with its description as the app runs it
      for (const operation of operations) expect(named(operation.name).description).toBe(operationIn(operation, APP_VARIANTS).description);
      expect(named('compute_dag').description).toContain("A DAG that isn't valid computes nothing");
      expect(named('list_dagboards').annotations).toEqual({ readOnlyHint: true, openWorldHint: false });
      expect(named('save_dagboard').annotations).toEqual({ readOnlyHint: false, openWorldHint: false, destructiveHint: true });
      expect(named('create_function').annotations).toEqual({ readOnlyHint: false, openWorldHint: false, destructiveHint: false });
    });

    it('include search_functions, which the app runs, after the chat\'s, read-only and short, and the instructions send the model to it', async () => {
      const { result } = endpoint();
      const { tools } = (await result('tools/list')) as { tools: Record<string, unknown>[] };
      const search = tools.find((tool) => tool.name === 'search_functions')!;
      expect(tools.indexOf(search)).toBe(1 + operations.length);
      expect(search).toMatchObject({
        title: 'Search bricks',
        inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false },
        annotations: { readOnlyHint: true, openWorldHint: false },
        _meta: { ui: { resourceUri: APP_RESOURCE_URI } },
      });
      // It adds little to the tools every conversation sends
      expect(JSON.stringify(search).length).toBeLessThanOrEqual(1500);
      expect(((await result('tools/call', { name: 'search_functions', arguments: { query: 'upper' } })).content as { text: string }[])[0]!.text).toContain(
        'dagboard.ai runs “Search bricks” in the user\'s browser',
      );
      expect((await result('initialize')).instructions).toContain('Find a brick with search_functions before list_functions, whose answer is long.');
    });

    it("include the import's, from start_import, which hands the app the files, to import_bundle, which saves nothing", async () => {
      const { tools } = (await endpoint().result('tools/list')) as { tools: Record<string, unknown>[] };
      const named = (name: string) => tools.find((tool) => tool.name === name)!;
      const start = 4 + operations.length;
      expect(tools.slice(start, start + importCode.mcp.operations.length).map(({ name }) => name)).toEqual([
        'start_import', 'analyze_code', 'read_code', 'analyze_project', 'analyze_sheet', 'read_sheet', 'import_bundle',
      ]);
      for (const name of ['analyze_code', 'read_code', 'read_sheet']) {
        expect(named(name).annotations, name).toEqual({ readOnlyHint: true, openWorldHint: false });
      }
      // They put data files in the workspace, in place of any at their paths
      for (const name of ['start_import', 'analyze_project', 'analyze_sheet']) {
        expect(named(name).annotations, name).toEqual({ readOnlyHint: false, openWorldHint: false, destructiveHint: true });
      }
      expect(named('import_bundle').annotations).toEqual({ readOnlyHint: false, openWorldHint: false, destructiveHint: false });
      expect(named('start_import').inputSchema).toEqual(importCode.mcp.operations[0]!.inputSchema);
    });

    it("say in each of the import's that read its files to call start_import first, which the app needs before them", async () => {
      const { tools } = (await endpoint().result('tools/list')) as { tools: { name: string; description: string }[] };
      for (const name of IMPORT_FILE_OPERATIONS) {
        const own = importCode.operations.find((operation) => operation.name === name)!;
        expect(tools.find((tool) => tool.name === name)!.description, name).toBe(`${operationIn(own, APP_VARIANTS).description} ${START_IMPORT_FIRST}`);
      }
      expect(tools.find((tool) => tool.name === 'start_import')!.description).not.toContain(START_IMPORT_FIRST);
    });

    it("include create_widgets', with create_widget a write that may replace a widget the user made before", async () => {
      const { tools } = (await endpoint().result('tools/list')) as { tools: Record<string, unknown>[] };
      const named = (name: string) => tools.find((tool) => tool.name === name)!;
      expect(tools.slice(-3).map(({ name }) => name)).toEqual(['create_widget', 'get_widget', 'validate_widget']);
      expect(named('create_widget')).toMatchObject({
        title: 'Create an Input or Viz Brick',
        inputSchema: createWidgets.operations[0]!.inputSchema,
        annotations: { readOnlyHint: false, openWorldHint: false, destructiveHint: true },
      });
      for (const name of ['get_widget', 'validate_widget']) {
        expect(named(name).annotations, name).toEqual({ readOnlyHint: true, openWorldHint: false });
      }
      const { result } = endpoint();
      expect(((await result('tools/call', { name: 'create_widget', arguments: { type: 'Sales Bars' } })).content as { text: string }[])[0]!.text).toContain(
        'dagboard.ai runs “Create an Input or Viz Brick” in the user\'s browser, in the app this client shows with the call, once the user confirms it there.',
      );
    });

    it('say where the user picks the files to import, and that import_bundle runs with no confirmation', async () => {
      const { result } = endpoint();
      const text = async (name: string) => (((await result('tools/call', { name, arguments: {} })).content as { text: string }[])[0]!.text);
      expect(await text('start_import')).toContain('where the user picks the files to import unless you passed them, and confirms that data files you passed go in the workspace');
      expect(await text('import_bundle')).not.toContain('confirms');
      expect(await text('analyze_code')).toContain('dagboard.ai runs “Analyse code to import”');
      expect((await result('initialize')).instructions).toContain('call start_import first');
    });

    it('answer a call with where it runs, and the operation and a new id for the app, with nothing of the arguments', async () => {
      const { result } = endpoint();
      const first = await result('tools/call', { name: 'compute_dag', arguments: { dagboard_json: '{"secret": 42}' } });
      expect(first).toMatchObject({ structuredContent: { operation: 'compute_dag', call: 'c1' }, isError: false });
      expect((first.content as { text: string }[])[0]!.text).toMatch(
        /^dagboard\.ai runs “Compute a dagboard” in the user's browser, in the app this client shows with the call\. The app tells you what came of it once it has run\./,
      );
      expect(JSON.stringify(first)).not.toContain('secret');
      expect(readAnswer(first.structuredContent)).toEqual({ operation: 'compute_dag', call: 'c1' });

      // A write runs only once the user confirms it in the app
      const write = await result('tools/call', { name: 'save_dagboard', arguments: { dagboard_json: '{}' } });
      expect((write.structuredContent as { call: string }).call).toBe('c2');
      expect((write.content as { text: string }[])[0]!.text).toContain('once the user confirms it there');
      expect((await result('tools/call', { name: 'list_dagboards' })).isError).toBe(false);
    });

    it('include read_instructions, read-only with no app, which the endpoint answers itself with the sections the model follows', async () => {
      const { result } = endpoint();
      const [read] = ((await result('tools/list')) as { tools: Record<string, unknown>[] }).tools;
      expect(read).toMatchObject({ name: 'read_instructions', title: 'Read the instructions', annotations: { readOnlyHint: true, openWorldHint: false } });
      expect(read).not.toHaveProperty('_meta');
      // It gives "Using the operations" too, which the server's instructions leave out
      expect(read).toMatchObject({ inputSchema: { properties: { sections: { items: { enum: [...ENDPOINT_SECTIONS] } } } } });
      expect(read!.description).toContain("An import doesn't need it first: start_import gives a build guide");
      // A build reads start_import's build guide in their place; a change or other work reads them
      const { instructions } = (await result('initialize')) as { instructions: string };
      expect(instructions).toContain("so you needn't call read_instructions");
      expect(instructions).toContain('and read_instructions for the sections the change needs');

      // No call for the app: the Markdown itself, every section for null, "Using the operations" first, or those named
      const all = await result('tools/call', { name: 'read_instructions', arguments: { sections: null } });
      expect(all).toEqual({ content: [{ type: 'text', text: instructionsMarkdown(ENDPOINT_SECTIONS, APP_VARIANTS) }], isError: false });
      expect((all.content as { text: string }[])[0]!.text.startsWith(`# ${instructionSections[0]!.title}\n`)).toBe(true);
      // As the app's operations behave: compute_dag validates, so no validate_dagboard step
      expect((all.content as { text: string }[])[0]!.text).toContain('1. **compute_dag** finds no bad nodes: it validates the dagboard before it computes it.');
      expect((all.content as { text: string }[])[0]!.text).not.toContain('1. **validate_dagboard** finds no bad nodes.');
      expect(all).not.toHaveProperty('structuredContent');
      expect((all.content as { text: string }[])[0]!.text).toContain('# Input and Viz Bricks\n');
      expect(await result('tools/call', { name: 'read_instructions', arguments: { sections: ['link-bricks', 'widgets'] } })).toEqual({
        content: [{ type: 'text', text: instructionsMarkdown(['link-bricks', 'widgets'], APP_VARIANTS) }], isError: false,
      });
      expect((await result('tools/call', { name: 'read_instructions' })).isError).toBe(false);

      // Or why it can't, for the model to correct itself
      expect(await result('tools/call', { name: 'read_instructions', arguments: { sections: ['import'] } })).toEqual({
        content: [{ type: 'text', text: `there is no section import. The sections are ${ENDPOINT_SECTIONS.join(', ')}.` }], isError: true,
      });
      expect(await result('tools/call', { name: 'read_instructions', arguments: { sections: 'bricks' } })).toEqual({
        content: [{ type: 'text', text: 'sections must be null, or a list of section ids.' }], isError: true,
      });
    });

    it('refuse an unknown tool, and arguments that are no object', async () => {
      const { ask, result } = endpoint();
      expect((await ask('tools/call', { name: 'drop_tables' }))!.error).toEqual({ code: INVALID_PARAMS, message: 'Unknown tool: drop_tables' });
      expect((await ask('tools/call', {}))!.error!.code).toBe(INVALID_PARAMS);
      expect(await result('tools/call', { name: 'compute_dag', arguments: ['x'] })).toEqual({
        content: [{ type: 'text', text: 'The arguments must be a JSON object.' }], isError: true,
      });
    });

    it("tell a client that didn't say it shows apps that nothing ran if none shows, and where the app is, in the text and the structured answer", async () => {
      const { result } = endpoint({ appBase: 'https://app.example/' });
      const answer = await result('tools/call', { name: 'compute_dag', arguments: {} });
      const note = "If no app shows with this answer, this client doesn't show MCP apps, and nothing ran. Tell the user to open dagboard.ai at https://app.example/~ and ask its assistant there.";
      // Claude Code gives the model the structuredContent in place of the text, so both say it
      expect((answer.content as { text: string }[])[0]!.text).toContain(note);
      expect(answer.structuredContent).toEqual({ operation: 'compute_dag', call: 'c1', note });
      expect(readAnswer(answer.structuredContent)).toEqual({ operation: 'compute_dag', call: 'c1' });
    });
  });

  describe('the UI resource', () => {
    it("is the page that loads the app's files from its base, with the policy they need", async () => {
      const { result } = endpoint({ appBase: 'https://app.example/releases/', connectDomains: ['https://api.github.com', 'https://app.example'] });
      const { contents } = (await result('resources/read', { uri: APP_RESOURCE_URI })) as { contents: Record<string, unknown>[] };
      expect(contents).toHaveLength(1);
      const [page] = contents;
      expect(page).toMatchObject({ uri: APP_RESOURCE_URI, mimeType: APP_RESOURCE_MIME_TYPE });
      expect(page!.text).toContain('<script type="module" src="https://app.example/releases/mcp-app/app.js"></script>');
      expect(page!.text).toContain('<link rel="stylesheet" href="https://app.example/releases/mcp-app/app.css" />');
      expect(page!._meta).toEqual({
        ui: { csp: { resourceDomains: ['https://app.example'], connectDomains: ['https://app.example', 'https://cdn.jsdelivr.net', 'https://api.github.com'] } },
        // What it is, for ChatGPT's model
        'openai/widgetDescription': WIDGET_DESCRIPTION,
      });
    });

    it("has dagboard.ai's files by default, and no fixed origin", async () => {
      const { contents } = (await endpoint().result('resources/read', { uri: APP_RESOURCE_URI })) as { contents: Record<string, unknown>[] };
      expect(contents[0]!.text).toContain('src="https://dagboard.ai/mcp-app/app.js"');
      expect(contents[0]!._meta).toEqual({
        ui: { csp: { resourceDomains: ['https://dagboard.ai'], connectDomains: ['https://dagboard.ai', 'https://cdn.jsdelivr.net'] } }, 'openai/widgetDescription': WIDGET_DESCRIPTION,
      });
    });
  });

  describe('the instructions and the widget catalogue', () => {
    it('are prompts and resources, as every microQuant MCP server has them', async () => {
      const { ask, result } = endpoint();
      const { prompts } = (await result('prompts/list')) as { prompts: { name: string }[] };
      expect(prompts.map(({ name }) => name)).toEqual(instructionSections.map(({ id }) => id));
      const section = instructionSections[1]!;
      expect(await result('prompts/get', { name: section.id })).toEqual({
        description: section.description,
        messages: [{ role: 'user', content: { type: 'text', text: expect.stringMatching(new RegExp(`^# ${section.title}\n\n`)) } }],
      });
      expect((await ask('prompts/get', { name: 'nope' }))!.error!.code).toBe(INVALID_PARAMS);
      // As the app's operations behave, as read_instructions gives them
      const apps = sectionMarkdown(sectionIn(instructionSections.find(({ id }) => id === 'apps')!, APP_VARIANTS));
      expect(apps).toContain('1. **compute_dag** finds no bad nodes');
      expect(await result('prompts/get', { name: 'apps' })).toMatchObject({ messages: [{ content: { text: apps } }] });
      expect(await result('resources/read', { uri: 'microquant://instructions/apps' })).toEqual({ contents: [{ uri: 'microquant://instructions/apps', mimeType: 'text/markdown', text: apps }] });

      const { resources } = (await result('resources/list')) as { resources: { uri: string; mimeType: string }[] };
      expect(resources.map(({ uri }) => uri)).toEqual([
        APP_RESOURCE_URI, ...instructionSections.map(({ id }) => `microquant://instructions/${id}`), 'microquant://widget-catalog',
      ]);
      const [markdown] = ((await result('resources/read', { uri: `microquant://instructions/${section.id}` })) as { contents: { text: string; mimeType: string }[] }).contents;
      expect(markdown).toMatchObject({ mimeType: 'text/markdown', text: expect.stringMatching(new RegExp(`^# ${section.title}`)) });
      const [catalog] = ((await result('resources/read', { uri: 'microquant://widget-catalog' })) as { contents: { text: string }[] }).contents;
      expect((JSON.parse(catalog!.text) as { widgets: unknown[] }).widgets).toHaveLength(widgetCatalog.length);
      expect(await result('resources/templates/list')).toEqual({ resourceTemplates: [] });
      expect((await ask('resources/read', { uri: 'file:///etc/passwd' }))!.error).toEqual({ code: RESOURCE_NOT_FOUND, message: 'Resource not found', data: { uri: 'file:///etc/passwd' } });
    });
  });

  describe('JSON-RPC', () => {
    it('answers ping, no notification or response, and errors for the rest', async () => {
      const { send, ask, result } = endpoint();
      expect(await result('ping')).toEqual({});
      expect(await send({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeUndefined();
      expect(await send({ jsonrpc: '2.0', id: 9, result: {} })).toBeUndefined();
      expect((await ask('sampling/createMessage'))!.error).toEqual({ code: METHOD_NOT_FOUND, message: 'Method not found: sampling/createMessage' });
      expect((await ask('toString'))!.error!.code).toBe(METHOD_NOT_FOUND);
      expect((await ask('tools/list', [1]))!.error).toEqual({ code: INVALID_PARAMS, message: 'params must be an object' });
      for (const message of [null, 'x', { id: 1, method: 'ping' }, { jsonrpc: '1.0', id: 1, method: 'ping' }]) {
        expect(await send(message)).toEqual({ jsonrpc: '2.0', id: null, error: { code: INVALID_REQUEST, message: 'Invalid Request' } });
      }
    });
  });
}
