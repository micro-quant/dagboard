// The conversion of code to import, called over a MessageChannel as backend-worker
// calls it, with the scripted engine and a fake analyser: a notebook converted to import_bundle,
// whose bundle imports; the summary of the bricks' results that the model gets, whatever the code;
// a project's zip, whose specialist hands its notebook on; a
// public GitHub repo's project, or a folder's, read through a fake of GitHub as the repo's zip, and
// the repos it refuses; a workbook, whose tables its bricks read from the draft, and of
// whose results the model gets the first rows, and a project's, which its specialist hands
// on to the spreadsheet specialist; a CSV file alone, converted as a workbook's one table
// with the user's prompt, and whose read_code is refused, as a workbook's is; a project whose
// code reads a data file too large to copy into a brick, which goes in the draft where the
// brick reads it, and of which read_code gives the first lines; a conversion from read_code alone, for a file the analyser refuses; a
// dagboard named like one of the user's, which the conversion saves under a free name; the
// failures, a missing key and a cancellation, after
// which the workspace is unchanged; and the chat, which still offers only the twelve operations,
// the create_widgets feature's, read_instructions and search_functions.

import { createWidgetsOperationNames, importCode, operationNames, SPECIALIST_TOOL } from '@microquant/contracts/ai';
import { AI_KEY_ERROR_DOMAIN, AI_KEY_MISSING, AI_LANGUAGE_METADATA, AI_SPEND_LIMIT_METADATA, AI_VENDOR_METADATA } from '@microquant/contracts/assistant';
import { IMPORT_BUNDLE } from '@microquant/contracts/bundles';
import { CONVERT_CODE, type ConvertCodeEvent, type ConvertCodeResult } from '@microquant/contracts/code-import';
import { Code, type Client } from '@microquant/contracts/rpc';
import { unzipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { calls, says, ScriptedEngine, type EngineFactory, type EngineRequest } from '../../src/assistant/index.ts';
import { unzip } from '../../src/bundles/files.ts';
import { readRepo } from '../../src/bundles/repo.ts';
import { convert } from '../../src/code-import/index.ts';
import {
  ASK, CREATE_THREAD, DOUBLE_CODE, DOUBLE_FIXTURES_CODE, DOUBLING, DOUBLING_ID, failure, keyed, monoserver, ORDERS_TABLE_CODE, ORDERS_TABLE_WITHHELD,
  REGIONAL_REVENUE_CODE, REGIONAL_REVENUES, REVENUE_CODE, SALES_HISTORY_CODE, SALES_HISTORY_REVENUE, SHOWN_DOUBLING, type Monoserver,
} from '../assistant/setup.ts';
import { arc, fn, t, widget } from '../engine/builders.ts';
import { FakeAnalyser, ORDERS, sample } from './fake-analyser.ts';
import { github, LEFT_OUT, MAIN, RELEASE, ROOTS } from './fake-github.ts';

const NOTEBOOK = { name: 'sales_report.ipynb', data: sample('notebooks/sales_report.ipynb') };
const PROJECT = { name: 'sales_project.zip', data: sample('projects/sales_project.zip') };
const SALES = { name: 'sales.csv', data: sample('notebooks/sales.csv') };
const RUNTIME = '_root.lib/pyodide';
const DOUBLED = JSON.stringify({ items: [{ name: 'x', value: { scalar: { float: 21 } } }] });
const WORKBOOK = { name: 'sales.xlsx', data: sample('workbooks/sales.xlsx') };
const SALES_REPO = { host: 'github.com', path: 'ada/sales_project' };
const BOOK = { name: 'sales_book.zip', data: sample('projects/sales_book.zip') };
// bridge-core's CSV sample of 13 weeks of two regions' sales, and its table's data file
const REGIONAL = { name: 'regional_sales.csv', data: sample('workbooks/regional_sales.csv') };
const REGIONAL_TABLE = 'regional_sales/regional_sales.csv';
// bridge-core's sample of two years of orders, over 16 KB, which its code reads, with a file of rates that the zip doesn't hold
const HISTORY = { name: 'sales_history.zip', data: sample('projects/sales_history.zip') };
const HISTORY_ORDERS = 'sales_history/data/orders.csv';
const SALES_ID = 'mq.dagboard.Dagboard/_root/_private/Sales';
// bridge-core's sample Python module
const MODULE = { name: 'portfolio_report.py', data: sample('modules/portfolio_report.py') };
// A table of 1,000 orders, and a widget that shows it. The bricks' nodes give a float, as the fake
// runtime host describes every brick's output
const ORDERS_DAGBOARD = JSON.stringify({
  dag: { nodes: { 1: fn('_private/orders', {}, { '': t.float }), 2: widget({ data: t.series }, {}) }, arcs: [arc(1, '', 2, 'data')] }, tabs: [{ name: 'Orders' }],
});
// What the model gets of the table's columns past their first ten rows, with the table at `at`
const withheldAt = (at: string) => ORDERS_TABLE_WITHHELD.map(({ at: column, ...rest }) => ({ at: `${at}.${column}`, ...rest }));
const SALES_DAGBOARD = JSON.stringify({
  dag: { nodes: { 1: fn('_private/revenue', {}, { '': t.float }), 2: widget({ data: t.series }, {}) }, arcs: [arc(1, '', 2, 'data')] }, tabs: [{ name: 'Sales' }],
});
// The revenue's first ten values, and what the rest of the 20 sum to
const REVENUE_SHOWN = Array.from({ length: 10 }, (_, i) => 2.5 * (2 + i));
const REVENUE_WITHHELD = { rows: 20, sum: 575, min: 5, max: 52.5 };

const REPORT = {
  resource_id: DOUBLING_ID,
  summary: 'Doubles one.',
  map: [
    { file: 'sales_report.ipynb', step: 'parameters', bricks: [], widgets: [], note: 'The inputs.' },
    { file: 'sales_report.ipynb', step: 'load', bricks: ['_private/double'], widgets: ['2'], note: null },
  ],
  checks: [{ step: 'rolling', output: 0, node: '2', status: 'differed', expected: '545', actual: '2', note: 'A test brick.' }],
  missing_packages: [],
};
// REPORT as the model writes it, naming the dagboard and the bricks as people see them
const SHOWN_REPORT = { ...REPORT, resource_id: 'Doubling', map: [REPORT.map[0], { ...REPORT.map[1], bricks: ['double'] }] };

// What a conversion spends with the scripted engine, which reports no tokens, on a model without known prices
const NOTHING_SPENT = { tokens: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }, cost: 0 };

// What a stream's events say: each operation's agent, name, target and error, and the result
async function eventsOf(client: Client, body: unknown, metadata = keyed()): Promise<{ operations: string[][]; result: ConvertCodeResult }> {
  const events: ConvertCodeEvent[] = [];
  for await (const event of client.stream(CONVERT_CODE, body, { metadata })) {
    events.push(event as ConvertCodeEvent);
  }
  const result = events.pop();
  expect(result?.type).toBe('result');
  return {
    operations: events.map((e) => (e.type === 'operation' ? [e.agent, e.operation, e.target, ...(e.error === undefined ? [] : [e.error])] : ['?'])),
    result: result as ConvertCodeResult,
  };
}

// The stream's error, after its events
async function streamFailure(client: Client, body: unknown, metadata: Record<string, string> = keyed()) {
  const events = client.stream(CONVERT_CODE, body, { metadata });
  return failure((async () => {
    while (!(await events.next()).done) {
      // Read to the end
    }
  })());
}

// The drafts the workspace's store makes, each with whether it was closed
function drafts({ store }: Monoserver): { closed: boolean }[] {
  const made: { closed: boolean }[] = [];
  const draft = store.draft.bind(store);
  vi.spyOn(store, 'draft').mockImplementation(() => {
    const store_ = draft();
    const entry = { closed: false };
    made.push(entry);
    const close = store_.close.bind(store_);
    store_.close = () => {
      entry.closed = true;
      close();
    };
    return store_;
  });
  return made;
}

// The workspace has no dagboards and no temporary bricks
async function expectUnchanged({ client, store }: Monoserver): Promise<void> {
  expect(await store.list('mq.dagboard.Dagboard')).toEqual([]);
  await expect(client.unary('mq.faasd.FunctionService/ListFunctions', { org: '_root', query: '_private/.*', queryIsRegex: true }))
    .resolves.toEqual({ items: {} });
}

const textOf = (request: EngineRequest): string => JSON.stringify(request.messages);
// The skeleton of a workbook's dagboard that came with the specialist's answer in a request
function skeletonIn(request: EngineRequest, file: string): { dagboard: unknown; nodes: unknown[]; leftOut: unknown[] } {
  const answer = results(request)[0]!;
  const heading = `## Skeleton of \`${file}\`\n`;
  expect(answer).toContain(heading);
  return JSON.parse(answer.slice(answer.indexOf(heading) + heading.length).split('\n\n## ')[0]!) as never;
}
const toolNames = (request: EngineRequest): string[] => request.tools.map(({ name }) => name);
// The instructions' sections, by title
const titlesOf = (request: EngineRequest): string[] => [...request.instructions.matchAll(/^# (.+)$/gm)].map(([, title]) => title!);
// Every operation but probe_url, the feature's, and the hand-off
const COORDINATOR_TOOLS = [
  ...operationNames.filter((name) => name !== 'probe_url'), 'analyze_code', 'read_code', 'analyze_project', 'analyze_sheet', 'read_sheet', 'import_bundle', SPECIALIST_TOOL,
];
// What each model call resends before any work, in characters: the instructions and the tools.
// The budgets keep each agent's growth in sight, since a conversion makes many calls.
const promptSize = (request: EngineRequest): number => request.instructions.length + JSON.stringify(request.tools).length;
// The operations with which a specialist writes and checks bricks, in the order of every operation
const BRICK_TOOLS = ['list_runtime_environments', 'create_function', 'list_functions', 'validate_function_syntax', 'get_function', 'call_function'];
// The results the model got back for its tool calls in a request
const results = (request: EngineRequest): string[] =>
  (request.messages.at(-1)?.parts ?? []).flatMap((part) => (part.type === 'tool_result' ? [part.output] : []));

describe('a conversion', () => {
  it("gives the model only the first lines of a data file too large to copy, and a small one whole", async () => {
    const rows = Array.from({ length: 2000 }, (_, i) => `2026-01-${String((i % 28) + 1).padStart(2, '0')},${i},${(i * 1.5).toFixed(2)}`);
    const big = { name: 'prices.csv', data: new TextEncoder().encode(`date,id,price\n${rows.join('\n')}\n`) };
    const engine = new ScriptedEngine([
      calls([SPECIALIST_TOOL, { specialist: 'notebook', file: NOTEBOOK.name, brief: '' }]),
      calls(['read_code', { file: big.name, steps: null }], ['read_code', { file: SALES.name, steps: null }]),
      says('## Bricks\nNone.'),
      says('Stopped.'),
    ]);
    const server = monoserver(engine.factory(), { analyser: new FakeAnalyser() });
    await eventsOf(server.client, { code: NOTEBOOK, data: [big, SALES], prompt: '' });

    const [preview, whole] = results(engine.requests[2]!).map((output) => JSON.parse(output) as {
      steps: { source: string; truncated: boolean; lines: { start: number; end: number } }[]; note?: string;
    });
    const [step] = preview!.steps;
    expect(step!.source.length).toBeLessThanOrEqual(4000);
    expect(step!.source.startsWith('date,id,price\n2026-01-01,0,0.00\n')).toBe(true);
    expect(step!.source.endsWith('\n')).toBe(true);
    expect(step!).toMatchObject({ truncated: true, lines: { start: 1, end: step!.source.split('\n').length - 1 } });
    expect(preview!.note).toBe(`The file has ${big.data.byteLength.toLocaleString('en-US')} bytes, more than a brick copies, so only its first lines are given: its brick reads it by URL, as Data files says.`);
    expect(whole!.steps[0]).toMatchObject({ truncated: false, source: new TextDecoder().decode(SALES.data) });
    expect(whole!.note).toBeUndefined();
  });

  it('hands the notebook to its specialist, builds and checks the dagboard, and hands it to the user as a bundle that imports', async () => {
    const analyser = new FakeAnalyser();
    const engine = new ScriptedEngine([
      calls([SPECIALIST_TOOL, { specialist: 'notebook', file: NOTEBOOK.name, brief: 'Data: sales.csv' }]),
      // The notebook specialist, in its own context
      calls(['analyze_code', { file: NOTEBOOK.name }]),
      calls(['read_code', { file: NOTEBOOK.name, steps: ['parameters', 'load'] }], ['read_code', { file: SALES.name, steps: null }]),
      calls(['list_runtime_environments', {}], ['create_function', { name: 'double', code: DOUBLE_CODE, runtime: 'microquant/pyodide' }]),
      calls(['call_function', { function_id: 'double', inputs_json: DOUBLED }]),
      says('## Bricks\n- double: doubles x, checked.'),
      // The coordinator again
      calls(['save_dagboard', { resource_id: 'Doubling', dagboard_json: JSON.stringify(SHOWN_DOUBLING) }], ['compute_dag', { dagboard_json: JSON.stringify(SHOWN_DOUBLING) }]),
      { role: 'assistant', parts: [{ type: 'text', text: 'Here is your dagboard.' }, ...calls(['import_bundle', SHOWN_REPORT]).parts] },
    ]);
    const server = monoserver(engine.factory(), { analyser });
    const made = drafts(server);
    const { operations, result } = await eventsOf(server.client, { code: NOTEBOOK, data: [SALES], prompt: 'Keep it simple.' });
    expect(made).toEqual([{ closed: true }]);

    // Its events name what each operation touched by its stored id
    expect(operations).toEqual([
      ['notebook', 'analyze_code', NOTEBOOK.name],
      ['notebook', 'read_code', NOTEBOOK.name],
      ['notebook', 'read_code', SALES.name],
      ['notebook', 'list_runtime_environments', ''],
      ['notebook', 'create_function', '_private/double'],
      ['notebook', 'call_function', '_private/double'],
      ['coordinator', SPECIALIST_TOOL, 'notebook'],
      ['coordinator', 'save_dagboard', DOUBLING_ID],
      ['coordinator', 'compute_dag', ''],
      ['coordinator', 'import_bundle', DOUBLING_ID],
    ]);
    expect(analyser.calls).toEqual([
      ['analyzeCode', NOTEBOOK.name], ['readCode', NOTEBOOK.name, ['parameters', 'load']], ['readCode', SALES.name],
    ]);
    expect(result).toMatchObject({
      answer: 'Here is your dagboard.',
      report: {
        dagboard: 'Doubling', summary: 'Doubles one.', missingPackages: [],
        map: [REPORT.map[0], REPORT.map[1]],
        checks: [{ step: 'rolling', output: 0, node: '2', status: 'differed', expected: '545', actual: '2', note: 'A test brick.' }],
      },
    });
    expect(await readRepo(unzip(result.bundle!), [])).toMatchObject({ dagboards: [{ id: 'Doubling' }], bricks: [{ id: '_private/double', code: DOUBLE_CODE }], data: [] });

    // The coordinator has its section, every operation and the hand-off, and the user's request
    const [first, specialist] = engine.requests;
    expect(first!.instructions).toContain('# Importing code\n');
    expect(first!.instructions).not.toContain('# Importing a notebook\n');
    // It proves the dagboard with compute_dag, which validates it first, and saves it, with no validate_dagboard step
    expect(first!.instructions).toContain('Prove your result computes with compute_dag, which validates it first and answers with its bad nodes, then save it with save_dagboard.');
    expect(first!.instructions).toContain('1. compute_dag, which validates the dagboard first, finds no bad nodes, and gives every node results');
    expect(first!.instructions).toContain('1. **compute_dag** finds no bad nodes: it validates the dagboard before it computes it.');
    expect(first!.instructions).not.toMatch(/Check your result with validate_dagboard|validate_dagboard(\*\*)? finds no bad nodes/);
    expect(first!.tools.find(({ name }) => name === 'compute_dag')!.description).toContain("A DAG that isn't valid computes nothing");
    expect(toolNames(first!)).toEqual(COORDINATOR_TOOLS);
    expect(textOf(first!)).toContain('`sales_report.ipynb` (57,342 bytes) as a dagboard, with the notebook specialist');
    expect(textOf(first!)).toContain('`sales.csv` (1,200 bytes)');
    expect(textOf(first!)).toContain("The user's prompt:\\n\\nKeep it simple.");
    // The specialist has its own section and context, and doesn't write dagboards or end the import
    expect(titlesOf(specialist!)).toEqual([
      'Using the operations', 'Bricks', 'Link Bricks', 'Apps: Plan the DAG with the reuse ladder', 'Dagboards: Data shapes widgets need', 'Importing a notebook',
    ]);
    expect(toolNames(specialist!)).toEqual([...BRICK_TOOLS, 'probe_url', 'analyze_code', 'read_code']);
    expect(promptSize(first!)).toBeLessThan(60_000);
    expect(promptSize(specialist!)).toBeLessThan(40_000);
    expect(specialist!.messages).toEqual([{ role: 'user', parts: [{ type: 'text', text: 'Import `sales_report.ipynb` (57,342 bytes).\n\nData: sales.csv' }] }]);
    // The code the specialist read stays out of the coordinator's context: it has the specialist's answer
    const coordinator = engine.requests.at(-1)!;
    expect(coordinator.messages).toHaveLength(5);
    expect(textOf(coordinator)).toContain('## Bricks\\n- double: doubles x, checked.');
    expect(textOf(coordinator)).not.toContain('REGION');

    // Nothing reached the workspace until the user imports the bundle
    await expectUnchanged(server);
    await expect(server.client.unary(IMPORT_BUNDLE, { bundle: result.bundle, conflicts: 'skip' }))
      .resolves.toMatchObject({ imported: { dagboards: ['Doubling'], functions: ['_private/double'] } });
    await expect(server.client.unary('mq.faasd.FunctionService/Compute', { functionId: '_private/double', inputs: JSON.parse(DOUBLED) }))
      .resolves.toMatchObject({ outputs: { items: [{ name: '', value: { scalar: { float: 42 } } }] } });
  });

  it('runs a brick on its fixtures as it creates it, so checking it takes no model call of its own, and says why one could not run', async () => {
    const engine = new ScriptedEngine([
      calls(
        ['create_function', { name: 'double', code: DOUBLE_FIXTURES_CODE, runtime: RUNTIME }],
        ['create_function', { name: 'echo', code: 'def handle(y):\n    return y\n', runtime: RUNTIME }],
      ),
      says('Done.'),
    ]);
    const server = monoserver(engine.factory(), { analyser: new FakeAnalyser() });
    const { operations } = await eventsOf(server.client, { code: NOTEBOOK });

    expect(operations).toEqual([['coordinator', 'create_function', '_private/double'], ['coordinator', 'create_function', '_private/echo']]);
    const [doubled, echoed] = results(engine.requests[1]!).map((output) => JSON.parse(output) as unknown);
    // The fixture of x, 21, doubled
    expect(doubled).toEqual({ status: 'created', function_id: 'double', fixtures_run: { functionId: 'double', outputs: { items: [{ value: { scalar: { float: 42 } } }] } } });
    expect(echoed).toEqual({ status: 'created', function_id: 'echo', fixtures_run_failed: expect.stringMatching(/^it couldn't run on its fixtures: .*no fake brick has the code/) });
    await expectUnchanged(server);
  });

  it("gives the model each column's first ten rows of a brick's results, and the rest summed up, in a notebook's and a Python module's conversion", async () => {
    for (const [code, specialist] of [[NOTEBOOK, 'notebook'], [MODULE, 'python']] as const) {
      const engine = new ScriptedEngine([
        calls([SPECIALIST_TOOL, { specialist, file: code.name, brief: '' }]),
        calls(['create_function', { name: 'orders', code: ORDERS_TABLE_CODE, runtime: RUNTIME }]),
        calls(['call_function', { function_id: '_private/orders', inputs_json: '{}' }]),
        says('## Bricks\n- _private/orders: the orders.'),
        calls(['compute_dag', { dagboard_json: ORDERS_DAGBOARD }]),
        says('Stopped.'),
      ]);
      const server = monoserver(engine.factory(), { analyser: new FakeAnalyser() });
      await eventsOf(server.client, { code });

      // The brick's run on its fixtures as it was created, call_function's and compute_dag's
      const [, , created, ran, , computed] = engine.requests;
      expect(JSON.parse(results(created!)[0]!), specialist).toMatchObject({ fixtures_run: { functionId: 'orders', withheld: withheldAt('outputs.items[0].value') } });
      expect(JSON.parse(results(ran!)[0]!), specialist).toMatchObject({ functionId: 'orders', withheld: withheldAt('outputs.items[0].value') });
      expect(JSON.parse(results(computed!)[0]!), specialist).toMatchObject({
        results: [{ id: 1 }, { id: 2, inputs: { items: [{ name: 'data', from: { node: 1, output: '' } }] } }],
        withheld: withheldAt('results[0].results.items[0].value'),
      });
      // Ten of each column's rows, in each
      for (const output of [JSON.parse(results(ran!)[0]!).outputs, JSON.parse(results(computed!)[0]!).results[0].results]) {
        expect(output.items[0].value.dataframe.arrays.map((array: Record<string, { items: unknown[] }>) => Object.values(array)[0]!.items.length)).toEqual([10, 10]);
      }
    }
  });

  it('clears no tool results, which would break the cache, and has the coordinator and the specialists work at medium effort', async () => {
    const engine = new ScriptedEngine([calls([SPECIALIST_TOOL, { specialist: 'notebook', file: NOTEBOOK.name, brief: '' }]), says('Nothing to do.'), says('Done.')]);
    await eventsOf(monoserver(engine.factory(), { analyser: new FakeAnalyser() }).client, { code: NOTEBOOK });
    // The coordinator's call, the specialist's, and the coordinator's again
    expect(engine.requests.map(({ agent, clearToolResults, effort }) => [agent, clearToolResults, effort])).toEqual([
      ['The conversion', undefined, 'medium'], ['The notebook specialist', undefined, 'medium'], ['The conversion', undefined, 'medium'],
    ]);
  });

  it("lists the bricks briefly, and a context that lists again gets only those it hasn't had", async () => {
    const engine = new ScriptedEngine([
      calls([SPECIALIST_TOOL, { specialist: 'notebook', file: NOTEBOOK.name, brief: '' }]),
      calls(['list_functions', {}]),
      calls(['create_function', { name: 'double', code: DOUBLE_CODE, runtime: RUNTIME }]),
      calls(['list_functions', {}]),
      says('## Bricks\n- double'),
      says('Done.'),
    ]);
    await eventsOf(monoserver(engine.factory(), { analyser: new FakeAnalyser() }).client, { code: NOTEBOOK });
    type Listing = { items: Record<string, { doc: string; inputs: string[]; outputs: string[] }>; note: string };
    const first = JSON.parse(results(engine.requests[2]!)[0]!) as Listing;
    const known = Object.keys(first.items);
    expect(known.length).toBeGreaterThan(0);
    for (const { doc, inputs, outputs } of Object.values(first.items)) {
      expect(doc.length).toBeLessThanOrEqual(160);
      expect(doc).not.toContain('\n');
      expect([...inputs, ...outputs].every((entry) => typeof entry === 'string')).toBe(true);
    }
    expect(first.note).toMatch(/^Each brick's docstring is cut to its first sentence: get_function gives/);
    const again = JSON.parse(results(engine.requests[4]!)[0]!) as Listing;
    expect(Object.keys(again.items)).toEqual([expect.stringMatching(/double$/)]);
    expect(again.items[Object.keys(again.items)[0]!]).toMatchObject({ inputs: ['x: scalar'] });
    expect(again.note).toContain(`The other ${known.length} bricks are as listed earlier in this conversation.`);
  });

  it("hands a project's zip to the project specialist, which hands its notebook on with the modules it imports, and imports the bundle", async () => {
    const analyser = new FakeAnalyser();
    const inZip = (path: string): string => `${PROJECT.name}/sales_project/${path}`;
    const brief = 'Part of the project sales_project.zip, weekly sales. It imports sales/metrics.py, and reads data/orders.csv (263 bytes).';
    const report = { ...REPORT, map: [{ file: inZip('report.ipynb'), step: 'totals', bricks: ['_private/double'], widgets: ['2'], note: null }], checks: [] };
    const engine = new ScriptedEngine([
      calls([SPECIALIST_TOOL, { specialist: 'project', file: PROJECT.name, brief: '' }]),
      // The project specialist, in its own context
      calls(['analyze_project', { file: PROJECT.name }], ['read_code', { file: inZip('README.md'), steps: null }]),
      calls(
        ['read_code', { file: inZip('.env'), steps: null }], ['analyze_project', { file: inZip('report.ipynb') }],
        ['analyze_sheet', { file: inZip('data/orders.csv') }],
      ),
      calls([SPECIALIST_TOOL, { specialist: 'notebook', file: inZip('report.ipynb'), brief }]),
      // The notebook specialist, in a context of its own, which reads the module the notebook imports
      calls(['analyze_code', { file: inZip('report.ipynb') }], ['read_code', { file: inZip('sales/metrics.py'), steps: null }]),
      calls([SPECIALIST_TOOL, { specialist: 'python', file: inZip('sales/metrics.py'), brief: '' }], ['read_code', { file: 'other.zip/a.py', steps: null }]),
      calls(['list_runtime_environments', {}], ['create_function', { name: 'double', code: DOUBLE_CODE, runtime: RUNTIME }]),
      says('## Bricks\n- _private/double: the weekly totals, from report.ipynb `totals`, checked.'),
      // The project specialist again, which can't hand the project to itself
      calls([SPECIALIST_TOOL, { specialist: 'project', file: PROJECT.name, brief: '' }]),
      says('## Bricks\n- _private/double, for sales_project.zip/sales_project/report.ipynb `totals`.'),
      // The coordinator again
      calls(['save_dagboard', { resource_id: DOUBLING_ID, dagboard_json: JSON.stringify(DOUBLING) }], ['compute_dag', { dagboard_json: JSON.stringify(DOUBLING) }]),
      calls(['import_bundle', report]),
    ]);
    const server = monoserver(engine.factory(), { analyser });
    const { operations, result } = await eventsOf(server.client, { code: PROJECT });

    expect(operations).toEqual([
      ['project', 'analyze_project', PROJECT.name],
      ['project', 'read_code', inZip('README.md')],
      ['project', 'read_code', inZip('.env'), `${inZip('.env')} is left out of the project, as a hidden file or folder, so it isn't read`],
      ['project', 'analyze_project', inZip('report.ipynb'), `${inZip('report.ipynb')} isn't a project's zip: analyze_code reads it`],
      ['project', 'analyze_sheet', inZip('data/orders.csv'), `${inZip('data/orders.csv')} isn't an Excel workbook (.xlsx or .xlsm), which is what can be read as a spreadsheet`],
      ['notebook', 'analyze_code', inZip('report.ipynb')],
      ['notebook', 'read_code', inZip('sales/metrics.py')],
      ['notebook', SPECIALIST_TOOL, 'python', "ask_specialist isn't one of your operations: the coordinator builds the dagboard from your answer"],
      [
        'notebook', 'read_code', 'other.zip/a.py',
        "there's no file other.zip/a.py; the files are sales_project.zip or a file of sales_project.zip as `sales_project.zip/<path>`",
      ],
      ['notebook', 'list_runtime_environments', ''],
      ['notebook', 'create_function', '_private/double'],
      ['project', SPECIALIST_TOOL, 'notebook'],
      ['project', SPECIALIST_TOOL, 'project', "there's no specialist project for you; the specialists are notebook, python, spreadsheet"],
      ['coordinator', SPECIALIST_TOOL, 'project'],
      ['coordinator', 'save_dagboard', DOUBLING_ID],
      ['coordinator', 'compute_dag', ''],
      ['coordinator', 'import_bundle', DOUBLING_ID],
    ]);
    // Each file of the zip is read from the zip, by its path in it
    expect(analyser.calls).toEqual([
      ['analyzeProject', PROJECT.name], ['readCode', inZip('README.md')], ['analyzeCode', inZip('report.ipynb')], ['readCode', inZip('sales/metrics.py')],
    ]);
    expect(result.report!.map).toEqual(report.map);
    expect(await readRepo(unzip(result.bundle!), [])).toMatchObject({ dagboards: [{ id: 'Doubling' }], bricks: [{ id: '_private/double' }] });

    // The coordinator's first request, the project specialist's, then the notebook specialist's after three of the project's
    const [first, project] = engine.requests;
    const notebook = engine.requests[4];
    expect(textOf(first!)).toContain('Import the project `sales_project.zip` (6,329 bytes) as a dagboard, with the project specialist.');
    // The project specialist has its section, the operations a specialist has, and a hand-off to the file specialists
    expect(titlesOf(project!)).toEqual(['Using the operations', 'Bricks', 'Importing a project']);
    expect(promptSize(project!)).toBeLessThan(32_000);
    expect(toolNames(project!)).toEqual([...BRICK_TOOLS, 'analyze_code', 'read_code', 'analyze_project', 'analyze_sheet', 'read_sheet', SPECIALIST_TOOL]);
    const handOff = project!.tools.find(({ name }) => name === SPECIALIST_TOOL)!;
    expect((handOff.inputSchema.properties as Record<string, { enum?: string[] }>).specialist!.enum).toEqual(['notebook', 'python', 'spreadsheet']);
    // The notebook specialist hands nothing on, and hears where its file is
    expect(toolNames(notebook!)).not.toContain(SPECIALIST_TOOL);
    expect(notebook!.messages).toEqual([{ role: 'user', parts: [{ type: 'text', text: `Import \`${inZip('report.ipynb')}\` (a file of the project sales_project.zip).\n\n${brief}` }] }]);
    // What the notebook specialist read stays out of the project specialist's context, and both out of the coordinator's
    expect(textOf(engine.requests.at(-1)!)).not.toContain('resample');
    expect(textOf(engine.requests.at(-1)!)).not.toContain('Weekly sales');
    expect(textOf(engine.requests[9]!)).not.toContain('resample');
    expect(textOf(engine.requests[9]!)).toContain('the weekly totals, from report.ipynb');
    await expectUnchanged(server);
  });

  it("converts a GitHub repo's project as the repo's zip, read at its default branch, and names the repo and the commit", async () => {
    const analyser = new FakeAnalyser();
    const host = github();
    const inRepo = (path: string): string => `sales_project.zip/${path}`;
    const report = { ...REPORT, map: [{ file: inRepo('report.ipynb'), step: 'totals', bricks: ['_private/double'], widgets: ['2'], note: null }], checks: [] };
    const engine = new ScriptedEngine([
      calls([SPECIALIST_TOOL, { specialist: 'project', file: 'sales_project.zip', brief: '' }]),
      // The project specialist reads the repo's files from its zip, by their paths in the repo
      calls(['analyze_project', { file: 'sales_project.zip' }], ['read_code', { file: inRepo('sales/metrics.py'), steps: null }]),
      calls(['list_runtime_environments', {}], ['create_function', { name: 'double', code: DOUBLE_CODE, runtime: RUNTIME }]),
      says('## Bricks\n- _private/double, for sales_project.zip/report.ipynb `totals`.'),
      // The coordinator again
      calls(['save_dagboard', { resource_id: DOUBLING_ID, dagboard_json: JSON.stringify(DOUBLING) }], ['compute_dag', { dagboard_json: JSON.stringify(DOUBLING) }]),
      calls(['import_bundle', report]),
    ]);
    const server = monoserver(engine.factory(), { analyser, git: { fetch: host.fetch, roots: ROOTS } });
    const { operations, result } = await eventsOf(server.client, { repo: 'https://github.com/ada/sales_project', prompt: 'The weekly totals' });

    expect(operations).toEqual([
      ['project', 'analyze_project', 'sales_project.zip'],
      ['project', 'read_code', inRepo('sales/metrics.py')],
      ['project', 'list_runtime_environments', ''],
      ['project', 'create_function', '_private/double'],
      ['coordinator', SPECIALIST_TOOL, 'project'],
      ['coordinator', 'save_dagboard', DOUBLING_ID],
      ['coordinator', 'compute_dag', ''],
      ['coordinator', 'import_bundle', DOUBLING_ID],
    ]);
    expect(analyser.calls).toEqual([['analyzeProject', 'sales_project.zip'], ['readCode', inRepo('sales/metrics.py')]]);
    expect(result.source).toEqual({ repo: SALES_REPO, ref: 'main', commit: MAIN });
    expect(result.report!.map).toEqual(report.map);
    expect(await readRepo(unzip(result.bundle!), [])).toMatchObject({ dagboards: [{ id: 'Doubling' }], bricks: [{ id: '_private/double' }] });
    // The coordinator hears where the zip's files are from, and the user's prompt
    const first = textOf(engine.requests[0]!);
    expect(first).toMatch(/Import the project `sales_project\.zip` \([\d,]+ bytes\) as a dagboard, with the project specialist\. /);
    expect(first).toContain(
      `The zip holds the files of the GitHub repo github.com/ada/sales_project at main, commit ${MAIN}, leaving out ${LEFT_OUT.size} hidden, generated or compiled files.`,
    );
    expect(first).toContain('The weekly totals');
    expect(host.asked.filter((url) => url.startsWith(ROOTS.githubApi))).toHaveLength(3);
    await expectUnchanged(server);
  });

  it("converts a folder of a GitHub repo, at a branch, as the project, and names the folder", async () => {
    const analyser = new FakeAnalyser();
    const engine = new ScriptedEngine([
      calls([SPECIALIST_TOOL, { specialist: 'project', file: 'sales_project.zip', brief: '' }]),
      calls(['read_code', { file: 'sales_project.zip/run_report.py', steps: null }]),
      says('## Bricks\nNone: run_report.py only runs the report.'),
      says('Nothing to import: the project only runs its report.'),
    ]);
    const server = monoserver(engine.factory(), { analyser, git: { fetch: github().fetch, roots: ROOTS } });
    const { operations, result } = await eventsOf(server.client, { repo: 'https://github.com/ada/sales_project/tree/release/2/apps/sales' });

    expect(operations).toEqual([['project', 'read_code', 'sales_project.zip/run_report.py'], ['coordinator', SPECIALIST_TOOL, 'project']]);
    expect(result).toEqual({
      type: 'result', answer: 'Nothing to import: the project only runs its report.',
      source: { repo: SALES_REPO, ref: 'release/2', commit: RELEASE, folder: 'apps/sales' }, spent: NOTHING_SPENT,
    });
    expect(textOf(engine.requests[0]!)).toContain(
      `The zip holds the files of the folder apps/sales of the GitHub repo github.com/ada/sales_project at release/2, commit ${RELEASE}, leaving out ${LEFT_OUT.size}`,
    );
    await expectUnchanged(server);
  });

  it("refuses a repo it can't read, or a request with both code and a repo, before it asks the model", async () => {
    const engine = new ScriptedEngine();
    const host = github();
    const server = monoserver(engine.factory(), { analyser: new FakeAnalyser(), git: { fetch: host.fetch, roots: ROOTS } });
    const refusals: [body: unknown, code: number, message: string][] = [
      [{ repo: 'https://github.com/ada/nothing' }, Code.NOT_FOUND, "There's no public repo github.com/ada/nothing"],
      [{ repo: 'https://gitlab.com/ada/sales_project' }, Code.INVALID_ARGUMENT, 'Only repos on GitHub convert'],
      [{ repo: 'https://github.com/ada/sales_project/tree/main/notes' }, Code.NOT_FOUND, 'has no folder notes at main'],
      [{ repo: 'https://github.com/ada/sales_project', data: [{ name: 'sales_project.zip', data: new Uint8Array(1) }] }, Code.INVALID_ARGUMENT, 'A data file is named sales_project.zip'],
      [{ code: PROJECT, repo: 'https://github.com/ada/sales_project' }, Code.INVALID_ARGUMENT, ''],
    ];
    for (const [body, code, message] of refusals) {
      const status = await streamFailure(server.client, body);
      expect(status.code, JSON.stringify(body).slice(0, 80)).toBe(code);
      expect(status.message).toContain(message);
    }
    // Without the key, it asks GitHub nothing either
    const asked = host.asked.length;
    const status = await streamFailure(server.client, { repo: 'https://github.com/ada/sales_project' }, {});
    expect(status.code).toBe(Code.FAILED_PRECONDITION);
    expect(host.asked).toHaveLength(asked);
    expect(engine.requests).toEqual([]);
    await expectUnchanged(server);
  });

  it("hands a workbook to the spreadsheet specialist, puts its tables in the draft for its bricks, and gives the model only the results' first rows", async () => {
    const analyser = new FakeAnalyser();
    const engine = new ScriptedEngine([
      calls([SPECIALIST_TOOL, { specialist: 'spreadsheet', file: WORKBOOK.name, brief: '' }]),
      // The spreadsheet specialist
      calls(['analyze_sheet', { file: WORKBOOK.name }]),
      calls(['read_sheet', { file: WORKBOOK.name, ranges: ['Inputs!B3'] }], ['analyze_sheet', { file: WORKBOOK.name }]),
      // create_function runs the brick on its fixtures too, so the specialist needs no call_function
      calls(['create_function', { name: 'revenue', code: REVENUE_CODE, runtime: RUNTIME }]),
      says('## Bricks\n- _private/revenue: Orders!E2:E21, checked: its sum is 575.'),
      // The coordinator again, which checks the skeleton that came with the answer
      (request) => {
        const { dagboard } = skeletonIn(request, WORKBOOK.name);
        return calls(['validate_dagboard', { dagboard_json: JSON.stringify(dagboard) }], ['compute_dag', { dagboard_json: JSON.stringify(dagboard) }]);
      },
      calls(['save_dagboard', { resource_id: SALES_ID, dagboard_json: SALES_DAGBOARD }], ['compute_dag', { dagboard_json: SALES_DAGBOARD }]),
      calls(['import_bundle', {
        resource_id: SALES_ID, summary: 'The revenue of each order.',
        map: [{ file: WORKBOOK.name, step: 'Orders!E2:E21', bricks: ['_private/revenue'], widgets: [], note: null }],
        checks: [{ step: 'Orders!E2:E21', output: 0, node: '1', status: 'matched', expected: '575', actual: '575', note: null }],
        missing_packages: [],
      }]),
    ]);
    const server = monoserver(engine.factory(), { analyser });
    const { operations, result } = await eventsOf(server.client, { code: WORKBOOK });
    expect(operations).toEqual([
      ['spreadsheet', 'analyze_sheet', WORKBOOK.name],
      ['spreadsheet', 'read_sheet', WORKBOOK.name],
      ['spreadsheet', 'analyze_sheet', WORKBOOK.name],
      ['spreadsheet', 'create_function', '_private/revenue'],
      ['coordinator', SPECIALIST_TOOL, 'spreadsheet'],
      ['coordinator', 'validate_dagboard', ''],
      ['coordinator', 'compute_dag', ''],
      ['coordinator', 'save_dagboard', SALES_ID],
      ['coordinator', 'compute_dag', ''],
      ['coordinator', 'import_bundle', SALES_ID],
    ]);
    // The tables went in the draft once
    expect(analyser.calls).toEqual([
      ['analyzeSheet', WORKBOOK.name], ['sheetTables', WORKBOOK.name], ['readSheet', WORKBOOK.name, ['Inputs!B3']], ['analyzeSheet', WORKBOOK.name],
    ]);
    const [first, specialist, analysed, read, created, answered, checked] = engine.requests;
    // The specialist's answer came with the skeleton the conversion built: the inputs' widgets with
    // the workbook's values, and the table's loader, which validates and computes
    expect(skeletonIn(answered!, WORKBOOK.name)).toMatchObject({
      nodes: [
        { node: 1, input: 'Inputs!B3', widget: 'Float Input' },
        { node: 2, input: 'Inputs!B4', widget: 'Single Select' },
        { node: 3, table: 'Orders!A1:F21', brick: 'load_orders' },
      ],
      leftOut: [],
    });
    const [valid, computed] = results(checked!);
    expect(JSON.parse(valid!)).toEqual({});
    // Every node computes, and the inputs give the workbook's values: the fake runtime has no run for the loader's code
    const { results: nodes } = JSON.parse(computed!) as { results: { id: number; results: { items?: { value: unknown }[] } }[] };
    expect(nodes.map(({ id, results: values }) => [id, values.items?.[0]?.value]).sort()).toEqual([
      [1, { scalar: { float: 0.25 } }], [2, { scalar: { string: 'North' } }], [3, undefined],
    ]);
    expect(textOf(first!)).toContain(`Import the workbook \`sales.xlsx\` (${WORKBOOK.data.byteLength.toLocaleString('en-US')} bytes) as a dagboard, with the spreadsheet specialist`);
    expect(toolNames(first!)).toEqual(COORDINATOR_TOOLS);
    // The spreadsheet specialist writes no API client, and reads no code but a project's
    expect(titlesOf(specialist!)).toEqual([
      'Using the operations', 'Bricks', 'Apps: Plan the DAG with the reuse ladder', 'Dagboards: Data shapes widgets need', 'Importing a spreadsheet',
    ]);
    expect(toolNames(specialist!)).toEqual([...BRICK_TOOLS, 'read_code', 'analyze_sheet', 'read_sheet']);
    expect(promptSize(specialist!)).toBeLessThan(34_000);
    // Each table comes with the brick that the conversion wrote to load it, the second analysis too
    expect(JSON.parse(results(analysed!)[0]!)).toMatchObject({ tables: [{ id: 'Orders!A1:F21', dataFile: ORDERS.path, loader: 'load_orders' }] });
    expect(JSON.parse(results(read!)[0]!)).toEqual({ file: WORKBOOK.name, cells: [{ cell: 'Inputs!B3', type: 'number', value: 0.25, formula: null }], withheld: 0, truncated: false });
    expect(JSON.parse(results(read!)[1]!)).toMatchObject({ tables: [{ id: 'Orders!A1:F21', loader: 'load_orders' }] });

    // The brick read the table from the draft, in its fixtures' run and compute_dag, and the model got its first ten values, and the rest summed up
    const table = [{ path: ORDERS.path, bytes: new TextEncoder().encode(ORDERS.text), digest: expect.any(String) }];
    expect(server.hostCalls.filter(([method]) => method === 'computeTmpFn').map(([, , , files]) => files)).toEqual([table, table]);
    const revenue = { items: [{ value: { series: { index: { dimensions: [{ size: 20 }] }, values: { doubles: { items: REVENUE_SHOWN } } } } }] };
    expect(JSON.parse(results(created!)[0]!)).toEqual({
      status: 'created', function_id: 'revenue',
      fixtures_run: { functionId: 'revenue', outputs: revenue, withheld: [{ at: 'outputs.items[0].value.series.values.doubles', ...REVENUE_WITHHELD }] },
    });
    const dag = JSON.parse(results(engine.requests.at(-1)!)[1]!) as { results: { results: unknown; inputs: unknown }[]; withheld: unknown[] };
    // The widget's input names the brick's output, which the answer gives once
    expect([dag.results[0]!.results, dag.results[1]!.inputs]).toEqual([revenue, { items: [{ name: 'data', from: { node: 1, output: '' } }] }]);
    expect(dag.withheld).toEqual([{ at: 'results[0].results.items[0].value.series.values.doubles', ...REVENUE_WITHHELD }]);

    // The bundle carries the table the brick reads, and the workspace has nothing until the user imports it
    expect(await readRepo(unzip(result.bundle!), [])).toMatchObject({ bricks: [{ id: '_private/revenue' }], data: [{ path: ORDERS.path }] });
    expect(result.report).toMatchObject({ dagboard: 'Sales', checks: [{ step: 'Orders!E2:E21', status: 'matched' }] });
    await expectUnchanged(server);
    await expect(server.store.dataPaths()).resolves.toEqual([]);
    await expect(server.client.unary(IMPORT_BUNDLE, { bundle: result.bundle, conflicts: 'skip' }))
      .resolves.toMatchObject({ imported: { dagboards: ['Sales'], functions: ['_private/revenue'], data: [ORDERS.path] } });
    await expect(server.store.dataPaths()).resolves.toEqual([ORDERS.path]);
    // Outside a workbook's conversion, a result is whole
    const whole = await server.client.unary('mq.faasd.FunctionService/Compute', { functionId: '_private/revenue', inputs: {} });
    expect((whole as { outputs: { items: { value: { series: { values: { doubles: { items: number[] } } } } }[] } }).outputs.items[0]!.value.series.values.doubles.items)
      .toHaveLength(20);
  });

  it("hands a CSV file alone to the spreadsheet specialist with the prompt, puts it in the draft as its table's data file, and gives the model only the results' first rows", async () => {
    const analyser = new FakeAnalyser();
    const prompt = "Forecast next quarter's revenue by region";
    const engine = new ScriptedEngine([
      calls([SPECIALIST_TOOL, { specialist: 'spreadsheet', file: REGIONAL.name, brief: prompt }]),
      // The spreadsheet specialist
      calls(['analyze_sheet', { file: REGIONAL.name }]),
      calls(['create_function', { name: 'revenue', code: REGIONAL_REVENUE_CODE, runtime: RUNTIME }]),
      calls(['call_function', { function_id: '_private/revenue', inputs_json: '{}' }]),
      says("## Bricks\n- _private/revenue: each row's revenue, from regional_sales/regional_sales.csv. There were no saved values to compare with."),
      // The coordinator again
      calls(['save_dagboard', { resource_id: SALES_ID, dagboard_json: SALES_DAGBOARD }]),
      calls(['import_bundle', {
        resource_id: SALES_ID, summary: 'The revenue of each week and region.',
        map: [{ file: REGIONAL.name, step: 'regional_sales', bricks: ['_private/revenue'], widgets: [], note: null }],
        checks: [], missing_packages: [],
      }]),
    ]);
    const server = monoserver(engine.factory(), { analyser });
    const { operations, result } = await eventsOf(server.client, { code: REGIONAL, prompt });
    expect(operations).toEqual([
      ['spreadsheet', 'analyze_sheet', REGIONAL.name],
      ['spreadsheet', 'create_function', '_private/revenue'],
      ['spreadsheet', 'call_function', '_private/revenue'],
      ['coordinator', SPECIALIST_TOOL, 'spreadsheet'],
      ['coordinator', 'save_dagboard', SALES_ID],
      ['coordinator', 'import_bundle', SALES_ID],
    ]);
    expect(analyser.calls).toEqual([['analyzeSheet', REGIONAL.name], ['sheetTables', REGIONAL.name]]);
    const [first, specialist, analysed, , ran] = engine.requests;
    expect(textOf(first!)).toContain(`Import the CSV file \`regional_sales.csv\` (${REGIONAL.data.byteLength} bytes) as a dagboard, with the spreadsheet specialist`);
    expect(textOf(first!)).toContain(`The user's prompt:\\n\\n${prompt}`);
    expect(specialist!.instructions).toContain('## A CSV file\n');
    // The table's columns, and its first ten rows only
    const [table] = (JSON.parse(results(analysed!)[0]!) as { tables: { dataFile: string; rows: number; sample: unknown[] }[] }).tables;
    expect([table!.dataFile, table!.rows, table!.sample.length]).toEqual([REGIONAL_TABLE, 26, 10]);

    // The brick read the table from the draft, in its fixtures' run and call_function, and the model got its first ten revenues, and the rest summed up
    const regional = [{ path: REGIONAL_TABLE, bytes: REGIONAL.data, digest: expect.any(String) }];
    expect(server.hostCalls.filter(([method]) => method === 'computeTmpFn').map(([, , , files]) => files)).toEqual([regional, regional]);
    expect(JSON.parse(results(ran!)[0]!)).toEqual({
      functionId: 'revenue',
      outputs: { items: [{ value: { series: { index: { dimensions: [{ size: 26 }] }, values: { doubles: { items: REGIONAL_REVENUES.slice(0, 10) } } } } }] },
      withheld: [{ at: 'outputs.items[0].value.series.values.doubles', rows: 26, sum: 3451.25, min: 75, max: 181.5 }],
    });

    // The bundle carries the table the brick reads, and the workspace has nothing until the user imports it
    expect(await readRepo(unzip(result.bundle!), [])).toMatchObject({ bricks: [{ id: '_private/revenue' }], data: [{ path: REGIONAL_TABLE }] });
    expect(result.report).toMatchObject({ dagboard: 'Sales', checks: [] });
    await expectUnchanged(server);
    await expect(server.client.unary(IMPORT_BUNDLE, { bundle: result.bundle, conflicts: 'skip' }))
      .resolves.toMatchObject({ imported: { dagboards: ['Sales'], functions: ['_private/revenue'], data: [REGIONAL_TABLE] } });
  });

  it("refuses read_code on a CSV file alone or a workbook, so the model gets no rows past the table's first ten", async () => {
    const lastRow = new TextDecoder().decode(REGIONAL.data).trim().split('\n').at(-1)!;
    for (const code of [REGIONAL, WORKBOOK]) {
      const analyser = new FakeAnalyser();
      const engine = new ScriptedEngine([
        calls([SPECIALIST_TOOL, { specialist: 'spreadsheet', file: code.name, brief: '' }]),
        // The spreadsheet specialist, and the coordinator, who try to read the file whole
        calls(['read_code', { file: code.name, steps: null }]),
        says('## Bricks\nNone yet.'),
        calls(['read_code', { file: code.name, steps: null }]),
        says('Nothing to import.'),
      ]);
      const server = monoserver(engine.factory(), { analyser });
      const { operations, result } = await eventsOf(server.client, { code, prompt: '' });

      const refused = `read_code reads no file in the import of ${code.name}, whose data the AI vendor gets only the first rows of: read it with analyze_sheet and read_sheet`;
      expect(operations).toEqual([
        ['spreadsheet', 'read_code', code.name, refused],
        ['coordinator', SPECIALIST_TOOL, 'spreadsheet'],
        ['coordinator', 'read_code', code.name, refused],
      ]);
      expect(result).toEqual({ type: 'result', answer: 'Nothing to import.', spent: NOTHING_SPENT });
      // The analyser read nothing, and no request to the vendor holds the CSV file's last row
      expect(analyser.calls).toEqual([]);
      expect(engine.requests.map(textOf).filter((text) => text.includes(lastRow))).toEqual([]);
      await expectUnchanged(server);
    }
  });

  it("hands a project's workbook on to the spreadsheet specialist, whose tables go in the draft, and from then on gives the model only the results' first rows", async () => {
    const analyser = new FakeAnalyser();
    const inZip = (path: string): string => `${BOOK.name}/sales_book/${path}`;
    const brief = 'Part of the project sales_book.zip, the sales workbook and its regions\' targets.';
    const engine = new ScriptedEngine([
      calls([SPECIALIST_TOOL, { specialist: 'project', file: BOOK.name, brief: '' }]),
      // The project specialist, which finds a workbook to convert, and one of data
      calls(['analyze_project', { file: BOOK.name }]),
      calls([SPECIALIST_TOOL, { specialist: 'spreadsheet', file: inZip('sales.xlsx'), brief }]),
      // The spreadsheet specialist, in a context of its own, which reads the workbook from the zip
      calls(['analyze_sheet', { file: inZip('sales.xlsx') }]),
      calls(['read_sheet', { file: inZip('sales.xlsx'), ranges: ['Inputs!B3'] }], ['read_sheet', { file: inZip('README.md'), ranges: null }]),
      calls(['create_function', { name: 'revenue', code: REVENUE_CODE, runtime: RUNTIME }]),
      calls(['call_function', { function_id: '_private/revenue', inputs_json: '{}' }]),
      says('## Bricks\n- _private/revenue: Orders!E2:E21, checked: its sum is 575.'),
      says('## Bricks\n- _private/revenue, for sales_book.zip/sales_book/sales.xlsx Orders!E2:E21.\n\n## Data files\n- sales/Orders.csv, read by _private/revenue.'),
      // The coordinator again
      calls(['save_dagboard', { resource_id: SALES_ID, dagboard_json: SALES_DAGBOARD }], ['compute_dag', { dagboard_json: SALES_DAGBOARD }]),
      calls(['import_bundle', {
        resource_id: SALES_ID, summary: 'The revenue of each order.',
        map: [{ file: inZip('sales.xlsx'), step: 'Orders!E2:E21', bricks: ['_private/revenue'], widgets: [], note: null }],
        checks: [{ step: 'Orders!E2:E21', output: 0, node: '1', status: 'matched', expected: '575', actual: '575', note: null }],
        missing_packages: [],
      }]),
    ]);
    const server = monoserver(engine.factory(), { analyser });
    const { operations, result } = await eventsOf(server.client, { code: BOOK });
    expect(operations).toEqual([
      ['project', 'analyze_project', BOOK.name],
      ['spreadsheet', 'analyze_sheet', inZip('sales.xlsx')],
      ['spreadsheet', 'read_sheet', inZip('sales.xlsx')],
      ['spreadsheet', 'read_sheet', inZip('README.md'), `${inZip('README.md')} isn't an Excel workbook (.xlsx or .xlsm), which is what can be read as a spreadsheet`],
      ['spreadsheet', 'create_function', '_private/revenue'],
      ['spreadsheet', 'call_function', '_private/revenue'],
      ['project', SPECIALIST_TOOL, 'spreadsheet'],
      ['coordinator', SPECIALIST_TOOL, 'project'],
      ['coordinator', 'save_dagboard', SALES_ID],
      ['coordinator', 'compute_dag', ''],
      ['coordinator', 'import_bundle', SALES_ID],
    ]);
    // The workbook is read from the zip, and its tables went in the draft once
    expect(analyser.calls).toEqual([
      ['analyzeProject', BOOK.name], ['analyzeSheet', inZip('sales.xlsx')], ['sheetTables', inZip('sales.xlsx')], ['readSheet', inZip('sales.xlsx'), ['Inputs!B3']],
    ]);
    const [, , overview, spreadsheet, analysed, , , ran] = engine.requests;
    expect(JSON.parse(results(overview!)[0]!).files.map(({ path, kind }: { path: string; kind: string }) => [path, kind])).toEqual([
      ['sales_book/README.md', 'text'], ['sales_book/data/regions.xlsx', 'data'], ['sales_book/sales.xlsx', 'workbook'],
    ]);
    expect(spreadsheet!.instructions).toContain('# Importing a spreadsheet\n');
    expect(spreadsheet!.messages).toEqual([{ role: 'user', parts: [{ type: 'text', text: `Import \`${inZip('sales.xlsx')}\` (a file of the project sales_book.zip).\n\n${brief}` }] }]);
    expect(JSON.parse(results(analysed!)[0]!)).toMatchObject({ tables: [{ id: 'Orders!A1:F21', dataFile: ORDERS.path }] });

    // The brick read the table from the draft, in its fixtures' run, call_function and compute_dag, and the model got its first ten values, and the rest summed up, as for a workbook alone
    const table = [{ path: ORDERS.path, bytes: new TextEncoder().encode(ORDERS.text), digest: expect.any(String) }];
    expect(server.hostCalls.filter(([method]) => method === 'computeTmpFn').map(([, , , files]) => files)).toEqual([table, table, table]);
    expect(JSON.parse(results(ran!)[0]!).withheld).toEqual([{ at: 'outputs.items[0].value.series.values.doubles', ...REVENUE_WITHHELD }]);
    expect(JSON.parse(results(engine.requests.at(-1)!)[1]!).withheld).toEqual([{ at: 'results[0].results.items[0].value.series.values.doubles', ...REVENUE_WITHHELD }]);

    // The bundle carries the table, which imports with the dagboard
    expect(await readRepo(unzip(result.bundle!), [])).toMatchObject({ bricks: [{ id: '_private/revenue' }], data: [{ path: ORDERS.path }] });
    expect(result.report!.map).toEqual([{ file: inZip('sales.xlsx'), step: 'Orders!E2:E21', bricks: ['_private/revenue'], widgets: [], note: null }]);
    await expectUnchanged(server);
    await expect(server.client.unary(IMPORT_BUNDLE, { bundle: result.bundle, conflicts: 'skip' }))
      .resolves.toMatchObject({ imported: { dagboards: ['Sales'], functions: ['_private/revenue'], data: [ORDERS.path] } });
  });

  it("puts the data files a project's code reads in the draft, where its bricks read them whatever their size, and the bundle carries them", async () => {
    const analyser = new FakeAnalyser();
    const inZip = (path: string): string => `${HISTORY.name}/sales_history/${path}`;
    const brief = `Part of the project sales_history.zip. It reads data/${HISTORY_ORDERS} (34,338 bytes), and names data/eur_rates.csv, which it doesn't hold.`;
    const dagboardId = 'mq.dagboard.Dagboard/_root/_private/Sales history';
    const dag = { nodes: { 1: fn('_private/history_revenue', {}, { '': t.float }), 2: widget({ data: t.float }, {}) }, arcs: [arc(1, '', 2, 'data')] };
    const dagboard = JSON.stringify({ dag, tabs: [{ name: 'Sales history' }] });
    const engine = new ScriptedEngine([
      calls([SPECIALIST_TOOL, { specialist: 'project', file: HISTORY.name, brief: '' }]),
      // The project specialist, whose overview names where the orders are, then the Python module specialist
      calls(['analyze_project', { file: HISTORY.name }]),
      calls([SPECIALIST_TOOL, { specialist: 'python', file: inZip('history.py'), brief }]),
      calls(['analyze_code', { file: inZip('history.py') }]),
      calls(['create_function', { name: 'history_revenue', code: SALES_HISTORY_CODE, runtime: RUNTIME }]),
      calls(['call_function', { function_id: '_private/history_revenue', inputs_json: '{}' }]),
      says(`## Bricks\n- _private/history_revenue: the total revenue, ${SALES_HISTORY_REVENUE}.`),
      says('## Bricks\n- _private/history_revenue, for sales_history.zip/sales_history/history.py.'),
      // The coordinator again
      calls(['save_dagboard', { resource_id: dagboardId, dagboard_json: dagboard }], ['compute_dag', { dagboard_json: dagboard }]),
      calls(['import_bundle', {
        resource_id: dagboardId, summary: 'The revenue of two years of orders.',
        map: [{ file: inZip('history.py'), step: 'file', bricks: ['_private/history_revenue'], widgets: [], note: null }], checks: [], missing_packages: [],
      }]),
    ]);
    const server = monoserver(engine.factory(), { analyser });
    const { operations, result } = await eventsOf(server.client, { code: HISTORY });
    expect(operations).toEqual([
      ['project', 'analyze_project', HISTORY.name],
      ['python', 'analyze_code', inZip('history.py')],
      ['python', 'create_function', '_private/history_revenue'],
      ['python', 'call_function', '_private/history_revenue'],
      ['project', SPECIALIST_TOOL, 'python'],
      ['coordinator', SPECIALIST_TOOL, 'project'],
      ['coordinator', 'save_dagboard', dagboardId],
      ['coordinator', 'compute_dag', ''],
      ['coordinator', 'import_bundle', dagboardId],
    ]);

    // The overview names where the orders, which the code reads, go in the workspace's data files, and nothing else: the
    // rates aren't in the zip, so they stay the brick's URL to read
    const overview = JSON.parse(results(engine.requests[2]!)[0]!) as { files: { path: string; size: number; dataFile: string | null }[] };
    expect(overview.files.map(({ path, dataFile }) => [path, dataFile])).toEqual([
      ['sales_history/README.md', null], ['sales_history/data/orders.csv', HISTORY_ORDERS], ['sales_history/history.py', null],
    ]);
    expect(overview.files[1]!.size).toBeGreaterThan(16 * 1024);

    // The brick read the orders from the draft, whole, in its fixtures' run, call_function and compute_dag
    const orders = unzipSync(HISTORY.data)['sales_history/data/orders.csv']!;
    const read = [{ path: HISTORY_ORDERS, bytes: orders, digest: expect.any(String) }];
    expect(server.hostCalls.filter(([method]) => method === 'computeTmpFn').map(([, , , files]) => files)).toEqual([read, read, read]);
    expect(JSON.parse(results(engine.requests[6]!)[0]!)).toEqual({ functionId: 'history_revenue', outputs: { items: [{ value: { scalar: { float: SALES_HISTORY_REVENUE } } }] } });

    // The bundle carries the orders, which import with the dagboard, and the workspace has nothing until then
    expect(await readRepo(unzip(result.bundle!), [])).toMatchObject({ bricks: [{ id: '_private/history_revenue' }], data: [{ path: HISTORY_ORDERS }] });
    await expectUnchanged(server);
    await expect(server.store.dataPaths()).resolves.toEqual([]);
    await expect(server.client.unary(IMPORT_BUNDLE, { bundle: result.bundle, conflicts: 'skip' }))
      .resolves.toMatchObject({ imported: { dagboards: ['Sales history'], functions: ['_private/history_revenue'], data: [HISTORY_ORDERS] } });
    await expect(server.store.dataFile(HISTORY_ORDERS)).resolves.toEqual(orders);
  });

  it("gives the model the first lines of a large data file of a project's zip, as of one the user added, and a summary of the bricks' results", async () => {
    const inZip = (path: string): string => `${HISTORY.name}/sales_history/${path}`;
    const engine = new ScriptedEngine([
      calls([SPECIALIST_TOOL, { specialist: 'project', file: HISTORY.name, brief: '' }]),
      // The project specialist, whose project holds no workbook
      calls(['read_code', { file: inZip('data/orders.csv'), steps: null }], ['read_code', { file: inZip('README.md'), steps: null }]),
      calls(['create_function', { name: 'orders', code: ORDERS_TABLE_CODE, runtime: RUNTIME }]),
      calls(['call_function', { function_id: '_private/orders', inputs_json: '{}' }]),
      says('## Bricks\n- _private/orders: the orders.'),
      // The coordinator again
      calls(['compute_dag', { dagboard_json: ORDERS_DAGBOARD }]),
      says('Stopped.'),
    ]);
    const server = monoserver(engine.factory(), { analyser: new FakeAnalyser() });
    await eventsOf(server.client, { code: HISTORY });

    // The orders, over 16 KB, to their first lines; the README, which isn't data, whole
    const unzipped = unzipSync(HISTORY.data);
    const orders = unzipped['sales_history/data/orders.csv']!;
    expect(orders.byteLength).toBeGreaterThan(16 * 1024);
    const [preview, readme] = results(engine.requests[2]!).map((output) => JSON.parse(output) as {
      steps: { source: string; truncated: boolean; lines: { start: number; end: number } }[]; note?: string;
    });
    const [step] = preview!.steps;
    expect(step!.source.length).toBeLessThanOrEqual(4000);
    expect(step!.source.endsWith('\n')).toBe(true);
    expect(new TextDecoder().decode(orders).startsWith(step!.source)).toBe(true);
    expect(step!).toMatchObject({ truncated: true, lines: { start: 1, end: step!.source.split('\n').length - 1 } });
    expect(preview!.note).toBe(
      `The file has ${orders.byteLength.toLocaleString('en-US')} bytes, so only its first lines are given, for its columns and the shape of its rows: ` +
        "a brick reads it from the workspace's data files, at the dataFile analyze_project gives it.",
    );
    expect(readme!.steps[0]).toMatchObject({ truncated: false, source: new TextDecoder().decode(unzipped['sales_history/README.md']) });
    expect(readme!.note).toBeUndefined();

    // The brick's run on its fixtures as it was created, call_function's and compute_dag's
    const [, , , created, ran, , computed] = engine.requests;
    expect(JSON.parse(results(created!)[0]!)).toMatchObject({ fixtures_run: { functionId: 'orders', withheld: withheldAt('outputs.items[0].value') } });
    expect(JSON.parse(results(ran!)[0]!)).toMatchObject({ functionId: 'orders', withheld: withheldAt('outputs.items[0].value') });
    expect(JSON.parse(results(computed!)[0]!)).toMatchObject({ withheld: withheldAt('results[0].results.items[0].value') });
  });

  it('works from read_code alone when the analyser refuses the file, and hands over only a saved dagboard that validates', async () => {
    const analyser = new FakeAnalyser();
    const old = { name: 'old.ipynb', data: new TextEncoder().encode(JSON.stringify({ nbformat: 3, cells: [{ id: 'c1', cell_type: 'code', source: 'x = 1' }] })) };
    const engine = new ScriptedEngine([
      calls([SPECIALIST_TOOL, { specialist: 'notebook', file: old.name, brief: '' }]),
      calls(['analyze_code', { file: old.name }]),
      calls(['read_code', { file: old.name, steps: null }], ['save_dagboard', { resource_id: DOUBLING_ID, dagboard_json: '{}' }]),
      calls(['create_function', { name: 'double', code: DOUBLE_CODE, runtime: RUNTIME }]),
      says('One brick, _private/double.'),
      calls(['import_bundle', REPORT]),
      calls(['save_dagboard', { resource_id: DOUBLING_ID, dagboard_json: JSON.stringify(DOUBLING) }], ['import_bundle', REPORT]),
    ]);
    const { operations, result } = await eventsOf(monoserver(engine.factory(), { analyser }).client, { code: old });
    expect(operations).toEqual([
      ['notebook', 'analyze_code', old.name, 'old.ipynb is in nbformat 3, and only nbformat 4 can be analysed'],
      ['notebook', 'read_code', old.name],
      ['notebook', 'save_dagboard', DOUBLING_ID, "save_dagboard isn't one of your operations: the coordinator builds the dagboard from your answer"],
      ['notebook', 'create_function', '_private/double'],
      ['coordinator', SPECIALIST_TOOL, 'notebook'],
      ['coordinator', 'import_bundle', DOUBLING_ID, 'dagboard not found'],
      ['coordinator', 'save_dagboard', DOUBLING_ID],
      ['coordinator', 'import_bundle', DOUBLING_ID],
    ]);
    expect(textOf(engine.requests[3]!)).toContain('x = 1');
    expect((await readRepo(unzip(result.bundle!), [])).bricks.map(({ id }) => id)).toEqual(['_private/double']);
  });

  it('runs on Claude Sonnet 5.5 throughout when the key\'s model costs more, and prices each call at Sonnet\'s prices', async () => {
    // 100,000 input and 10,000 output tokens a call: $0.30 on Claude Sonnet 5.5
    const usage = { input: 100_000, cacheRead: 0, cacheWrite: 0, output: 10_000 };
    const script = () => new ScriptedEngine([
      { ...calls([SPECIALIST_TOOL, { specialist: 'notebook', file: NOTEBOOK.name, brief: '' }]), usage },
      { ...calls(['list_runtime_environments', {}]), usage },
      { ...says('## Bricks\n- none'), usage },
      { ...says('Done.'), usage },
    ]);
    const run = async (metadata: Record<string, string>) => {
      const engine = script();
      const models: string[] = [];
      const factory: EngineFactory = (credentials) => ({
        reply: (request) => {
          models.push('managed' in credentials ? 'managed' : credentials.model);
          return engine.reply(request);
        },
      });
      const { result } = await eventsOf(monoserver(factory, { analyser: new FakeAnalyser() }).client, { code: NOTEBOOK }, metadata);
      return { models, spent: result.spent };
    };

    // The coordinator's two calls and the specialist's two, all on Sonnet
    const opus = await run(keyed('claude-opus-5-5'));
    expect(opus.models).toEqual(['claude-sonnet-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5-5']);
    expect(opus.spent!.cost).toBeCloseTo(1.2, 10);
    // Sonnet itself, a cheaper model, one the app doesn't list and another vendor's keep the key's model throughout
    for (const model of ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-next']) {
      expect((await run(keyed(model))).models).toEqual([model, model, model, model]);
    }
    expect((await run({ ...keyed('gpt-5.5'), [AI_VENDOR_METADATA]: 'openai' })).models).toEqual(['gpt-5.5', 'gpt-5.5', 'gpt-5.5', 'gpt-5.5']);
  });

  it('stops at its one spend limit whichever model\'s call reaches it', async () => {
    // $0.30 for each call, the coordinator's and the specialist's, all on Claude Sonnet 5.5
    const usage = { input: 100_000, cacheRead: 0, cacheWrite: 0, output: 10_000 };
    const engine = new ScriptedEngine([
      { ...calls([SPECIALIST_TOOL, { specialist: 'notebook', file: NOTEBOOK.name, brief: '' }]), usage },
      { ...calls(['list_runtime_environments', {}]), usage },
      { ...calls(['list_runtime_environments', {}]), usage },
      { ...says('## Bricks\n- none'), usage },
    ]);
    const server = monoserver(engine.factory(), { analyser: new FakeAnalyser() });
    const metadata = { ...keyed('claude-opus-5-5'), [AI_SPEND_LIMIT_METADATA]: '1' };
    const events: ConvertCodeEvent[] = [];
    await expect((async () => {
      for await (const event of server.client.stream(CONVERT_CODE, { code: NOTEBOOK }, { metadata })) {
        events.push(event as ConvertCodeEvent);
      }
    })()).rejects.toMatchObject({ code: Code.RESOURCE_EXHAUSTED, message: expect.stringContaining('spend limit of $1.00, having spent about $1.20') });
    // $0.90 is under the limit, so the fourth call ran, and the coordinator's next didn't
    expect(engine.requests).toHaveLength(4);
  });

  it('stops at the spend limit before a further model call, and hands over the last dagboard it saved, unfinished', async () => {
    // 200,000 output tokens on Claude Sonnet 5.5, which an Opus key's conversion runs on, at $10 a million: $2, over a $1.50 limit
    const costly = { input: 20_000, cacheRead: 0, cacheWrite: 0, output: 200_000 };
    const engine = new ScriptedEngine([
      {
        ...calls(
          ['create_function', { name: 'double', code: DOUBLE_CODE, runtime: 'microquant/pyodide' }],
          ['save_dagboard', { resource_id: 'Doubling', dagboard_json: JSON.stringify(SHOWN_DOUBLING) }],
        ),
        usage: costly,
      },
      calls(['import_bundle', SHOWN_REPORT]),
    ]);
    const server = monoserver(engine.factory(), { analyser: new FakeAnalyser() });
    const events: ConvertCodeEvent[] = [];
    for await (const event of server.client.stream(CONVERT_CODE, { code: NOTEBOOK }, { metadata: { ...keyed('claude-opus-5-5'), [AI_SPEND_LIMIT_METADATA]: '1.5' } })) {
      events.push(event as ConvertCodeEvent);
    }
    const result = events.pop() as ConvertCodeResult;

    expect(engine.requests).toHaveLength(1);
    // Each operation's event says what the conversion has spent so far
    const spent = { tokens: costly, cost: 2.04 };
    expect(events).toEqual([
      expect.objectContaining({ operation: 'create_function', spent }), expect.objectContaining({ operation: 'save_dagboard', spent }),
    ]);
    const why = 'The conversion stopped at its spend limit of $1.50, having spent about $2.04 with your AI vendor. Raise the limit in the AI settings to let it go further.';
    expect(result).toMatchObject({
      type: 'result', answer: why, unfinished: why, spent,
      report: { dagboard: 'Doubling', summary: expect.stringMatching(/^Unfinished: .*spend limit of \$1\.50/), map: [], checks: [], missingPackages: [] },
    });
    expect(await readRepo(unzip(result.bundle!), [])).toMatchObject({ dagboards: [{ id: 'Doubling' }], bricks: [{ id: '_private/double', code: DOUBLE_CODE }] });
    await expectUnchanged(server);
  });

  it('tried again after it stopped, builds on the bricks it wrote in the same draft rather than writing them again', async () => {
    // 200,000 output tokens on Claude Sonnet 5.5, at $10 a million: $2, over a $1.50 limit
    const costly = { input: 0, cacheRead: 0, cacheWrite: 0, output: 200_000 };
    const engine = new ScriptedEngine([
      calls([SPECIALIST_TOOL, { specialist: 'notebook', file: NOTEBOOK.name, brief: '' }]),
      { ...calls(['create_function', { name: 'double', code: DOUBLE_CODE, runtime: RUNTIME }]), usage: costly },
      // Tried again: the coordinator reads the brick the first attempt wrote, which the draft still has
      calls(['get_function', { function_id: 'double' }]),
      says('Done.'),
    ]);
    const server = monoserver(engine.factory(), { analyser: new FakeAnalyser() });
    const made = drafts(server);
    const metadata = { ...keyed('claude-opus-5-5'), [AI_SPEND_LIMIT_METADATA]: '1.5' };
    await expect(streamFailure(server.client, { code: NOTEBOOK }, metadata)).resolves.toMatchObject({ code: Code.RESOURCE_EXHAUSTED });
    expect(made).toEqual([{ closed: false }]);

    const { operations } = await eventsOf(server.client, { code: NOTEBOOK }, metadata);
    expect(made).toEqual([{ closed: true }]);
    expect(operations).toEqual([['coordinator', 'get_function', '_private/double']]);
    const first = textOf(engine.requests[2]!);
    expect(first).toContain('An earlier attempt at this conversion stopped before it was done');
    expect(first).toMatch(/It wrote and checked these bricks: `[^`]*double`/);
    await expectUnchanged(server);
  });

  it('starts afresh in a new draft for another request, and drops the draft it kept', async () => {
    const engine = new ScriptedEngine([
      calls([SPECIALIST_TOOL, { specialist: 'notebook', file: NOTEBOOK.name, brief: '' }]),
      calls(['create_function', { name: 'double', code: DOUBLE_CODE, runtime: RUNTIME }]),
      () => Promise.reject(new Error('The vendor failed')),
      says('Done.'),
    ]);
    const server = monoserver(engine.factory(), { analyser: new FakeAnalyser() });
    const made = drafts(server);
    await streamFailure(server.client, { code: NOTEBOOK });
    expect(made).toEqual([{ closed: false }]);
    await eventsOf(server.client, { code: NOTEBOOK, prompt: 'Another one.' });
    expect(made).toEqual([{ closed: true }, { closed: true }]);
    expect(textOf(engine.requests[3]!)).not.toContain('An earlier attempt');
  });

  it("tells an agent that reads the same steps again that it read them already, rather than send them twice", async () => {
    const engine = new ScriptedEngine([
      calls([SPECIALIST_TOOL, { specialist: 'notebook', file: NOTEBOOK.name, brief: '' }]),
      calls(['read_code', { file: NOTEBOOK.name, steps: null }]),
      calls(['read_code', { file: NOTEBOOK.name, steps: ['load'] }], ['read_code', { file: SALES.name, steps: null }]),
      says('Nothing to write.'),
      says('Done.'),
    ]);
    const server = monoserver(engine.factory(), { analyser: new FakeAnalyser() });
    await eventsOf(server.client, { code: NOTEBOOK, data: [SALES] });
    const [again, sales] = results(engine.requests[3]!);
    expect(again).toBe(`You have already read all of \`${NOTEBOOK.name}\` earlier in this conversation, and its answer is still above: use that rather than read it again.`);
    expect(sales).not.toMatch(/already read/);
  });

  it("fails at the spend limit when it has saved no dagboard, saying what it spent", async () => {
    const engine = new ScriptedEngine([{ ...calls(['list_runtime_environments', {}]), usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 800_000 } }, says('Done.')]);
    const server = monoserver(engine.factory(), { analyser: new FakeAnalyser() });
    await expect(streamFailure(server.client, { code: NOTEBOOK }, keyed('claude-opus-5-5'))).resolves.toMatchObject({
      code: Code.RESOURCE_EXHAUSTED, message: expect.stringMatching(/^The conversion stopped at its spend limit of \$7\.00, having spent about \$8\.00/),
    });
    expect(engine.requests).toHaveLength(1);
  });

  it("refuses to save the dagboard under a name the user's workspace has, suggesting a free one, and saves its own again", async () => {
    const engine = new ScriptedEngine([
      calls(['create_function', { name: 'double', code: DOUBLE_CODE, runtime: 'microquant/pyodide' }]),
      calls(['save_dagboard', { resource_id: 'Doubling', dagboard_json: JSON.stringify(SHOWN_DOUBLING) }]),
      calls(['save_dagboard', { resource_id: 'Doubling 3', dagboard_json: JSON.stringify(SHOWN_DOUBLING) }]),
      calls(['save_dagboard', { resource_id: 'Doubling 3', dagboard_json: JSON.stringify(SHOWN_DOUBLING) }]),
      calls(['import_bundle', { ...SHOWN_REPORT, resource_id: 'Doubling 3' }]),
    ]);
    const server = monoserver(engine.factory(), { analyser: new FakeAnalyser() });
    // The user's own Doubling, and a Doubling 2
    for (const objectId of ['Doubling', 'Doubling 2']) {
      await server.client.unary('mq.object_store.SimpleObjectStore/PutObject', {
        bucket: { org: '_root', name: '_private', objectType: 'mq.dagboard.Dagboard' }, objectId, object: { '@type': 'mq.dagboard.Dagboard', ...DOUBLING, tabs: [{ name: 'Mine' }] },
      });
    }
    const { operations, result } = await eventsOf(server.client, { code: NOTEBOOK });
    const converted = 'mq.dagboard.Dagboard/_root/_private/Doubling 3';
    expect(operations).toEqual([
      ['coordinator', 'create_function', '_private/double'],
      ['coordinator', 'save_dagboard', DOUBLING_ID,
        "the user already has a dagboard Doubling, which the converted one mustn't replace: save it under a name they don't have, such as Doubling 3, and name that in import_bundle"],
      ['coordinator', 'save_dagboard', converted],
      ['coordinator', 'save_dagboard', converted],
      ['coordinator', 'import_bundle', converted],
    ]);
    expect(result.report).toMatchObject({ dagboard: 'Doubling 3' });

    // The user's Doubling is as it was, and the bundle imports beside it
    await expect(server.client.unary(IMPORT_BUNDLE, { bundle: result.bundle, conflicts: 'skip' }))
      .resolves.toMatchObject({ imported: { dagboards: ['Doubling 3'], functions: ['_private/double'] }, skipped: { dagboards: [] } });
    const { object } = (await server.client.unary('mq.object_store.SimpleObjectStore/GetObject', {
      objectRef: { bucket: { objectType: 'mq.dagboard.Dagboard', org: '_root', name: '_private' }, ref: { objectId: 'Doubling' } },
    })) as { object: { tabs: { name: string }[] } };
    expect(object.tabs.map(({ name }) => name)).toEqual(['Mine']);
  });

  it("refuses a dagboard that doesn't validate", async () => {
    const engine = new ScriptedEngine([calls(['import_bundle', { ...REPORT, resource_id: 'mq.dagboard.Dagboard/_root/_private/Broken' }]), says('It has a bad arc.')]);
    const server = monoserver(engine.factory(), { analyser: new FakeAnalyser() });
    // A dagboard of the workspace, which the draft sees, whose arc leads to no node
    const broken = { ...DOUBLING, dag: { ...DOUBLING.dag, arcs: [{ ...DOUBLING.dag.arcs[0], target: { nodeId: '9', name: 'x' } }] } };
    await server.client.unary('mq.object_store.SimpleObjectStore/PutObject', {
      bucket: { org: '_root', name: '_private', objectType: 'mq.dagboard.Dagboard' }, objectId: 'Broken', object: { '@type': 'mq.dagboard.Dagboard', ...broken },
    });
    const { operations, result } = await eventsOf(server.client, { code: NOTEBOOK });
    expect(operations).toHaveLength(1);
    expect(operations[0]![3]).toMatch(/^the dagboard doesn't validate: .*Fix it, save it again with save_dagboard, and call import_bundle again$/);
    expect(result).toEqual({ type: 'result', answer: 'It has a bad arc.', spent: NOTHING_SPENT });
  });

  it("tells the coordinator that steps which became the same bricks and widgets may share a map entry, and reports one entry per step", async () => {
    const quarter = { file: NOTEBOOK.name, bricks: ['double'], widgets: ['2'], note: 'Doubles each quarter.' };
    const engine = new ScriptedEngine([
      calls(
        ['create_function', { name: 'double', code: DOUBLE_CODE, runtime: RUNTIME }],
        ['save_dagboard', { resource_id: 'Doubling', dagboard_json: JSON.stringify(SHOWN_DOUBLING) }],
      ),
      calls(['import_bundle', { ...SHOWN_REPORT, map: [SHOWN_REPORT.map[0], { ...quarter, step: null, steps: ['load', 'q2', 'q3'] }] }]),
      says('Here is your dagboard.'),
    ]);
    const server = monoserver(engine.factory(), { analyser: new FakeAnalyser() });
    const { result } = await eventsOf(server.client, { code: NOTEBOOK });
    const stored = { ...quarter, bricks: ['_private/double'] };
    expect(result.report!.map).toEqual([REPORT.map[0], { ...stored, step: 'load' }, { ...stored, step: 'q2' }, { ...stored, step: 'q3' }]);
    const [first] = engine.requests;
    expect(first!.instructions).toContain('may share one entry, which names them all in steps.');
    expect(first!.tools.find(({ name }) => name === 'import_bundle')!.description).toContain('with one entry for steps that became the same bricks and widgets with the same note');
  });

  it("stops after a brick fails three times, and the workspace doesn't change", async () => {
    const bad = { name: 'double', code: 'return 2 * x', runtime: RUNTIME };
    const engine = new ScriptedEngine([
      calls(['create_function', { name: 'one', code: DOUBLE_CODE, runtime: RUNTIME }]),
      calls(['create_function', bad]), calls(['create_function', bad]), calls(['create_function', bad]),
    ]);
    const server = monoserver(engine.factory(), { analyser: new FakeAnalyser() });
    const made = drafts(server);
    const status = await streamFailure(server.client, { code: NOTEBOOK });
    // It wrote the brick one, so its draft is kept for trying the conversion again
    expect(made).toEqual([{ closed: false }]);
    expect(status).toMatchObject({ code: Code.INTERNAL });
    expect(status.message).toMatch(/^The conversion stopped after create_function failed 3 times: failed to save function: /);
    await expectUnchanged(server);
  });

  it("gives the coordinator a specialist's failure, and ends without a bundle when the model gives up", async () => {
    const bad = { name: 'double', code: 'return 2 * x', runtime: RUNTIME };
    const engine = new ScriptedEngine([
      calls([SPECIALIST_TOOL, { specialist: 'notebook', file: NOTEBOOK.name, brief: '' }]),
      calls(['create_function', bad]), calls(['create_function', bad]), calls(['create_function', bad]),
      says("I couldn't convert it: its bricks don't load."),
    ]);
    const server = monoserver(engine.factory(), { analyser: new FakeAnalyser() });
    const { operations, result } = await eventsOf(server.client, { code: NOTEBOOK });
    expect(operations.map(([agent, operation]) => `${agent} ${operation}`)).toEqual([
      'notebook create_function', 'notebook create_function', 'notebook create_function', `coordinator ${SPECIALIST_TOOL}`,
    ]);
    expect(operations[3]![3]).toMatch(/^The notebook specialist stopped after create_function failed 3 times: /);
    expect(result).toEqual({ type: 'result', answer: "I couldn't convert it: its bricks don't load.", spent: NOTHING_SPENT });
    await expectUnchanged(server);
  });

  it("has the coordinator and the specialists write in the app's language, and English needs no Language section", async () => {
    const engine = new ScriptedEngine([
      calls([SPECIALIST_TOOL, { specialist: 'notebook', file: NOTEBOOK.name, brief: '' }]),
      says('Fatto.'),
      says('Non sono riuscito a convertirlo.'),
      says("I couldn't convert it."),
    ]);
    const { client } = monoserver(engine.factory(), { analyser: new FakeAnalyser() });
    await eventsOf(client, { code: NOTEBOOK }, { ...keyed(), [AI_LANGUAGE_METADATA]: 'it' });
    await eventsOf(client, { code: NOTEBOOK }, { ...keyed(), [AI_LANGUAGE_METADATA]: 'en' });
    const language = (request: EngineRequest) => request.instructions.slice(request.instructions.indexOf('# Language'));
    const [coordinator, specialist, after, english] = engine.requests as [EngineRequest, EngineRequest, EngineRequest, EngineRequest];
    expect(language(coordinator)).toBe(
      "# Language\n\nThe app is in Italian. The user reads your answers, and the report's summary and notes in the app, so write them in Italian, " +
        "though the app's messages to you are in English. Leave code, and the names in it, as they are.\n",
    );
    expect(specialist.instructions).not.toBe(coordinator.instructions);
    expect(language(specialist)).toBe(language(coordinator));
    expect(language(after)).toBe(language(coordinator));
    expect(english.instructions).not.toContain('# Language');
  });

  it('needs the key, and asks the model nothing without it', async () => {
    const engine = new ScriptedEngine();
    const analyser = new FakeAnalyser();
    const status = await streamFailure(monoserver(engine.factory(), { analyser }).client, { code: NOTEBOOK }, {});
    expect(status).toMatchObject({ code: Code.FAILED_PRECONDITION, details: [{ reason: AI_KEY_MISSING, domain: AI_KEY_ERROR_DOMAIN }] });
    expect(engine.requests).toEqual([]);
    expect(analyser.calls).toEqual([]);
  });

  it("stops when it's cancelled, and the workspace doesn't change", async () => {
    const cancel = new AbortController();
    const engine = new ScriptedEngine([
      calls(['create_function', { name: 'double', code: DOUBLE_CODE, runtime: RUNTIME }]),
      // Waits until the call is cancelled
      (request) => new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(request.signal.reason as Error))),
    ]);
    const server = monoserver(engine.factory(), { analyser: new FakeAnalyser() });
    const made = drafts(server);
    const events = server.client.stream(CONVERT_CODE, { code: NOTEBOOK }, { metadata: keyed(), signal: cancel.signal });
    await expect(events.next()).resolves.toMatchObject({ value: { operation: 'create_function', target: '_private/double' } });
    await vi.waitFor(() => expect(engine.requests).toHaveLength(2));
    cancel.abort();
    await expect(events.next()).rejects.toMatchObject({ name: 'AbortError' });
    // The model's request was cancelled too, and the brick stayed in the draft, which is kept for trying again
    await vi.waitFor(() => expect(engine.requests[1]!.signal.aborted).toBe(true));
    await vi.waitFor(() => expect(made).toEqual([{ closed: false }]));
    await expectUnchanged(server);
  });

  it.each<[string, unknown, RegExp]>([
    ['no file', {}, /^code must be a file, \{name, data\}/],
    [
      'a file of another kind', { code: { ...SALES, name: 'sales.json' } },
      /^A conversion takes a notebook \(\.ipynb\), a Python module \(\.py\), a project's zip \(\.zip\), an Excel workbook \(\.xlsx, \.xlsm\) or a CSV file alone \(\.csv\), not sales\.json$/,
    ],
    ['a workbook with data files', { code: WORKBOOK, data: [SALES] }, /^A workbook's conversion takes no data files: its tables are its data$/],
    ['a CSV file with data files', { code: REGIONAL, data: [SALES] }, /^A CSV file's conversion takes no data files: it converts alone, as one table$/],
    ['eleven data files', { code: NOTEBOOK, data: Array.from({ length: 11 }, (_, i) => ({ ...SALES, name: `${i}.csv` })) }, /at most 10 data files, not 11$/],
    ['two files of one name', { code: NOTEBOOK, data: [SALES, SALES] }, /^Two files are named sales\.csv$/],
    ['a file over 20 MB', { code: NOTEBOOK, data: [{ name: 'big.csv', data: new Uint8Array(20 * 2 ** 20 + 1) }] }, /^big\.csv is 20\.0 MB, over the 20 MB/],
    ['a prompt that isn\'t text', { code: NOTEBOOK, prompt: 1 }, /^prompt must be text$/],
  ])('refuses %s', async (_, body, message) => {
    const engine = new ScriptedEngine();
    const status = await streamFailure(monoserver(engine.factory()).client, body);
    expect(status.code).toBe(Code.INVALID_ARGUMENT);
    expect(status.message).toMatch(message);
    expect(engine.requests).toEqual([]);
  });

  it('stops when the turns run out, the specialists\' included', async () => {
    const engine = new ScriptedEngine([
      calls([SPECIALIST_TOOL, { specialist: 'python', file: 'tool.py', brief: '' }]),
      calls(['list_functions', {}]),
      calls(['list_functions', {}]),
    ]);
    const { router } = monoserver(engine.factory());
    const operations: string[] = [];
    const run = convert({
      engine, draft: router, exportDagboard: async () => new Uint8Array(), writeData: async () => {}, code: { name: 'tool.py', data: new Uint8Array() },
      data: [], prompt: '', maxTurns: 3, onOperation: ({ agent, operation }) => operations.push(`${agent} ${operation}`), signal: new AbortController().signal,
    });
    await expect(run).rejects.toMatchObject({ code: Code.RESOURCE_EXHAUSTED, message: 'The conversion stopped after 3 steps without handing you a dagboard' });
    expect(operations).toEqual(['python list_functions', 'python list_functions']);
  });
});

describe('a chat', () => {
  it("still offers only the twelve operations, the create_widgets feature's, read_instructions and search_functions, and no import's section", async () => {
    const engine = new ScriptedEngine([says('Hello.')]);
    const { client } = monoserver(engine.factory());
    const { thread } = (await client.unary(CREATE_THREAD, { initialMessage: 'hi' })) as { thread: { id: string } };
    await client.unary(ASK, { threadId: thread.id, question: 'Hi?' }, { metadata: keyed() });
    const [request] = engine.requests;
    expect(toolNames(request!)).toEqual([...operationNames, ...createWidgetsOperationNames, 'read_instructions', 'search_functions']);
    for (const section of [...importCode.instructions, ...importCode.specialists.map((s) => s.section)]) {
      expect(request!.instructions).not.toContain(`# ${section.title}\n`);
    }
    expect(request!.instructions).not.toContain(SPECIALIST_TOOL);
  });
});
