// build_from_module, which an MCP endpoint offers with the one_file_build variant on, as the app in
// an AI client's frame runs it once the user confirmed it: the module split without running it, by
// a fake of the analyser that answers bridge-core's expected splits of its samples
// (common/workers/py/tests/analysis/onefile), then built as build_dagboard builds it, with each
// brick's, node's and failure's line in the module. A module the analyser or the vocabulary refuses
// creates nothing, and its answer names each line. get_dagboard with as_module true gives the
// dagboard back as the plan the analyser joins into a module, and without it its answer is as it was.
// Each runs only for a request that carries the variant, as the endpoint that turned it on marks its
// calls; without it, build_from_module is an operation there isn't and as_module is an argument
// get_dagboard doesn't read, as with the variant off.

import { readdirSync, readFileSync } from 'node:fs';
import { fromJson } from '@bufbuild/protobuf';
import { ONE_FILE_BUILD, RUN_OPERATION, type RunOperationResult } from '@microquant/contracts/mcp-app';
import { Code, RpcError } from '@microquant/contracts/rpc';
import type { CodeFile, ModuleSplit } from '@microquant/contracts/runtime-worker';
import { FunctionMetadataSchema, type FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import type { DataTypeJson } from '@microquant/contracts/shared/type_system';
import { ValueMapSchema, type ValueJson, type ValueMap } from '@microquant/contracts/shared/wire_types';
import { describe, expect, it } from 'vitest';
import { ScriptedEngine } from '../../src/assistant/index.ts';
import { moduleBuild, withLines } from '../../src/assistant/operations/build-from-module.ts';
import type { CodeAnalyser } from '../../src/code-import/index.ts';
import { t, v } from '../engine/builders.ts';
import { FakeHost, type FakeRun } from '../hosts/fake-host.ts';
import { SAMPLES } from '../code-import/fake-analyser.ts';
import { monoserver } from './setup.ts';

const ONEFILE = new URL('onefile/', SAMPLES);
const decoder = new TextDecoder();
const read = (name: string) => readFileSync(new URL(name, ONEFILE), 'utf8');
const MODULES = readdirSync(ONEFILE).filter((name) => name.endsWith('.py') && !name.endsWith('.joined.py'));

/** A fake of the analyser's SplitModule and JoinModule: bridge-core's expected answers for its samples. */
class ModuleAnalyser implements CodeAnalyser {
  readonly calls: string[] = [];
  /** Each plan JoinModule got, as JSON. */
  readonly plans: unknown[] = [];

  async splitModule({ data }: CodeFile): Promise<string> {
    this.calls.push('splitModule');
    const text = decoder.decode(data);
    const sample = MODULES.find((name) => read(name) === text);
    if (sample === undefined) throw new Error('the fake analyser has no sample of this module');
    const stem = sample.replace(/\.py$/, '');
    try {
      return JSON.stringify(JSON.parse(read(`${stem}.split.json`)));
    } catch {
      throw new RpcError(Code.INVALID_ARGUMENT, read(`${stem}.error.txt`).trimEnd());
    }
  }

  async joinModule({ data }: CodeFile): Promise<string> {
    this.calls.push('joinModule');
    const plan = JSON.parse(decoder.decode(data)) as unknown;
    this.plans.push(plan);
    const sample = readdirSync(ONEFILE).find((name) => name.endsWith('.join.json') && JSON.stringify(JSON.parse(read(name))) === JSON.stringify(plan));
    if (sample === undefined) throw new Error(`the fake analyser has no sample of this plan: ${JSON.stringify(plan)}`);
    return JSON.stringify({ module: read(sample.replace(/\.join\.json$/, '.joined.py')) });
  }

  analyzeCode = refused;
  readCode = refused;
  analyzeProject = refused;
  analyzeSheet = refused;
  readSheet = refused;
  sheetTables = refused;
}

async function refused(): Promise<string> {
  throw new Error('the fake analyser reads only modules to build');
}

const SALES = read('sales.py');
const SPLIT = JSON.parse(read('sales.split.json')) as ModuleSplit;
const codeOf = (brick: string) => SPLIT.bricks.find(({ name }) => name === brick)!.code;

// The sales rows the sales brick gives: four days, two regions
const ROWS = [
  { date: '2024-01-01', region: 'North', units: 3, price: 2 },
  { date: '2024-01-01', region: 'South', units: 5, price: 2 },
  { date: '2024-01-02', region: 'North', units: 4, price: 2.5 },
  { date: '2024-01-03', region: 'South', units: 6, price: 2.5 },
];
const TABLE: DataTypeJson = { dataframe: { arrays: [], colsIndex: [], rowsIndex: [] } };
const STRINGS: DataTypeJson = { series: { values: 'STRING', container: 'LIST', index: [] } };
const SALES_TABLE: ValueJson = {
  dataframe: {
    rowsIndex: { dimensions: [{ size: ROWS.length }] },
    colsIndex: { dimensions: [{ values: { strings: { items: ['date', 'region', 'units', 'price'] } } }] },
    arrays: [
      { strings: { items: ROWS.map(({ date }) => date) } },
      { strings: { items: ROWS.map(({ region }) => region) } },
      { doubles: { items: ROWS.map(({ units }) => units) } },
      { doubles: { items: ROWS.map(({ price }) => price) } },
    ],
  },
};

// Each sales brick's metadata, as bridge-core reads it from its code, and its run, which reads the region it's given
const BRICKS: Record<string, { metadata: FunctionMetadataJson; run: FakeRun }> = {
  sales: { metadata: { outputs: [{ name: '', dataType: TABLE }] }, run: () => outputs({ '': SALES_TABLE }) },
  regions: {
    metadata: { outputs: [{ name: '', dataType: STRINGS }] },
    run: () => outputs({ '': { series: { index: {}, values: { strings: { items: ['all', 'North', 'South'] } } } } }),
  },
  totals: {
    metadata: {
      inputs: [{ name: 'sales', spec: { dataType: TABLE } }, { name: 'region', spec: { dataType: t.str, fixture: v.str('all'), defaultValue: v.str('all') } }],
      outputs: [{ name: 'units', dataType: t.float }, { name: 'revenue', dataType: t.float }],
    },
    run: (inputs) => {
      const rows = inRegion(inputs);
      return outputs({ units: v.float(rows.reduce((sum, row) => sum + row.units, 0)), revenue: v.float(rows.reduce((sum, row) => sum + row.units * row.price, 0)) });
    },
  },
  daily: {
    metadata: {
      inputs: [{ name: 'sales', spec: { dataType: TABLE } }, { name: 'region', spec: { dataType: t.str, fixture: v.str('all'), defaultValue: v.str('all') } }],
      outputs: [{ name: '', dataType: t.series }],
    },
    run: (inputs) => {
      const days = [...new Set(ROWS.map(({ date }) => date))];
      const rows = inRegion(inputs);
      return outputs({ '': { series: { index: { dimensions: [{ size: days.length }] }, values: { doubles: { items: days.map((day) => rows.filter(({ date }) => date === day).reduce((sum, row) => sum + row.units, 0)) } } } } });
    },
  },
};

const outputs = (values: Record<string, ValueJson>) =>
  ({ union: { case: 'outputs' as const, value: fromJson(ValueMapSchema, { items: Object.entries(values).map(([name, value]) => ({ name, value })) }) } });

function inRegion(inputs: ValueMap | undefined) {
  const value = inputs?.items.find(({ name }) => name === 'region')?.value?.union;
  const region = value?.case === 'scalar' && value.value.union.case === 'string' ? value.value.union.value : 'all';
  return ROWS.filter((row) => region === 'all' || row.region === region);
}

const salesHost = () => new FakeHost({
  metadata: (code) => {
    const brick = SPLIT.bricks.find((each) => each.code === code);
    if (brick === undefined) throw new RpcError(Code.INTERNAL, 'SyntaxError at line 1, column 1: invalid syntax');
    return fromJson(FunctionMetadataSchema, BRICKS[brick.name]!.metadata);
  },
  code: Object.fromEntries(Object.entries(BRICKS).map(([name, { run }]) => [codeOf(name), run])),
});

function workspace() {
  const analyser = new ModuleAnalyser();
  const { client } = monoserver(new ScriptedEngine([]).factory(), { analyser, runtimeHost: salesHost() });
  // A call of an endpoint that turned the variant on, and one that carries no variant, as any other does
  const run = async (name: string, args: Record<string, unknown>) =>
    (await client.unary(RUN_OPERATION, { name, arguments: args, variants: [ONE_FILE_BUILD] })) as RunOperationResult;
  const unmarked = async (name: string, args: Record<string, unknown>) =>
    (await client.unary(RUN_OPERATION, { name, arguments: args })) as RunOperationResult;
  const dagboards = async () => (JSON.parse((await run('list_dagboards', {})).output) as { dagboards: string[] }).dagboards;
  const bricks = async () => (JSON.parse((await run('list_functions', {})).output) as { functions?: unknown[] }).functions ?? [];
  return { analyser, run, unmarked, client, dagboards, bricks };
}

type Answer = {
  failures?: Record<string, unknown>[];
  summary: string;
  bricks: Record<string, unknown>[];
  nodes?: ({ id: number; status: string; line?: number } & Record<string, unknown>)[];
  saved: boolean;
  resource_id?: string;
};

describe('build_from_module over MCP', () => {
  it("creates the module's bricks, and computes and saves its dagboard, with an input, two numbers and a line chart, answering as build_dagboard with lines", async () => {
    const { analyser, run, dagboards } = workspace();
    const result = await run('build_from_module', { resource_id: 'sales', module: SALES, runtime: null, detail: true });
    expect(result.isError, result.output).toBe(false);
    expect(analyser.calls).toEqual(['splitModule']);
    expect(result.made).toEqual({ type: 'save_dagboard', id: 'mq.dagboard.Dagboard/_root/_private/sales' });
    const answer = JSON.parse(result.output) as Answer;
    expect(answer).toMatchObject({ summary: 'Created all 4 bricks. Every node computed, and the dagboard was saved as sales.', saved: true, resource_id: 'sales' });
    expect(answer.failures).toBeUndefined();
    expect(answer.bricks).toEqual([
      { name: 'sales', status: 'created', line: 18, function_id: 'sales' },
      { name: 'regions', status: 'created', line: 24, function_id: 'regions' },
      { name: 'totals', status: 'created', line: 30, function_id: 'totals' },
      { name: 'daily', status: 'created', line: 37, function_id: 'daily' },
    ]);
    expect(Object.fromEntries(answer.nodes!.map(({ id, status, line }) => [id, [status, line]]))).toEqual({
      1: ['computed', 45], 2: ['computed', 45], 3: ['computed', 46], 4: ['computed', 46], 5: ['computed', 47], 6: ['computed', 47], 7: ['computed', 48], 8: ['computed', 48],
    });
    expect(answer.nodes!.find(({ id }) => id === 4)).toMatchObject({ results: { items: [{ name: 'units', value: v.float(18) }, { name: 'revenue', value: v.float(41) }] } });
    expect(await dagboards()).toEqual(['sales']);

    // Each brick's code is the split's, and the dagboard one input and three outputs, wired to the bricks
    for (const brick of SPLIT.bricks) {
      expect(JSON.parse((await run('get_function', { function_id: brick.name })).output)).toMatchObject({ code: brick.code });
    }
    const dagboard = JSON.parse((await run('get_dagboard', { resource_id: 'sales' })).output) as {
      dag: { nodes: Record<string, Record<string, { functionId?: string }>>; arcs: { source: { nodeId: number; slotKey?: string }; target: { nodeId: number; slotKey?: string } }[] };
      inputPanel: { inputWidgets: { widget: Record<string, unknown> }[] };
      tabs: { name: string; outputPanels: { visualizationWidgets: { widget: Record<string, unknown> }[] }[] }[];
      defaultValues: Record<string, unknown>;
    };
    expect(Object.fromEntries(Object.entries(dagboard.dag.nodes).map(([id, node]) => [id, node.function?.functionId ?? 'widget']))).toEqual({
      1: 'regions', 2: 'widget', 3: 'sales', 4: 'totals', 5: 'widget', 6: 'widget', 7: 'daily', 8: 'widget',
    });
    expect(dagboard.dag.arcs.map(({ source, target }) => `${source.nodeId}${source.slotKey ?? ''}>${target.nodeId}${target.slotKey ?? ''}`).sort()).toEqual([
      '1>2Selections', '2>4region', '2>7region', '3>4sales', '3>7sales', '4revenue>6', '4units>5', '7>8',
    ]);
    expect(dagboard.inputPanel.inputWidgets.map(({ widget }) => widget)).toEqual([
      { id: 2, widgetSubtype: 'Single Select', label: 'Region', jsonSettings: { 'Allow Creation of New Selections': false } },
    ]);
    expect(dagboard.defaultValues).toEqual({ 2: { items: [{ value: v.str('all') }] } });
    expect(dagboard.tabs.map(({ name }) => name)).toEqual(['Sales']);
    expect(dagboard.tabs[0]!.outputPanels[0]!.visualizationWidgets.map(({ widget }) => widget)).toEqual([
      { id: 5, widgetSubtype: 'Float Output', label: 'Total units', jsonSettings: {} },
      { id: 6, widgetSubtype: 'Float Output', label: 'Revenue', jsonSettings: { 'Number Format': '$0,0.00' } },
      { id: 8, widgetSubtype: 'Line Chart', label: 'Daily units', jsonSettings: {} },
    ]);
  });

  it("answers a build that computed and saved in short, as build_dagboard does, each brick's and node's line with its line in the module", async () => {
    const { run } = workspace();
    const result = await run('build_from_module', { resource_id: 'sales', module: SALES, runtime: null, detail: null });
    expect(result.isError, result.output).toBe(false);
    const answer = JSON.parse(result.output) as { bricks: string[]; nodes: string[]; saved: boolean };
    expect(answer.saved).toBe(true);
    expect(answer.bricks).toEqual(['sales (line 18): created', 'regions (line 24): created', 'totals (line 30): created', 'daily (line 37): created']);
    expect(answer.nodes.map((line) => line.replace(/: computed.*$/, ''))).toEqual([
      '1 regions (line 45)', '2 Single Select (line 45)', '3 sales (line 46)', '4 totals (line 46)', '5 Float Output (line 47)', '6 Float Output (line 47)', '7 daily (line 48)', '8 Line Chart (line 48)',
    ]);
    expect(answer.nodes[3]).toBe('4 totals (line 46): computed, units=18; revenue=41');
  });

  it('creates nothing for a module with a loop and a call of a helper, and names each line and what a module may hold', async () => {
    const { run, dagboards, bricks } = workspace();
    const result = await run('build_from_module', { resource_id: 'refused', module: read('refused.py'), runtime: null });
    expect(result.isError).toBe(true);
    expect(result.output).toBe(`build_from_module failed: ${read('refused.error.txt').trimEnd()}`);
    expect(result.output).toContain('- line 16: a for loop can\'t become a node');
    expect(result.output).toContain('- line 18: `scale(...)` is neither a @brick function nor a widget imported from dagboard');
    expect(result.output).toContain('build_from_module takes a module of imports, constants, helper functions and classes, and functions marked @brick');
    expect(await bricks()).toEqual([]);
    expect(await dagboards()).toEqual([]);
  });

  it("creates nothing for a widget call that dagboard has no widget for, naming its line and the widgets it has", async () => {
    const { run, dagboards, bricks } = workspace();
    const result = await run('build_from_module', { resource_id: 'dial', module: read('gauge.py'), runtime: null });
    expect(result.isError).toBe(true);
    expect(result.output).toMatch(/^build_from_module failed: The module can't become a dagboard:\n- line 11: dagboard has no gauge: the inputs are select, multiselect, .*, and the outputs number, integer, .*\nInputs take a label/);
    expect(await bricks()).toEqual([]);
    expect(await dagboards()).toEqual([]);
  });

  it('refuses arguments that break a rule before it splits anything', async () => {
    const { analyser, run } = workspace();
    expect((await run('build_from_module', { resource_id: ' ', module: SALES, runtime: null })).output).toBe("build_from_module failed: resource_id must be the dagboard's name, such as sales");
    expect((await run('build_from_module', { resource_id: 'sales', module: '', runtime: null })).output).toMatch(/^build_from_module failed: module must be the Python module/);
    expect(analyser.calls).toEqual([]);
  });

  it('gives the dagboard back as the module the analyser joins from its plan, and what the module leaves out', async () => {
    const { analyser, run } = workspace();
    await run('build_from_module', { resource_id: 'sales', module: SALES, runtime: null });
    const result = await run('get_dagboard', { resource_id: 'sales', with_code: null, as_module: true });
    expect(result.isError, result.output).toBe(false);
    expect(analyser.plans).toEqual([JSON.parse(read('sales.join.json'))]);
    expect(JSON.parse(result.output)).toEqual({
      resource_id: 'sales', module: read('sales.joined.py'), leftOut: ["the widgets' places and sizes, which the engine lays out again"],
    });
  });

  it("answers get_dagboard without as_module, or with it false or null, as it did, and never calls the analyser", async () => {
    const { analyser, run } = workspace();
    await run('build_from_module', { resource_id: 'sales', module: SALES, runtime: null });
    analyser.calls.length = 0;
    const plain = await run('get_dagboard', { resource_id: 'sales' });
    expect(await run('get_dagboard', { resource_id: 'sales', as_module: false })).toEqual(plain);
    expect(await run('get_dagboard', { resource_id: 'sales', as_module: null })).toEqual(plain);
    expect(await run('get_dagboard', { resource_id: 'sales', with_code: true, as_module: false })).toEqual(await run('get_dagboard', { resource_id: 'sales', with_code: true }));
    expect(analyser.calls).toEqual([]);
  });

  it('refuses build_from_module without the variant, as it refuses an operation there isn\'t, and splits and creates nothing', async () => {
    const { analyser, unmarked, client, dagboards, bricks } = workspace();
    const args = { resource_id: 'sales', module: SALES, runtime: null, detail: null };
    const refusal = (name: string, variants?: unknown) => client.unary(RUN_OPERATION, { name, arguments: args, ...(variants !== undefined && { variants }) }).then(
      () => undefined,
      (error: unknown) => (error instanceof RpcError ? { code: error.code, message: error.message.replace(name, '<name>') } : error),
    );
    const unknown = await refusal('drop_tables');
    expect(unknown).toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(unmarked('build_from_module', args)).rejects.toThrow(RpcError);
    expect(await refusal('build_from_module')).toEqual(unknown);
    expect(await refusal('build_from_module', [])).toEqual(unknown);
    expect(await refusal('build_from_module', ['compute_validates'])).toEqual(unknown);
    expect(analyser.calls).toEqual([]);
    expect(await dagboards()).toEqual([]);
    expect(await bricks()).toEqual([]);
  });

  it('answers get_dagboard with as_module true but without the variant as it answers without as_module, and never calls the analyser', async () => {
    const { analyser, run, unmarked } = workspace();
    await run('build_from_module', { resource_id: 'sales', module: SALES, runtime: null });
    analyser.calls.length = 0;
    const plain = await unmarked('get_dagboard', { resource_id: 'sales' });
    expect(plain.isError, plain.output).toBe(false);
    expect(await unmarked('get_dagboard', { resource_id: 'sales', as_module: true })).toEqual(plain);
    expect(await unmarked('get_dagboard', { resource_id: 'sales', with_code: true, as_module: true })).toEqual(await unmarked('get_dagboard', { resource_id: 'sales', with_code: true }));
    expect(analyser.calls).toEqual([]);
  });

  it("refuses to give a dagboard as a module when it runs a library's brick", async () => {
    const { run } = workspace();
    await run('save_dagboard', { resource_id: 'one', dagboard_json: JSON.stringify({ dag: { nodes: { 1: { function: { functionId: 'microquant/basics/one' } } } }, tabs: [{ name: 'Main' }] }) });
    const result = await run('get_dagboard', { resource_id: 'one', as_module: true });
    expect(result.isError).toBe(true);
    expect(result.output).toContain("node 1 runs microquant/basics/one, a library's brick, and a module holds only the user's own");
  });
});

describe('the lines of a build from a module', () => {
  it("puts a short answer's line after the brick or the node it names, and leaves a line it can't place as it is", () => {
    const output = JSON.stringify({ summary: 'x', bricks: ['totals: created', 'other: created'], nodes: ['4 totals: computed, 2', '9 widget: computed'], saved: true });
    const lines = { brickLines: new Map([['totals', 30]]), nodeLines: new Map([[4, 46]]) };
    expect(JSON.parse(withLines(output, lines))).toEqual({
      summary: 'x', bricks: ['totals (line 30): created', 'other: created'], nodes: ['4 totals (line 46): computed, 2', '9 widget: computed'], saved: true,
    });
  });

  it("puts each failure's, brick's, node's and unshown output's line after the field that names it, and leaves the rest as it is", () => {
    const output = JSON.stringify({
      failures: [{ node: 4, brick: 'totals', error: 'ValueError' }, { brick: 'daily', error: 'SyntaxError' }, { error: 'save_dagboard failed' }],
      summary: 'x',
      bricks: [{ name: 'totals', status: 'created', function_id: 'totals' }],
      nodes: [{ id: 4, status: 'failed', error: {} }, { id: 9, status: 'not_computed' }],
      unshown: [{ node: 4, brick: 'totals', output: 'revenue' }],
      saved: false,
    });
    const lines = { brickLines: new Map([['totals', 30], ['daily', 37]]), nodeLines: new Map([[4, 46]]) };
    expect(JSON.parse(withLines(output, lines))).toEqual({
      failures: [{ node: 4, brick: 'totals', line: 46, error: 'ValueError' }, { brick: 'daily', line: 37, error: 'SyntaxError' }, { error: 'save_dagboard failed' }],
      summary: 'x',
      bricks: [{ name: 'totals', status: 'created', line: 30, function_id: 'totals' }],
      nodes: [{ id: 4, status: 'failed', line: 46, error: {} }, { id: 9, status: 'not_computed' }],
      unshown: [{ node: 4, line: 46, brick: 'totals', output: 'revenue' }],
      saved: false,
    });
    expect(Object.keys(JSON.parse(withLines(output, lines)) as object)).toEqual(Object.keys(JSON.parse(output) as object));
  });
});

describe("a module's plan as build_dagboard's dagboard", () => {
  const brick = (name: string, parameters: ModuleSplit['bricks'][number]['parameters'] = []) => ({ name, line: 1, code: `def handle(): ...\n# ${name}\n`, parameters, outputs: null });
  const lit = (literal: unknown) => ({ literal });
  const ref = (node: number, output: string | null = null) => ({ node, output });
  const plan = (nodes: ModuleSplit['nodes'], tabs: ModuleSplit['tabs'] = [], bricks = [brick('scale', [{ name: 'x', annotation: 'float' }, { name: 'unit', annotation: 'str', default: 'kg' }])]): ModuleSplit =>
    ({ bricks, nodes, tabs });

  it('gives each input its default: the one given, else the first literal option, else its own', () => {
    const { dagboard } = moduleBuild(plan([
      { id: 1, line: 10, widget: 'select', args: [lit('Unit')], kwargs: { options: lit(['g', 'kg']) } },
      { id: 2, line: 11, widget: 'multiselect', args: [lit('Units')], kwargs: { options: lit(['g', 'kg']), default: lit(['kg']) } },
      { id: 3, line: 12, widget: 'number_input', args: [lit('X')], kwargs: {} },
      { id: 4, line: 13, widget: 'int_input', args: [lit('N')], kwargs: { default: lit(3) } },
      { id: 5, line: 14, widget: 'checkbox', args: [lit('On')], kwargs: {} },
      { id: 6, line: 15, widget: 'date_input', args: [lit('Day')], kwargs: { default: lit('2024-01-31') } },
      { id: 7, line: 16, widget: 'text_input', args: [lit('Note')], kwargs: {} },
    ]), 'weights', null);
    expect(dagboard.defaultValues).toEqual({
      1: { items: [{ value: v.str('g') }] },
      2: { items: [{ value: { series: { index: {}, values: { strings: { items: ['kg'] } } } } }] },
      3: { items: [{ value: v.float(0) }] },
      4: { items: [{ value: v.int(3) }] },
      5: { items: [{ value: { scalar: { bool: false } } }] },
      6: { items: [{ value: { scalar: { timestamp: '2024-01-31T12:00:00Z' } } }] },
      7: { items: [{ value: v.str('') }] },
    });
    expect((dagboard.dag as { nodes: Record<string, unknown> }).nodes[1]).toEqual({
      widget: { inputs: [{ name: 'Selections', spec: { fixture: { series: { index: {}, values: { strings: { items: ['g', 'kg'] } } } } } }] },
    });
  });

  it("gives a brick's literal argument as its node's fixture, a float where its parameter is a float, and puts the outputs no tab holds in a first tab named after the dagboard", () => {
    const { dagboard, bricks } = moduleBuild(plan(
      [
        { id: 1, line: 10, brick: 'scale', args: { x: lit(2), unit: lit('g') } },
        { id: 2, line: 11, widget: 'number', args: [lit('Loose'), ref(1)], kwargs: {} },
        { id: 3, line: 12, widget: 'text_input', args: [lit('Name')], kwargs: {} },
        { id: 4, line: 13, widget: 'table', args: [lit('Tabbed'), ref(1)], kwargs: {} },
      ],
      [{ name: 'Detail', line: 14, items: [3, 4] }],
    ), 'weights', 'microquant/pyodide');
    expect(bricks).toEqual([{ name: 'scale', code: 'def handle(): ...\n# scale\n', runtime: 'microquant/pyodide' }]);
    expect((dagboard.dag as { nodes: Record<string, unknown> }).nodes[1]).toEqual({
      function: { functionId: 'scale', inputs: [{ name: 'x', spec: { fixture: v.float(2) } }, { name: 'unit', spec: { fixture: v.str('g') } }] },
    });
    const tabs = dagboard.tabs as { name: string; inputPanel: { inputWidgets: { widget: { id: number } }[] }; outputPanels: { visualizationWidgets: { widget: { id: number } }[] }[] }[];
    expect(tabs.map(({ name, inputPanel, outputPanels }) => [name, inputPanel.inputWidgets.map(({ widget }) => widget.id), outputPanels[0]!.visualizationWidgets.map(({ widget }) => widget.id)])).toEqual([
      ['weights', [], [2]],
      ['Detail', [3], [4]],
    ]);
    expect(dagboard.inputPanel).toEqual({ inputWidgets: [] });
  });

  it('refuses each call the vocabulary refuses, naming its line, and what the calls take', () => {
    expect(() => moduleBuild(plan([
      { id: 1, line: 10, widget: 'select', args: [lit('Unit')], kwargs: { options: ref(3) } },
      { id: 2, line: 11, widget: 'table', args: [lit('T'), lit(1)], kwargs: { format: lit('0') } },
      { id: 3, line: 12, brick: 'scale', args: { x: lit({ a: 1 }) } },
      { id: 4, line: 13, widget: 'number', args: [ref(3)], kwargs: {} },
      { id: 5, line: 14, widget: 'date_input', args: [lit('Day')], kwargs: {} },
    ]), 'weights', null)).toThrow([
      "The module can't become a dagboard:",
      '- line 10: select(...) needs default=, since none can be read from the brick parameters it feeds or its options',
      '- line 11: table(...) takes no format',
      '- line 12: x of scale: {"a":1} can\'t be a brick\'s argument: pass a string, a number, a bool or a list of strings or numbers',
      '- line 13: number(...) takes its label first, as a string',
      '- line 14: date_input(...) needs default=, since none can be read from its call',
      'Inputs take a label, then options= (select and multiselect), default= and settings=; outputs take a label and a value, then format= (number and integer) and settings=.',
    ].join('\n'));
  });
});
