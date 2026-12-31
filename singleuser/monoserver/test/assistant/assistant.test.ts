// The assistant on the port router, with the scripted engine: AiChatService and
// SuggestFunctionCode as ai-assistant and faasd-central answer them, the tool loop over the AI
// operations, the key's errors, threads and cancellation.

import { AI_KEY_ERROR_DOMAIN, AI_KEY_MISSING, AI_KEY_REFUSED, AI_LANGUAGE_METADATA, AI_TOOLS_FAILED, LINK_BRICK_PROMPT } from '@microquant/contracts/assistant';
import { createWidgets, instructionSections, instructionsMarkdown, operationIn, operations } from '@microquant/contracts/ai';
import { APP_VARIANTS } from '@microquant/contracts/mcp-app';
import { Code } from '@microquant/contracts/rpc';
import { LIST_WIDGETS, writePackageFile, type ListWidgetsResponse } from '@microquant/contracts/widget-packages';
import type { WidgetPackage } from '@microquant/contracts/widgets';
import packages from '@microquant/pyodide-host/packages.json' with { type: 'json' };
import { describe, expect, it } from 'vitest';
import {
  calls, says, ScriptedEngine, ThreadStore, vendorEngines, type EngineMessage, type EnginePart, type EngineRequest,
} from '../../src/assistant/index.ts';
import { INSTRUCTIONS } from '../../src/assistant/service/chat.ts';
import { InstalledWidgets } from '../../src/widgets/index.ts';
import { arc, fn, t, v } from '../engine/builders.ts';
import {
  ASK, COUNT_ROWS_CODE, CREATE_THREAD, DOUBLE_CODE, DOUBLING, DOUBLING_ID, FakeAnthropic, failure, HISTORY, keyed, LONG_SERIES_CODE, monoserver, ORDERS_TABLE,
  ORDERS_TABLE_CODE, ORDERS_TABLE_WITHHELD, PYODIDE, SHOWN_DOUBLING, SUGGEST,
} from './setup.ts';

// The stored ids' underscore names, which the model never sees
const UNDERSCORE_NAMES = /_root|_private|mq\.dagboard\.Dagboard\//;
// SHOWN_DOUBLING's bricks, as get_dagboard gives them
const SHOWN_NODES = { 1: { function: { functionId: 'microquant/basics/one' } }, 2: { function: { functionId: 'double' } } };

// The tool results the model got back in a request: the parts of the conversation's last message
const results = (request: EngineRequest | undefined): Extract<EnginePart, { type: 'tool_result' }>[] =>
  (request?.messages.at(-1)?.parts ?? []).filter((part): part is Extract<EnginePart, { type: 'tool_result' }> => part.type === 'tool_result');

const keyError = (reason: string) => [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: AI_KEY_ERROR_DOMAIN, metadata: {} }];
const chatError = (reason: string) => [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: 'mq.ai_chat', metadata: {} }];

async function newThread(client: ReturnType<typeof monoserver>['client'], initialMessage = ''): Promise<string> {
  const { thread } = (await client.unary(CREATE_THREAD, { initialMessage })) as { thread: { id: string } };
  return thread.id;
}

describe('AskQuestion', () => {
  it('answers a question that calls every operation the monoserver serves, and reports the brick and the dagboard it made', async () => {
    // The model writes the refs people see: `double`, `microquant/pyodide`, and the dagboard by its name
    const dagboard = JSON.stringify(SHOWN_DOUBLING);
    const engine = new ScriptedEngine([
      calls(['list_runtime_environments', {}], ['widget_catalog', { subtypes: null }]),
      calls(['create_function', { name: 'double', code: DOUBLE_CODE, runtime: 'microquant/pyodide' }]),
      calls(
        ['validate_function_syntax', { function_id: 'microquant/pyodide/double', code: DOUBLE_CODE }],
        ['call_function', { function_id: 'double', inputs_json: JSON.stringify({ items: [{ name: 'x', value: { scalar: { float: 21 } } }] }) }],
      ),
      calls(['list_functions', {}], ['get_function', { function_id: 'double' }]),
      calls(['validate_dagboard', { dagboard_json: dagboard }], ['compute_dag', { dagboard_json: dagboard }]),
      calls(['save_dagboard', { resource_id: 'Doubling', dagboard_json: dagboard }]),
      calls(['list_dagboards', {}], ['get_dagboard', { resource_id: 'Doubling' }]),
      says('I wrote the brick double, and saved the dagboard Doubling.'),
    ]);
    const { client, store } = monoserver(engine.factory());
    const threadId = await newThread(client);

    const answer = await client.unary(ASK, { threadId, question: 'Make me a dagboard that doubles one' }, { metadata: keyed() });
    // The app gets the stored ids of what it made, which it shows as people see them
    expect(answer).toEqual({
      response: {
        id: expect.any(String), role: 'assistant', content: 'I wrote the brick double, and saved the dagboard Doubling.', createdAt: expect.any(String),
        operations: [{ type: 'create_function', id: '_private/double' }, { type: 'save_dagboard', id: DOUBLING_ID }],
      },
      thread: { id: threadId, name: '', createdAt: expect.any(String) },
    });

    // Every tool succeeded, with what the services answered, in the refs people see
    const [, runtimes, created, ran, functions, computed, saved, dagboards] = engine.requests;
    expect(engine.requests).toHaveLength(8);
    for (const request of engine.requests.slice(1)) {
      expect(results(request).map(({ isError }) => isError)).not.toContain(true);
    }
    expect(JSON.parse(results(runtimes)[0].output)).toEqual({ items: [{ runtime: 'microquant/pyodide', language: 'python', languageVersion: '3.14.2', dependencies: packages }] });
    expect(JSON.parse(results(runtimes)[1].output)).toMatchObject({ widgets: expect.any(Array) });
    expect(JSON.parse(results(created)[0].output)).toEqual({ status: 'created', function_id: 'double' });
    expect(JSON.parse(results(ran)[0].output)).toEqual({ status: 'valid', function_id: 'microquant/pyodide/double' });
    expect(JSON.parse(results(ran)[1].output)).toEqual({ functionId: 'double', outputs: { items: [{ value: { scalar: { float: 42 } } }] } });
    // The bricks in brief, as a conversion lists them
    expect(JSON.parse(results(functions)[0].output)).toMatchObject({
      items: { double: { inputs: ['x: scalar'], runtime: 'microquant/pyodide' }, 'microquant/basics/one': { runtime: 'microquant/pyodide' } },
    });
    expect(JSON.parse(results(functions)[1].output)).toMatchObject({ metadata: { runtime: 'microquant/pyodide' }, code: DOUBLE_CODE });
    expect(JSON.parse(results(computed)[0].output)).toEqual({});
    expect(JSON.parse(results(computed)[1].output)).toMatchObject({
      results: expect.arrayContaining([expect.objectContaining({ id: 2, results: { items: [{ value: { scalar: { float: 2 } } }] } })]),
    });
    expect(JSON.parse(results(saved)[0].output)).toEqual({ status: 'saved', resource_id: 'Doubling' });
    expect(JSON.parse(results(dagboards)[0].output)).toEqual({ dagboards: ['Doubling'] });
    expect(JSON.parse(results(dagboards)[1].output)).toMatchObject({ dag: { nodes: SHOWN_NODES }, tabs: [{ name: 'Main' }] });

    // No underscore name in the transcript, nor in the instructions and tools the model got
    expect(JSON.stringify(engine.requests.map(({ messages }) => messages))).not.toMatch(UNDERSCORE_NAMES);
    expect(engine.requests[0].instructions).not.toMatch(UNDERSCORE_NAMES);
    expect(JSON.stringify(engine.requests[0].tools)).not.toMatch(UNDERSCORE_NAMES);

    // What the model got: the Operations section and when to read the others, the operations, the
    // create_widgets feature's, read_instructions and search_functions, and the conversation
    expect(engine.requests[0].instructions).toBe(INSTRUCTIONS);
    expect(engine.requests[0].instructions).toContain(instructionsMarkdown(['operations'], APP_VARIANTS));
    expect(engine.requests[0].instructions).not.toContain('# Input and Viz Bricks');
    expect(engine.requests[0].tools.map(({ name }) => name)).toEqual([
      ...[...operations, ...createWidgets.operations].map(({ name }) => name), 'read_instructions', 'search_functions',
    ]);
    // The operations' descriptions are the app's, as its operations behave
    for (const tool of engine.requests[0].tools.filter(({ name }) => operations.some((op) => op.name === name))) {
      expect(tool.description).toBe(operationIn(operations.find(({ name }) => name === tool.name)!, APP_VARIANTS).description);
    }
    expect(engine.requests[0].messages).toEqual([{ role: 'user', parts: [{ type: 'text', text: 'Make me a dagboard that doubles one' }] }]);
    // The services got the stored ids
    expect((await store.list('mq.dagboard.Dagboard')).map(({ id }) => id)).toEqual(['Doubling']);
    expect((await store.get('mq.dagboard.Dagboard', 'Doubling')).object).toMatchObject({ dag: { nodes: { 2: { function: { functionId: '_private/double' } } } } });

    // The thread keeps the question and the answer, with its operations
    await expect(client.unary(HISTORY, { threadId })).resolves.toMatchObject({
      thread: { id: threadId },
      messages: [
        { role: 'user', content: 'Make me a dagboard that doubles one', operations: [] },
        { role: 'assistant', content: 'I wrote the brick double, and saved the dagboard Doubling.', operations: [{ type: 'create_function' }, { type: 'save_dagboard' }] },
      ],
    });
  });

  it("gives the model each column's first ten rows of a brick's results, and the rest summed up, and a parent's output once", async () => {
    // The table feeds the count, and the double's x, which nothing feeds, takes its fixture. Each
    // node's slots are floats, as the fake runtime host describes every brick
    const dagboard = JSON.stringify({
      dag: {
        nodes: {
          1: fn('orders', {}, { '': t.float }), 2: fn('count_rows', { table: t.float }, { '': t.float }), 3: fn('double', { x: { type: t.float, fixture: v.float(4) } }, { '': t.float }),
        },
        arcs: [arc(1, '', 2, 'table')],
      },
      tabs: [{ name: 'Main' }],
    });
    const engine = new ScriptedEngine([
      calls(
        ['create_function', { name: 'orders', code: ORDERS_TABLE_CODE, runtime: 'microquant/pyodide' }],
        ['create_function', { name: 'count_rows', code: COUNT_ROWS_CODE, runtime: 'microquant/pyodide' }],
        ['create_function', { name: 'series', code: LONG_SERIES_CODE, runtime: 'microquant/pyodide' }],
        ['create_function', { name: 'double', code: DOUBLE_CODE, runtime: 'microquant/pyodide' }],
      ),
      calls(
        ['call_function', { function_id: 'series', inputs_json: '{}' }],
        ['call_function', { function_id: 'double', inputs_json: JSON.stringify({ items: [{ name: 'x', value: { scalar: { float: 21 } } }] }) }],
        ['compute_dag', { dagboard_json: dagboard }],
      ),
      says('Done.'),
    ]);
    const { client } = monoserver(engine.factory());
    await client.unary(ASK, { threadId: await newThread(client), question: 'Count the orders' }, { metadata: keyed() });

    const [series, doubled, computed] = results(engine.requests[2]).map(({ output, isError }) => {
      expect(isError).toBe(false);
      return JSON.parse(output) as Record<string, unknown>;
    });
    // A series of 1,000 values: its first ten, and their rows, sum, min and max
    expect(series).toEqual({
      functionId: 'series',
      outputs: { items: [{ value: { series: { index: { dimensions: [{ size: 1000 }] }, values: { doubles: { items: Array.from({ length: 10 }, (_, i) => i) } } } } }] },
      withheld: [{ at: 'outputs.items[0].value.series.values.doubles', rows: 1000, sum: 499_500, min: 0, max: 999 }],
    });
    // A result of ten rows or fewer comes whole, with nothing withheld
    expect(doubled).toEqual({ functionId: 'double', outputs: { items: [{ value: { scalar: { float: 42 } } }] } });

    // The table's first ten rows of each column, once: the count's input names the table's output
    const nodes = computed!.results as { id: number; inputs?: unknown; results?: unknown }[];
    const node = (id: number) => nodes.find((result) => result.id === id)!;
    const shown = ORDERS_TABLE.dataframe.arrays;
    expect(node(1).results).toEqual({
      items: [{ value: { dataframe: { ...ORDERS_TABLE.dataframe, arrays: [{ ints: { items: shown[0]!.ints!.items.slice(0, 10) } }, { strings: { items: shown[1]!.strings!.items.slice(0, 10) } }] } } }],
    });
    expect(node(2)).toMatchObject({ inputs: { items: [{ name: 'table', from: { node: 1, output: '' } }] }, results: { items: [{ value: { scalar: { float: 1000 } } }] } });
    // An input that no output feeds keeps its value
    expect(node(3)).toMatchObject({ inputs: { items: [{ name: 'x', value: { scalar: { float: 4 } } }] }, results: { items: [{ value: { scalar: { float: 8 } } }] } });
    expect(computed!.withheld).toEqual(ORDERS_TABLE_WITHHELD.map(({ at, ...rest }) => ({ at: `results[${nodes.indexOf(node(1))}].results.items[0].value.${at}`, ...rest })));
  });

  it('takes the stored ids that older clients write, and answers in the refs people see', async () => {
    const dagboard = JSON.stringify(DOUBLING);
    const engine = new ScriptedEngine([
      calls(['create_function', { name: 'double', code: DOUBLE_CODE, runtime: '_root.lib/pyodide' }]),
      calls(
        ['validate_function_syntax', { function_id: '_root.lib/pyodide/double', code: DOUBLE_CODE }],
        ['get_function', { function_id: '_private/double' }],
      ),
      calls(['save_dagboard', { resource_id: DOUBLING_ID, dagboard_json: dagboard }]),
      calls(['get_dagboard', { resource_id: DOUBLING_ID }]),
      says('Done.'),
    ]);
    const { client } = monoserver(engine.factory());
    const threadId = await newThread(client);

    await expect(client.unary(ASK, { threadId, question: 'Make it' }, { metadata: keyed() })).resolves.toMatchObject({
      response: { operations: [{ type: 'create_function', id: '_private/double' }, { type: 'save_dagboard', id: DOUBLING_ID }] },
    });
    const [, created, ran, saved, loaded] = engine.requests;
    expect(JSON.parse(results(created)[0].output)).toEqual({ status: 'created', function_id: 'double' });
    expect(JSON.parse(results(ran)[0].output)).toEqual({ status: 'valid', function_id: 'microquant/pyodide/double' });
    expect(JSON.parse(results(ran)[1].output)).toMatchObject({ metadata: { runtime: 'microquant/pyodide' } });
    expect(JSON.parse(results(saved)[0].output)).toEqual({ status: 'saved', resource_id: 'Doubling' });
    expect(JSON.parse(results(loaded)[0].output)).toMatchObject({ dag: { nodes: SHOWN_NODES } });
  });

  it("sends a failed tool's error back to the model, which may try again", async () => {
    const engine = new ScriptedEngine([
      calls(['get_dagboard', { resource_id: 'mq.dagboard.Dagboard/_root/_private/None' }], ['call_function', { function_id: '_private/one', inputs_json: '{}' }]),
      calls(['get_dagboard', { resource_id: 'not/a/dagboard/id' }]),
      says('There is no such dagboard.'),
    ]);
    const { client } = monoserver(engine.factory());
    const threadId = await newThread(client);

    await expect(client.unary(ASK, { threadId, question: 'Show me None' }, { metadata: keyed() })).resolves.toMatchObject({
      response: { content: 'There is no such dagboard.', operations: [] },
    });
    expect(results(engine.requests[1])).toEqual([
      {
        type: 'tool_result', callId: 'call_1_get_dagboard', isError: true,
        output: 'tool "get_dagboard" failed: dagboard not found. Correct the tool arguments and try again; 2 retry attempt(s) remaining for this tool',
      },
      {
        // There's no _private/one
        type: 'tool_result', callId: 'call_2_call_function', isError: true,
        output: 'tool "call_function" failed: could not retrieve FunctionInfo from store: No id `one`. '
          + 'Correct the tool arguments and try again; 2 retry attempt(s) remaining for this tool',
      },
    ]);
    expect(results(engine.requests[2])[0]).toMatchObject({
      isError: true,
      output: expect.stringContaining('resource_id: "not/a/dagboard/id" doesn\'t name a dagboard. Correct the tool arguments and try again; 1 retry attempt(s) remaining'),
    });
  });

  it("stops the answer when a tool fails a third time, counting each tool's failures from its last success", async () => {
    const missing = calls(['get_dagboard', { resource_id: 'mq.dagboard.Dagboard/_root/_private/None' }]);
    const engine = new ScriptedEngine([missing, missing, calls(['list_dagboards', {}]), missing, says('unreachable')]);
    const { client } = monoserver(engine.factory());
    const threadId = await newThread(client);

    const status = await failure(client.unary(ASK, { threadId, question: 'Show me None' }, { metadata: keyed() }));
    expect(status).toEqual({ code: Code.INTERNAL, message: 'The assistant stopped after get_dagboard failed 3 times: dagboard not found', details: keyError(AI_TOOLS_FAILED) });
    expect(engine.requests).toHaveLength(4);
    // Nothing of a failed answer is kept
    await expect(client.unary(HISTORY, { threadId })).resolves.toMatchObject({ messages: [] });

    const bad = calls(['widget_catalog', { subtypes: 'chart' }]);
    const recovering = new ScriptedEngine([bad, bad, calls(['widget_catalog', { subtypes: null }]), bad, bad, says('Done.')]);
    const second = monoserver(recovering.factory());
    await expect(second.client.unary(ASK, { threadId: await newThread(second.client), question: 'Widgets?' }, { metadata: keyed() }))
      .resolves.toMatchObject({ response: { content: 'Done.' } });
    expect(results(recovering.requests[5])[0].output).toMatch(/1 retry attempt\(s\) remaining for this tool$/);
  });

  it('counts the failed calls of one reply as one attempt, and sends the model all their errors', async () => {
    const broken: [string, unknown] = ['call_function', { function_id: 'double', inputs_json: '{' }];
    const three = calls(broken, broken, broken);
    const engine = new ScriptedEngine([three, three, says('I give up.')]);
    const { client } = monoserver(engine.factory());

    await expect(client.unary(ASK, { threadId: await newThread(client), question: 'Double three' }, { metadata: keyed() }))
      .resolves.toMatchObject({ response: { content: 'I give up.' } });
    expect(engine.requests).toHaveLength(3);
    expect(results(engine.requests[1]).map(({ isError, output }) => [isError, output.match(/(\d) retry attempt/)?.[1]])).toEqual([
      [true, '2'], [true, '2'], [true, '2'],
    ]);
    expect(results(engine.requests[2]).map(({ output }) => output.match(/(\d) retry attempt/)?.[1])).toEqual(['1', '1', '1']);

    // A success in the reply doesn't end the failures of another of the tool's calls
    const fixed: [string, unknown] = ['call_function', { function_id: 'microquant/basics/one', inputs_json: '{}' }];
    const mixed = new ScriptedEngine([three, calls(fixed, broken), three, says('unreachable')]);
    const second = monoserver(mixed.factory());
    const status = await failure(second.client.unary(ASK, { threadId: await newThread(second.client), question: 'Double three' }, { metadata: keyed() }));
    expect(status).toMatchObject({ code: Code.INTERNAL, message: expect.stringMatching(/^The assistant stopped after call_function failed 3 times: /) });
    expect(mixed.requests).toHaveLength(3);
  });

  it('describes the widget packages the user installed beside the built-in widgets', async () => {
    const engine = new ScriptedEngine([calls(['widget_catalog', { subtypes: ['Candlestick', 'Line Chart'] }]), says('Two.')]);
    const { client, store } = monoserver(engine.factory());
    const pkg: WidgetPackage = {
      manifest: {
        manifestVersion: 1, name: '@acme/candlestick', version: '1.2.0', license: 'MIT', repository: 'https://github.com/acme/candlestick', script: 'w.js',
        widget: { kind: 'visualization', subType: 'Candlestick', icon: 'tabler:chart-candle', inputs: [{ name: '', type: 'float', container: 'series' }], outputs: [], settings: [], layout: { col: 0, row: 0, w: 6, h: 4 } },
      },
      script: 'draw()',
    };
    await new InstalledWidgets({ store }).install(await writePackageFile(pkg), 'registry.npmjs.org/@acme/candlestick');

    await client.unary(ASK, { threadId: await newThread(client), question: 'Which charts?' }, { metadata: keyed() });
    const { widgets } = JSON.parse(results(engine.requests[1])[0].output) as { widgets: { subType: string; package?: unknown; inputs: { dataType: unknown }[] }[] };
    expect(widgets.map((w) => w.subType)).toEqual(['Candlestick', 'Line Chart']);
    expect(widgets[0]).toMatchObject({
      package: { name: '@acme/candlestick', version: '1.2.0', license: 'MIT' }, inputs: [{ dataType: { series: { values: 'FLOAT', container: 'SERIES', index: [] } } }],
    });
  });

  it('makes Input and Viz Bricks with the create_widgets feature, and reports each widget it made', async () => {
    const script = 'connect(({ inputs }) => { document.body.textContent = String(inputs[""]); });\n';
    const viz = {
      kind: 'visualization', type: 'Sales Bars', description: 'Bars.', inputs: [{ name: '', label: null, type: 'float', container: 'series', default_json: null }],
      outputs: [], settings: [{ name: 'Color', label: 'Bar colour', type: 'color', container: 'scalar', value_json: '"#3366cc"', options: null, description: null }],
      layout: { w: 8, h: 5 }, script, stylesheet: null,
    };
    const input = {
      ...viz, kind: 'input', type: 'Count Field', inputs: [], outputs: [{ name: '', label: null, type: 'float', container: 'scalar', default_json: '3' }], settings: [], layout: null,
    };
    const engine = new ScriptedEngine([
      calls(['validate_widget', { ...viz, script: "import('https://esm.sh/d3');" }], ['validate_widget', { ...viz, settings: [{ ...viz.settings[0], value_json: '#33' }] }]),
      calls(['validate_widget', viz], ['create_widget', viz], ['create_widget', input]),
      calls(['widget_catalog', { subtypes: ['Sales Bars', 'Count Field'] }], ['get_widget', { type: 'Sales Bars' }]),
      calls(['create_widget', { ...viz, description: 'Taller bars.' }], ['create_widget', { ...viz, type: 'Text Input' }]),
      calls(['save_dagboard', { resource_id: DOUBLING_ID, dagboard_json: JSON.stringify(DOUBLING) }]),
      says('I made the Sales Bars chart and the Count Field.'),
    ]);
    const { client } = monoserver(engine.factory());
    const answer = (await client.unary(ASK, { threadId: await newThread(client), question: 'Chart my sales' }, { metadata: keyed() })) as { response: { operations: unknown[] } };
    expect(answer.response.operations).toEqual([
      { type: 'create_widget', id: 'visualization/Sales Bars' },
      { type: 'create_widget', id: 'input/Count Field' },
      { type: 'create_widget', id: 'visualization/Sales Bars' },
      { type: 'save_dagboard', id: DOUBLING_ID },
    ]);

    const [, checked, made, read, changed] = engine.requests;
    // A draft that can't be made is refused with its problems, and nothing installed
    expect(results(checked).map(({ isError, output }) => [isError, output])).toEqual([
      [true, expect.stringMatching(/^tool "validate_widget" failed: the widget has problems: script: line 1 imports a module with import\(\)/)],
      [true, expect.stringMatching(/^tool "validate_widget" failed: the widget has problems: settings\[0\]\.value_json isn't JSON: /)],
    ]);
    expect(results(made).map(({ output }) => JSON.parse(output) as unknown)).toEqual([
      { status: 'valid', type: 'Sales Bars', kind: 'visualization' },
      { status: 'created', type: 'Sales Bars', kind: 'visualization', package: { name: '@workspace/sales-bars', version: '1.0.0' } },
      { status: 'created', type: 'Count Field', kind: 'input', package: { name: '@workspace/count-field', version: '1.0.0' } },
    ]);
    // The catalogue lists them as the user's own, and get_widget gives back what made one
    const { widgets } = JSON.parse(results(read)[0].output) as { widgets: { subType: string; package?: unknown }[] };
    expect(widgets.map(({ subType, package: pkg }) => [subType, pkg])).toEqual([
      ['Count Field', expect.objectContaining({ name: '@workspace/count-field', own: true })],
      ['Sales Bars', expect.objectContaining({ name: '@workspace/sales-bars', own: true, description: 'Bars.' })],
    ]);
    expect(JSON.parse(results(read)[1].output)).toEqual({ ...viz, package: { name: '@workspace/sales-bars', version: '1.0.0', own: true } });
    // Made again, it's changed in place; a built-in widget's type is refused
    expect(JSON.parse(results(changed)[0].output)).toEqual({
      status: 'changed', type: 'Sales Bars', kind: 'visualization', package: { name: '@workspace/sales-bars', version: '1.0.1' },
    });
    expect(results(changed)[1]).toMatchObject({ isError: true, output: expect.stringContaining('"Text Input" is a built-in widget\'s type: give it another type') });
    const installed = (await client.unary(LIST_WIDGETS, {})) as ListWidgetsResponse;
    expect(installed.widgets.map(({ record }) => [record.name, record.version, record.own])).toEqual([
      ['@workspace/count-field', '1.0.0', true], ['@workspace/sales-bars', '1.0.1', true],
    ]);
  });

  it('keeps a question that stopped after it made something, with what it made, for the next question', async () => {
    const badName = calls(['save_dagboard', { resource_id: 'D/E/F/G', dagboard_json: JSON.stringify(SHOWN_DOUBLING) }]);
    const engine = new ScriptedEngine([
      calls(['create_function', { name: 'double', code: DOUBLE_CODE, runtime: 'microquant/pyodide' }]),
      badName, badName, badName,
      says('I saved it.'),
    ]);
    const { client } = monoserver(engine.factory());
    const threadId = await newThread(client);

    const { response } = (await client.unary(ASK, { threadId, question: 'Make me a dagboard that doubles one' }, { metadata: keyed() })) as {
      response: { content: string; operations: unknown[] };
    };
    expect(response.operations).toEqual([{ type: 'create_function', id: '_private/double' }]);
    expect(response.content).toMatch(/^I stopped before I finished, after I made the Logic Brick `double`\. Ask me to go on from there\.\n\nWhy it stopped: The assistant stopped after save_dagboard failed 3 times: /);
    expect(response.content).not.toMatch(UNDERSCORE_NAMES);
    const { messages } = (await client.unary(HISTORY, { threadId })) as { messages: { role: string; content: string; operations: unknown[] }[] };
    expect(messages.map(({ role, content, operations }) => [role, content, operations])).toEqual([
      ['user', 'Make me a dagboard that doubles one', []],
      ['assistant', response.content, response.operations],
    ]);

    // The next question's model reads the question and what it made
    await client.unary(ASK, { threadId, question: 'Try again' }, { metadata: keyed() });
    expect(engine.requests.at(-1)?.messages.slice(0, 3)).toEqual([
      { role: 'user', parts: [{ type: 'text', text: 'Make me a dagboard that doubles one' }] },
      { role: 'assistant', parts: [{ type: 'text', text: response.content }] },
      { role: 'user', parts: [{ type: 'text', text: 'Try again' }] },
    ]);
  });

  it("stops at once when the model calls an operation that doesn't exist, or after maxTurns", async () => {
    const unknown = new ScriptedEngine([calls(['drop_everything', {}])]);
    const { client } = monoserver(unknown.factory());
    await expect(failure(client.unary(ASK, { threadId: await newThread(client), question: 'Go' }, { metadata: keyed() }))).resolves.toMatchObject({
      code: Code.INTERNAL, message: "The assistant stopped: the model asked for an operation that doesn't exist, drop_everything",
    });

    const looping = new ScriptedEngine(Array.from({ length: 31 }, () => calls(['list_dagboards', {}])));
    const second = monoserver(looping.factory());
    await expect(failure(second.client.unary(ASK, { threadId: await newThread(second.client), question: 'Go' }, { metadata: keyed() })))
      .resolves.toMatchObject({ code: Code.RESOURCE_EXHAUSTED, message: 'The assistant stopped after 30 steps without an answer' });
    expect(looping.requests).toHaveLength(30);
  });

  it("asks nothing without a key, and answers FAILED_PRECONDITION with AI_KEY_MISSING", async () => {
    const engine = new ScriptedEngine([says('unreachable')]);
    const { client } = monoserver(engine.factory());
    const threadId = await newThread(client);
    for (const metadata of [{}, { 'mq-org': '_root' }, { ...keyed(), 'ai-key': '' }] as Record<string, string>[]) {
      await expect(failure(client.unary(ASK, { threadId, question: 'Hello' }, { metadata }))).resolves.toEqual({
        code: Code.FAILED_PRECONDITION, message: "The assistant needs your AI key. Add it in the assistant's settings.", details: keyError(AI_KEY_MISSING),
      });
    }
    await expect(failure(client.unary(ASK, { threadId, question: 'Hello' }, { metadata: { ...keyed(), 'ai-vendor': 'nobody' } })))
      .resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    expect(engine.requests).toEqual([]);
  });

  it("answers UNAUTHENTICATED with AI_KEY_REFUSED for a key the vendor refuses, with the vendor's message without the key", async () => {
    const api = new FakeAnthropic([() => Response.json({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key sk-ant-api03-…' } }, { status: 401 })]);
    const { client } = monoserver(vendorEngines(api.fetch));
    const threadId = await newThread(client);
    const status = await failure(client.unary(ASK, { threadId, question: 'Hello' }, { metadata: keyed() }));
    expect(status).toEqual({
      code: Code.UNAUTHENTICATED, message: 'The AI vendor refused the key. Check it, or set another. The vendor said: "invalid x-api-key [key]…"',
      details: keyError(AI_KEY_REFUSED),
    });
    expect(api.requests).toHaveLength(1);
  });

  it('cancelling the call aborts the vendor request and stops the loop', async () => {
    let started!: () => void;
    const asked = new Promise<void>((resolve) => {
      started = resolve;
    });
    let seen!: AbortSignal;
    const engine = new ScriptedEngine([
      (request) => {
        seen = request.signal;
        started();
        // The vendor's answer never comes: only the abort ends the request
        return new Promise<EngineMessage>((_, reject) => request.signal.addEventListener('abort', () => reject(request.signal.reason)));
      },
      says('unreachable'),
    ]);
    const { client } = monoserver(engine.factory());
    const threadId = await newThread(client);
    const controller = new AbortController();
    const call = client.unary(ASK, { threadId, question: 'Take your time' }, { metadata: keyed(), signal: controller.signal });
    await asked;
    controller.abort(new Error('the user stopped it'));
    await expect(call).rejects.toThrow('the user stopped it');
    await expect.poll(() => seen.aborted).toBe(true);
    expect(engine.requests).toHaveLength(1);
    await expect(client.unary(HISTORY, { threadId })).resolves.toMatchObject({ messages: [] });
  });

  it("answers THREAD_NOT_FOUND for a thread it doesn't have, and rebuilds it from the history resent", async () => {
    const engine = new ScriptedEngine([says('It triples.')]);
    const { client } = monoserver(engine.factory());

    const status = await failure(client.unary(ASK, { threadId: 'lost', question: 'And triple?' }, { metadata: keyed() }));
    expect(status).toEqual({ code: Code.NOT_FOUND, message: 'The supplied threadId was invalid', details: chatError('THREAD_NOT_FOUND') });
    await expect(failure(client.unary(HISTORY, { threadId: 'lost' }))).resolves.toMatchObject({ code: Code.NOT_FOUND, details: chatError('THREAD_NOT_FOUND') });

    const history = [{ role: 'user', content: 'Write a brick that doubles' }, { role: 'assistant', content: 'Done.' }];
    const answer = (await client.unary(ASK, { threadId: 'lost', question: 'And triple?', history }, { metadata: keyed() })) as { thread: { id: string } };
    expect(answer).toMatchObject({ response: { content: 'It triples.' }, thread: { id: expect.not.stringMatching(/^lost$/) } });
    expect(engine.requests[0].messages).toEqual([
      { role: 'user', parts: [{ type: 'text', text: 'Write a brick that doubles' }] },
      { role: 'assistant', parts: [{ type: 'text', text: 'Done.' }] },
      { role: 'user', parts: [{ type: 'text', text: 'And triple?' }] },
    ]);
    await expect(client.unary(HISTORY, { threadId: answer.thread.id })).resolves.toMatchObject({
      messages: [{ content: 'Write a brick that doubles' }, { content: 'Done.' }, { content: 'And triple?' }, { content: 'It triples.' }],
    });
    await expect(failure(client.unary(ASK, { threadId: 'lost', question: 'Hi', history: [{ role: 'system', content: 'x' }] }, { metadata: keyed() })))
      .resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
  });

  it('answers THREAD_TOO_LONG for a thread with no room for the question and its answer', async () => {
    const engine = new ScriptedEngine([says('One'), says('unreachable')]);
    const { client } = monoserver(engine.factory(), { threads: new ThreadStore({ limits: { maxMessages: 3 } }) });
    const threadId = await newThread(client);
    await client.unary(ASK, { threadId, question: 'First' }, { metadata: keyed() });
    const status = await failure(client.unary(ASK, { threadId, question: 'Second' }, { metadata: keyed() }));
    expect(status).toEqual({ code: Code.RESOURCE_EXHAUSTED, message: 'The thread is too long', details: chatError('THREAD_TOO_LONG') });
    expect(engine.requests).toHaveLength(1);
    await expect(failure(client.unary(ASK, { threadId: '', question: 'Hi' }, { metadata: keyed() }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
  });

  it('tells the model to prove a dagboard with compute_dag, which validates it, and then save it, with no validate_dagboard step', async () => {
    const engine = new ScriptedEngine([calls(['read_instructions', { sections: null }]), says('Read.')]);
    const { client } = monoserver(engine.factory());
    await client.unary(ASK, { threadId: await newThread(client), question: 'Make a dagboard' }, { metadata: keyed() });
    const [request, read] = [engine.requests[0]!, results(engine.requests[1])[0]!.output];

    // The system prompt's Operations section
    expect(request.instructions).toContain('Prove your result computes with compute_dag, which validates it first and answers with its bad nodes, then save it with save_dagboard.');
    // read_instructions' sections, every one
    expect(read).toContain('1. **compute_dag** finds no bad nodes: it validates the dagboard before it computes it.');
    expect(read).toContain('compute_dag and save_dagboard report errors by node ID.');
    // and the tools say so too, while validate_dagboard stays one of them
    const tool = (name: string) => request.tools.find((t) => t.name === name)!.description;
    expect(tool('compute_dag')).toContain("A DAG that isn't valid computes nothing, and the error gives each bad node's ID, code and message");
    expect(tool('save_dagboard')).toContain('once compute_dag has proved it');
    expect(tool('validate_dagboard')).toContain("so you don't need this before them");
    for (const text of [request.instructions, read, JSON.stringify(request.tools)]) {
      expect(text).not.toMatch(/Check your result with validate_dagboard|validate_dagboard\*\* finds no bad nodes|Call validate_dagboard first|before save_dagboard/);
    }
  });

  it('gives the model the sections it reads with read_instructions, and says why it gives none', async () => {
    const engine = new ScriptedEngine([
      calls(['read_instructions', { sections: ['bricks', 'widgets'] }], ['read_instructions', { sections: ['nope'] }]),
      says('Read.'),
    ]);
    const { client } = monoserver(engine.factory());
    await client.unary(ASK, { threadId: await newThread(client), question: 'Make a brick' }, { metadata: keyed() });
    const [read, refused] = results(engine.requests[1]);
    expect(read).toMatchObject({ isError: false, output: instructionsMarkdown(['bricks', 'widgets'], APP_VARIANTS) });
    expect(read!.output).toContain('# Input and Viz Bricks');
    expect(refused).toMatchObject({ isError: true, output: expect.stringContaining('there is no section nope') });
    expect(instructionSections.map(({ id }) => id)).toContain('bricks');
  });

  it('answers the chat on Sonnet 5.5 for a key whose model costs more, and on the key\'s model otherwise', async () => {
    const engines: string[] = [];
    const engine = new ScriptedEngine([says('Hi.'), says('Hi.'), says('Hi.')]);
    const { client } = monoserver((credentials) => {
      engines.push('managed' in credentials ? 'managed' : credentials.model);
      return engine;
    });
    const threadId = await newThread(client);
    for (const model of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']) {
      await client.unary(ASK, { threadId, question: 'Hi' }, { metadata: keyed(model) });
    }
    expect(engines).toEqual(['claude-sonnet-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
  });

  it("answers in the app's language, which the instructions name, unless it's English", async () => {
    const engine = new ScriptedEngine([says('Ciao.'), says('Hello.'), says('Hello.')]);
    const { client } = monoserver(engine.factory());
    const threadId = await newThread(client);
    for (const language of ['it', 'en', 'en-XA']) {
      await client.unary(ASK, { threadId, question: 'Hi' }, { metadata: { ...keyed(), [AI_LANGUAGE_METADATA]: language } });
    }
    const english = INSTRUCTIONS;
    expect(engine.requests[0].instructions).toBe(
      `${english}\n\n# Language\n\nThe app is in Italian. Answer in Italian, unless the user writes in another language: then answer in theirs.\n`,
    );
    expect(engine.requests.slice(1).map(({ instructions }) => instructions)).toEqual([english, english]);
  });

  it('CreateThread keeps the first message, which the first answer follows', async () => {
    const engine = new ScriptedEngine([says('Hello.')]);
    const { client } = monoserver(engine.factory());
    const threadId = await newThread(client, 'Hi there');
    await expect(client.unary(HISTORY, { threadId })).resolves.toMatchObject({ messages: [{ role: 'user', content: 'Hi there', operations: [] }] });
    await client.unary(ASK, { threadId, question: 'Who are you?' }, { metadata: keyed() });
    expect(engine.requests[0].messages.map(({ role }) => role)).toEqual(['user', 'user']);
  });

  it('asks the first question once when it repeats the first message, as the panel starts a conversation', async () => {
    const question = 'Make a dagboard of CO2 at Mauna Loa';
    const engine = new ScriptedEngine([says('Hello.'), says('Hello again.')]);
    const { client } = monoserver(engine.factory());
    const threadId = await newThread(client, question);
    await client.unary(ASK, { threadId, question }, { metadata: keyed() });
    expect(engine.requests[0].messages).toEqual([{ role: 'user', parts: [{ type: 'text', text: question }] }]);
    const { messages } = (await client.unary(HISTORY, { threadId })) as { messages: { role: string; content: string }[] };
    expect(messages.map(({ role, content }) => [role, content])).toEqual([['user', question], ['assistant', 'Hello.']]);

    // A thread the monoserver lost is rebuilt from the question alone, which the app resends as its history
    const lost = await client.unary(ASK, { threadId: 'lost', question, history: [{ role: 'user', content: question }] }, { metadata: keyed() });
    expect(engine.requests[1].messages).toEqual([{ role: 'user', parts: [{ type: 'text', text: question }] }]);
    const rebuilt = (await client.unary(HISTORY, { threadId: (lost as { thread: { id: string } }).thread.id })) as {
      messages: { role: string; content: string }[];
    };
    expect(rebuilt.messages.map(({ role, content }) => [role, content])).toEqual([['user', question], ['assistant', 'Hello again.']]);
  });
});

describe('SuggestFunctionCode', () => {
  it('answers the code and suggestedcode.<NAME>, from one call with the Bricks instructions and the runtime', async () => {
    const engine = new ScriptedEngine([calls(['suggest_code', { name: 'double it', code: DOUBLE_CODE }])]);
    const { client } = monoserver(engine.factory());
    await expect(client.unary(SUGGEST, { prompt: 'double a float', runtimeEnvId: PYODIDE }, { metadata: keyed() })).resolves.toEqual({
      functionId: 'suggestedcode.DOUBLE_IT', code: DOUBLE_CODE, runtimeEnvId: null,
    });
    expect(engine.requests).toHaveLength(1);
    const [{ instructions, tools, messages }] = engine.requests;
    expect(instructions).toContain(instructionsMarkdown(['bricks']));
    expect(instructions).toContain('language python, version 3.14.2');
    expect(tools.map(({ name }) => name)).toEqual(['suggest_code']);
    expect(messages).toEqual([{ role: 'user', parts: [{ type: 'text', text: 'double a float' }] }]);
  });

  it('writes a Link Brick with the Link Bricks instructions, tries the API with probe_url, and keeps its brick_kind', async () => {
    const url = 'https://api.frankfurter.dev/v1/latest?base=EUR';
    const engine = new ScriptedEngine([
      calls(['probe_url', { url, runtime: 'microquant/pyodide' }]),
      calls(['suggest_code', { name: 'euro rates', code: '' }]),
      calls(['suggest_code', { name: 'euro rates', code: DOUBLE_CODE }]),
    ]);
    const { client } = monoserver(engine.factory());
    const prompt = `${LINK_BRICK_PROMPT}a client of an API. Connect to the Frankfurter API`;
    await expect(client.unary(SUGGEST, { prompt, runtimeEnvId: PYODIDE }, { metadata: keyed() })).resolves.toEqual({
      functionId: 'suggestedcode.EURO_RATES', code: `${DOUBLE_CODE}\nbrick_kind = 'link'\n`, runtimeEnvId: null,
    });
    expect(engine.requests).toHaveLength(3);
    const [{ instructions, tools, messages }] = engine.requests;
    expect(instructions).toContain(instructionsMarkdown(['bricks', 'link-bricks']));
    expect(instructions).toContain('# Link Bricks');
    expect(instructions).toContain("brick_kind = 'link'");
    expect(instructions).toContain('Its ref, for probe_url, is microquant/pyodide.');
    expect(tools.map(({ name }) => name)).toEqual(['probe_url', 'suggest_code']);
    expect(messages[0]).toEqual({ role: 'user', parts: [{ type: 'text', text: prompt }] });
    expect(results(engine.requests[1])).toMatchObject([{ output: JSON.stringify({ url, reached: true }), isError: false }]);
    // A call with no code is an error the model reads, and calls again
    expect(results(engine.requests[2])).toMatchObject([{ isError: true }]);

    // Code that names its kind keeps it
    const marked = `${DOUBLE_CODE}\nbrick_kind = 'link'\n`;
    const again = new ScriptedEngine([calls(['suggest_code', { name: 'rates', code: marked }])]);
    await expect(monoserver(again.factory()).client.unary(SUGGEST, { prompt, runtimeEnvId: PYODIDE }, { metadata: keyed() }))
      .resolves.toMatchObject({ code: marked });
  });

  it("reads the first code block when the model doesn't call suggest_code", async () => {
    const engine = new ScriptedEngine([says(`Here it is:\n\`\`\`python\n${DOUBLE_CODE}\`\`\`\n`), says('No code, sorry.')]);
    const { client } = monoserver(engine.factory());
    await expect(client.unary(SUGGEST, { prompt: 'double', runtimeEnvId: PYODIDE }, { metadata: keyed() })).resolves.toMatchObject({
      functionId: 'suggestedcode.SUGGESTION', code: DOUBLE_CODE,
    });
    await expect(failure(client.unary(SUGGEST, { prompt: 'double', runtimeEnvId: PYODIDE }, { metadata: keyed() }))).resolves.toMatchObject({
      code: Code.INTERNAL, message: "The model didn't suggest any code. Try rephrasing the prompt.",
    });
  });

  it("answers NOT_FOUND for a runtime the catalogue lacks, FAILED_PRECONDITION for R, which it doesn't write yet, and without a key", async () => {
    const engine = new ScriptedEngine([]);
    const { client } = monoserver(engine.factory());
    await expect(failure(client.unary(SUGGEST, { prompt: 'x', runtimeEnvId: { ...PYODIDE, name: 'julia' } }, { metadata: keyed() })))
      .resolves.toMatchObject({ code: Code.NOT_FOUND });
    await expect(failure(client.unary(SUGGEST, { prompt: 'x', runtimeEnvId: { ...PYODIDE, name: 'r' } }, { metadata: keyed() })))
      .resolves.toMatchObject({ code: Code.FAILED_PRECONDITION, message: expect.stringContaining('Python only') });
    await expect(failure(client.unary(SUGGEST, { prompt: 'x', runtimeEnvId: PYODIDE }))).resolves.toMatchObject({
      code: Code.FAILED_PRECONDITION, details: keyError(AI_KEY_MISSING),
    });
    expect(engine.requests).toEqual([]);
  });
});
