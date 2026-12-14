// build_dagboard, which only an MCP app offers, as the app in an AI client's frame runs it once the
// user confirmed it: the bricks created by create_function's own run, then the dagboard computed by
// compute_dag's and saved by save_dagboard's, when every node computed. Its answer opens with what
// failed, then gives each brick's result in order, each node's status with compute_dag's entry for
// it, what shows nothing, and whether it saved. In an import, whose files the app sends with the
// call, a later build replaces only the bricks the import's builds made, a dagboard goes under a
// free name, and a save hands the import to the user's review. Bad arguments create nothing. The
// chat doesn't offer it.

import { RUN_OPERATION, type ImportBuilt, type RunOperationResult } from '@microquant/contracts/mcp-app';
import { describe, expect, it } from 'vitest';
import { ScriptedEngine } from '../../src/assistant/index.ts';
import { TOOLS } from '../../src/assistant/service/chat.ts';
import { arc, v } from '../engine/builders.ts';
import { COUNT_ROWS_CODE, DOUBLE_CODE, DOUBLE_FIXTURES_CODE, LONG_SERIES_CODE, monoserver, ORDERS_TABLE_CODE, RAISED, RAISING_CODE } from './setup.ts';

type Answer = {
  failures?: { brick?: string; node?: number; error: string }[];
  summary: string;
  bricks: Record<string, unknown>[];
  nodes?: ({ id: number; status: string } & Record<string, unknown>)[];
  unshown?: Record<string, unknown>[];
  saved: boolean;
  resource_id?: string;
  draft?: string;
  review?: string;
  notes?: string[];
};

const RUNTIME = 'microquant/pyodide';
const IMPORT = [{ name: 'sales.py', data: new TextEncoder().encode('x = 21\nprint(2 * x)\n') }];

function workspace() {
  const { client } = monoserver(new ScriptedEngine([]).factory());
  const run = async (name: string, args: Record<string, unknown>, extra: { files?: typeof IMPORT; built?: ImportBuilt } = {}) =>
    (await client.unary(RUN_OPERATION, { name, arguments: args, ...extra })) as RunOperationResult;
  const answer = (result: RunOperationResult) => JSON.parse(result.output) as Answer;
  // A brick's code and runtime, as get_function gives them, or undefined where there's no such brick
  const brick = async (name: string) => {
    const { output, isError } = await run('get_function', { function_id: name });
    if (isError) return undefined;
    const { code, metadata } = JSON.parse(output) as { code: string; metadata: { runtime: string } };
    return { code, runtime: metadata.runtime };
  };
  const dagboards = async () => (JSON.parse((await run('list_dagboards', {})).output) as { dagboards: string[] }).dagboards;
  const dagboard = async (name: string) => {
    const { output, isError } = await run('get_dagboard', { resource_id: name });
    return isError ? undefined : (JSON.parse(output) as Record<string, unknown>);
  };
  return { run, answer, brick, dagboards, dagboard };
}

const brick = (name: string, code = DOUBLE_CODE, runtime: string | null = RUNTIME) => ({ name, code, runtime });

// A Float Input of 21 that feeds `first`, whose double feeds `second`, which a Float Output shows,
// and `series`, a brick of 1,000 values, which a Line Chart shows, written without what the engine fills
const dagboardOf = (first = 'double', second = 'redouble', series = 'series') => ({
  dag: {
    nodes: {
      1: { widget: {} }, 2: { function: { functionId: first } }, 3: { function: { functionId: second } }, 4: { widget: {} },
      5: { function: { functionId: series } }, 6: { widget: {} },
    },
    arcs: [arc(1, '', 2, 'x'), arc(2, '', 3, 'x'), arc(3, '', 4, ''), arc(5, '', 6, '')],
  },
  inputPanel: { inputWidgets: [{ widget: { id: 1, widgetSubtype: 'Float Input', label: 'X' } }] },
  tabs: [{ name: 'Main', outputPanels: [{ visualizationWidgets: [{ widget: { id: 4, widgetSubtype: 'Float Output' } }, { widget: { id: 6, widgetSubtype: 'Line Chart' } }] }] }],
  defaultValues: { 1: { items: [{ value: v.float(21) }] } },
});

const THREE = [brick('double'), brick('redouble', DOUBLE_FIXTURES_CODE), brick('series', LONG_SERIES_CODE)];

describe('build_dagboard over MCP', () => {
  it("creates the bricks as the user's own, computes the dagboard and saves it, and gives each brick's and each node's result", async () => {
    const { run, answer, brick: stored, dagboards, dagboard } = workspace();
    const result = await run('build_dagboard', { resource_id: 'sales', bricks: THREE, dagboard: dagboardOf(), detail: true });
    expect(result.isError, result.output).toBe(false);
    // The app opens the dagboard it saved
    expect(result.made).toEqual({ type: 'save_dagboard', id: 'mq.dagboard.Dagboard/_root/_private/sales' });
    const built = answer(result);
    expect(built).toMatchObject({ summary: 'Created all 3 bricks. Every node computed, and the dagboard was saved as sales.', saved: true, resource_id: 'sales' });
    expect(built.failures).toBeUndefined();
    expect(built.bricks).toEqual([
      { name: 'double', status: 'created', function_id: 'double' },
      { name: 'redouble', status: 'created', function_id: 'redouble' },
      { name: 'series', status: 'created', function_id: 'series' },
    ]);
    expect(await stored('double')).toMatchObject({ code: DOUBLE_CODE, runtime: RUNTIME });
    expect(await stored('redouble')).toMatchObject({ code: DOUBLE_FIXTURES_CODE });
    expect(await stored('series')).toMatchObject({ code: LONG_SERIES_CODE });
    expect(await dagboards()).toEqual(['sales']);

    // Each node's entry is compute_dag's, summarised as it gives it, with its status, in its order
    const computed = JSON.parse((await run('compute_dag', { dagboard_json: JSON.stringify(dagboardOf()) })).output) as { draft: string; results: { id: number }[]; withheld: { at: string }[] };
    expect(built.nodes).toEqual(computed.results.map(({ id, ...entry }) => ({ id, status: 'computed', ...entry })));
    expect(built.nodes!.map(({ id }) => id).sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(built.nodes!.find(({ id }) => id === 3)).toMatchObject({ results: { items: [{ value: v.float(84) }] } });
    expect((built as Record<string, unknown>).withheld).toEqual(computed.withheld.map(({ at, ...cut }) => ({ at: at.replace(/^results\[/, 'nodes['), ...cut })));
    expect(built.draft).toBe(computed.draft);
    // It saved the dagboard compute_dag computed, as save_dagboard saves it by its draft
    const alone = workspace();
    for (const each of THREE) await alone.run('create_function', each);
    await alone.run('save_dagboard', { resource_id: 'sales', draft: computed.draft });
    expect(await dagboard('sales')).toEqual(await alone.dagboard('sales'));
  });

  it("goes on past a brick that raises, saves nothing, and opens with the failing brick and node and their error, with every node's status", async () => {
    const { run, answer, brick: stored, dagboards } = workspace();
    const result = await run('build_dagboard', { resource_id: 'sales', bricks: [brick('double'), brick('raiser', RAISING_CODE), brick('series', LONG_SERIES_CODE)], dagboard: dagboardOf('double', 'raiser') });
    expect(result.isError).toBe(true);
    expect(result.output).toMatch(/^\{"failures":\[\{"node":3,"brick":"raiser","error":"ValueError: x must be positive"\}\],"summary":"Created all 3 bricks\. 2 of 6 nodes failed, so the dagboard was not saved\."/);
    const built = answer(result);
    expect(built.failures).toEqual([{ node: 3, brick: 'raiser', error: RAISED }]);
    expect(built.saved).toBe(false);
    expect(Object.fromEntries(built.nodes!.map(({ id, status }) => [id, status]))).toEqual({
      1: 'computed', 2: 'computed', 3: 'failed', 4: 'parent_failed', 5: 'computed', 6: 'computed',
    });
    for (const name of ['double', 'raiser', 'series']) expect(await stored(name), name).toBeDefined();
    expect(await dagboards()).toEqual([]);
    // No made dagboard, so the app opens the first brick
    expect(result.made).toEqual({ type: 'create_function', id: '_private/double' });
  });

  it('in an import, replaces only the brick a fix sends, keeps the others as created, and computes and saves the dagboard', async () => {
    const { run, answer, brick: stored, dagboards } = workspace();
    const first = await run('build_dagboard', { resource_id: 'sales', bricks: [brick('double'), brick('raiser', RAISING_CODE), brick('series', LONG_SERIES_CODE)], dagboard: dagboardOf('double', 'raiser') }, { files: IMPORT });
    expect(first.isError).toBe(true);
    expect(first.built).toEqual({ bricks: ['_private/double', '_private/raiser', '_private/series'], dagboards: {} });

    const fixed = await run('build_dagboard', { resource_id: 'sales', bricks: [brick('raiser', DOUBLE_FIXTURES_CODE)], dagboard: dagboardOf('double', 'raiser'), detail: true }, { files: IMPORT, built: first.built! });
    expect(fixed.isError, fixed.output).toBe(false);
    const built = answer(fixed);
    expect(built.summary).toMatch(/^Replaced 1 brick\. Every node computed, and the dagboard was saved as sales\./);
    expect(built.bricks).toEqual([{ name: 'raiser', status: 'replaced', function_id: 'raiser' }]);
    expect(await stored('raiser')).toMatchObject({ code: DOUBLE_FIXTURES_CODE });
    expect(await stored('double')).toMatchObject({ code: DOUBLE_CODE });
    expect(await stored('series')).toMatchObject({ code: LONG_SERIES_CODE });
    expect(await dagboards()).toEqual(['sales']);
    expect(fixed.built).toEqual({ bricks: ['_private/double', '_private/raiser', '_private/series'], dagboards: { sales: 'sales' } });
  });

  it("refuses a brick the user had before the import as create_function does, changes nothing of the user's, and computes nothing", async () => {
    const { run, answer, brick: stored, dagboards } = workspace();
    await run('create_function', brick('double'));
    const refused = await run('create_function', brick('double', DOUBLE_FIXTURES_CODE));
    expect(refused.isError).toBe(true);
    for (const extra of [{ files: IMPORT }, { files: IMPORT, built: { bricks: ['_private/redouble'], dagboards: {} } }, {}]) {
      const result = await run('build_dagboard', { resource_id: 'sales', bricks: [brick('double', DOUBLE_FIXTURES_CODE), brick(`redouble${Object.keys(extra).length}`, DOUBLE_FIXTURES_CODE)], dagboard: dagboardOf() }, extra);
      expect(result.isError).toBe(true);
      const built = answer(result);
      expect(built.failures).toEqual([{ brick: 'double', error: refused.output.replace(/^create_function failed: /, '') }]);
      expect(built.bricks[0]).toEqual({ name: 'double', status: 'failed', error: refused.output.replace(/^create_function failed: /, '') });
      expect(built.summary).toMatch(/^Created 1 brick: double failed, as failures says\. The dagboard was not computed, since a brick wasn't created/);
      expect(built.nodes).toBeUndefined();
    }
    expect(await stored('double')).toMatchObject({ code: DOUBLE_CODE });
    expect(await dagboards()).toEqual([]);
  });

  it('creates the bricks alone when the dagboard is null, each run on its fixtures, and says the dagboard was not computed', async () => {
    const { run, answer, brick: stored, dagboards } = workspace();
    const result = await run('build_dagboard', { resource_id: 'sales', bricks: [brick('redouble', DOUBLE_FIXTURES_CODE), brick('raiser', RAISING_CODE)], dagboard: null });
    expect(result.isError).toBe(false);
    const built = answer(result);
    expect(built.summary).toBe('Created all 2 bricks. The dagboard was not computed, since none was sent: send it, with bricks null, to compute and save it.');
    expect(built.saved).toBe(false);
    expect(built.nodes).toBeUndefined();
    // As create_function's answer over MCP gives each, with its run on its fixtures
    const alone = workspace();
    for (const [i, each] of [brick('redouble', DOUBLE_FIXTURES_CODE), brick('raiser', RAISING_CODE)].entries()) {
      expect(built.bricks[i]).toEqual({ name: each.name, ...(JSON.parse((await alone.run('create_function', each)).output) as object) });
    }
    expect(built.bricks[0]).toMatchObject({ fixtures_run: { outputs: { items: [{ value: v.float(42) }] } } });
    expect(built.bricks[1]).toMatchObject({ fixtures_run: { error: { message: RAISED } } });
    expect(await stored('redouble')).toBeDefined();
    expect(await dagboards()).toEqual([]);
  });

  it('computes and saves the dagboard alone when bricks is null, as compute_dag and save_dagboard would', async () => {
    const { run, answer, dagboard } = workspace();
    for (const each of THREE) await run('create_function', each);
    const result = await run('build_dagboard', { resource_id: 'sales', bricks: null, dagboard: dagboardOf() });
    expect(result.isError, result.output).toBe(false);
    const built = answer(result);
    expect(built).toMatchObject({ summary: 'Every node computed, and the dagboard was saved as sales.', bricks: [], saved: true, resource_id: 'sales' });
    const alone = workspace();
    for (const each of THREE) await alone.run('create_function', each);
    const { draft } = JSON.parse((await alone.run('compute_dag', { dagboard_json: JSON.stringify(dagboardOf()) })).output) as { draft: string };
    expect(JSON.parse((await alone.run('save_dagboard', { resource_id: 'sales', draft })).output)).toMatchObject({ status: 'saved', resource_id: 'sales' });
    expect(await dagboard('sales')).toEqual(await alone.dagboard('sales'));
  });

  it("refuses a dagboard compute_dag refuses, with compute_dag's refusal, and saves nothing", async () => {
    const { run, answer, dagboards } = workspace();
    const bad = { ...dagboardOf(), dag: { ...dagboardOf().dag, arcs: [...dagboardOf().dag.arcs, arc(1, '', 3, 'y')] } };
    const result = await run('build_dagboard', { resource_id: 'sales', bricks: THREE, dagboard: bad });
    expect(result.isError).toBe(true);
    const built = answer(result);
    const refusal = (await run('compute_dag', { dagboard_json: JSON.stringify(bad) })).output;
    expect(built.failures).toEqual([{ error: refusal }]);
    expect(built.summary).toBe('Created all 3 bricks. The dagboard was not computed: its error is in failures.');
    expect(await dagboards()).toEqual([]);
  });

  it("in an import, saves under the first free name a dagboard the user has, says which, and saves there again on a fix", async () => {
    const { run, answer, dagboards, dagboard } = workspace();
    for (const each of THREE) await run('create_function', each);
    const { draft } = JSON.parse((await run('compute_dag', { dagboard_json: JSON.stringify(dagboardOf()) })).output) as { draft: string };
    await run('save_dagboard', { resource_id: 'sales', draft });
    await run('save_dagboard', { resource_id: 'sales 2', draft });
    const theirs = await dagboard('sales');

    const result = await run('build_dagboard', { resource_id: 'sales', bricks: null, dagboard: dagboardOf() }, { files: IMPORT });
    expect(result.isError, result.output).toBe(false);
    const built = answer(result);
    expect(built).toMatchObject({ saved: true, resource_id: 'sales 3' });
    expect(built.summary).toBe('Every node computed, and the dagboard was saved as sales 3, since the user has a dagboard sales.');
    expect(result.built).toEqual({ bricks: [], dagboards: { sales: 'sales 3' } });
    expect(result.made).toEqual({ type: 'save_dagboard', id: 'mq.dagboard.Dagboard/_root/_private/sales 3' });

    const again = await run('build_dagboard', { resource_id: 'sales', bricks: null, dagboard: dagboardOf() }, { files: IMPORT, built: result.built! });
    expect(answer(again)).toMatchObject({ saved: true, resource_id: 'sales 3' });
    expect(answer(again).summary).toBe('Every node computed, and the dagboard was saved as sales 3, as this import saved it before, since the user has a dagboard sales.');
    // Under the name it gave, it's the import's own
    expect(answer(await run('build_dagboard', { resource_id: 'sales 3', bricks: null, dagboard: dagboardOf() }, { files: IMPORT, built: result.built! }))).toMatchObject({ resource_id: 'sales 3' });
    expect((await dagboards()).sort()).toEqual(['sales', 'sales 2', 'sales 3']);
    expect(await dagboard('sales')).toEqual(theirs);

    // Outside an import, it saves as save_dagboard does, in place of the dagboard of its name
    expect(answer(await run('build_dagboard', { resource_id: 'sales', bricks: null, dagboard: dagboardOf() }))).toMatchObject({ saved: true, resource_id: 'sales' });
  });

  it('gives a brick of null runtime the Python runtime with pandas, as the import picks its loaders\'', async () => {
    const { run, brick: stored } = workspace();
    const runtimes = JSON.parse((await run('list_runtime_environments', {})).output) as { items: { runtime: string; dependencies: { name: string }[] }[] };
    const pandas = runtimes.items.find(({ dependencies }) => dependencies.some(({ name }) => name === 'pandas'))!.runtime;
    await run('build_dagboard', { resource_id: 'sales', bricks: [brick('double', DOUBLE_CODE, null)], dagboard: null });
    expect(await stored('double')).toMatchObject({ runtime: pandas });
  });

  it('lists each brick output wired to nothing and each visualization whose inputs hold no data, and saves the dagboard anyway', async () => {
    const { run, answer } = workspace();
    const shown = dagboardOf();
    // series feeds nothing, and a Table is wired to nothing
    const unshown = {
      ...shown,
      dag: { nodes: { ...shown.dag.nodes, 7: { widget: {} } }, arcs: shown.dag.arcs.filter(({ source }) => source?.nodeId !== 5) },
      tabs: [{ name: 'Main', outputPanels: [{ visualizationWidgets: [{ widget: { id: 4, widgetSubtype: 'Float Output' } }, { widget: { id: 6, widgetSubtype: 'Line Chart' } }, { widget: { id: 7, widgetSubtype: 'Table' } }] }] }],
    };
    const result = await run('build_dagboard', { resource_id: 'sales', bricks: THREE, dagboard: unshown });
    expect(result.isError, result.output).toBe(false);
    const built = answer(result);
    expect(built.unshown).toEqual([{ node: 5, brick: 'series', output: '' }, { node: 6, widget: 'Line Chart' }, { node: 7, widget: 'Table' }]);
    expect(built.saved).toBe(true);
    // A dagboard that shows all it computes lists none
    expect(answer(await run('build_dagboard', { resource_id: 'sales', bricks: null, dagboard: shown })).unshown).toBeUndefined();
  });

  it("in an import, hands the saved dagboard to the user's review, as import_bundle does, with a summary of the build", async () => {
    const { run, answer } = workspace();
    const result = await run('build_dagboard', { resource_id: 'sales', bricks: THREE, dagboard: dagboardOf() }, { files: IMPORT });
    expect(result.isError, result.output).toBe(false);
    expect(answer(result)).toMatchObject({ saved: true, resource_id: 'sales', review: 'in_review' });
    expect(result.report).toEqual({
      dagboard: 'sales', summary: 'The dagboard sales was built from the bricks double, redouble and series, and all 6 of its nodes computed.', map: [], checks: [], missingPackages: [],
    });
    // import_bundle is still there for the fuller report
    const bundled = await run('import_bundle', { resource_id: 'sales', summary: 'Doubles x twice.', map: [], checks: [], missing_packages: [] }, { files: IMPORT });
    expect(bundled).toMatchObject({ isError: false, report: { dagboard: 'sales', summary: 'Doubles x twice.' } });
    // Outside an import, and with nothing saved, there's no review
    const outside = await run('build_dagboard', { resource_id: 'sales', bricks: null, dagboard: dagboardOf() });
    expect(outside.report).toBeUndefined();
    expect(answer(outside).review).toBeUndefined();
    const failed = await run('build_dagboard', { resource_id: 'sales', bricks: [brick('raiser', RAISING_CODE)], dagboard: dagboardOf('double', 'raiser') }, { files: IMPORT });
    expect(failed.report).toBeUndefined();
  });

  it('creates nothing for bad arguments, and says which rule they break', async () => {
    const { run, brick: stored } = workspace();
    const thirteen = Array.from({ length: 13 }, (_, i) => brick(`b${i}`));
    for (const [args, rule] of [
      [{ resource_id: 'sales', bricks: null, dagboard: null }, 'bricks and dagboard are both null: give the bricks to create, the dagboard to compute and save, or both'],
      [{ resource_id: 'sales' }, 'bricks and dagboard are both null: give the bricks to create, the dagboard to compute and save, or both'],
      [{ resource_id: 'sales', bricks: thirteen, dagboard: null }, 'bricks holds 13 bricks, more than the 12 one call creates: send the others in another call, with dagboard null in the first'],
      [{ resource_id: 'sales', bricks: [brick('b0'), brick('b1'), brick('b0', DOUBLE_FIXTURES_CODE)], dagboard: dagboardOf() }, 'two bricks are named b0: give each brick a name of its own'],
      [{ resource_id: 'sales', bricks: [brick('b0')], dagboard: JSON.stringify(dagboardOf()) }, 'dagboard must be the mq.dagboard.Dagboard as a JSON object, not text or a list, or null'],
      [{ resource_id: 'sales', bricks: [brick('b0')], dagboard: [dagboardOf()] }, 'dagboard must be the mq.dagboard.Dagboard as a JSON object, not text or a list, or null'],
      [{ resource_id: 'sales', bricks: [], dagboard: null }, 'bricks holds no brick: give 1 to 12, or null for none'],
      [{ resource_id: 'sales', bricks: 'b0', dagboard: null }, 'bricks must be a list of bricks, each {name, code, runtime}, or null'],
      [{ resource_id: 'sales', bricks: [brick('b0'), 'b1'], dagboard: null }, 'bricks[1] must be a brick, {name, code, runtime}'],
      [{ resource_id: 'sales', bricks: [brick('b0'), { code: DOUBLE_CODE, runtime: null }], dagboard: null }, 'bricks[1] has no name: each brick needs a name and code, each a string'],
      [{ resource_id: 'sales', bricks: [brick('b0'), { name: 'b1', runtime: null }], dagboard: null }, 'bricks[1] (b1) has no code: each brick needs a name and code, each a string'],
      [{ resource_id: 'sales', bricks: [brick('b0'), { name: 'b1', code: DOUBLE_CODE, runtime: 3 }], dagboard: null }, "bricks[1] (b1)'s runtime must be a runtime, such as microquant/pyodide, or null for the Python runtime with pandas"],
      [{ resource_id: '', bricks: [brick('b0')], dagboard: dagboardOf() }, "resource_id must be the dagboard's name, such as sales"],
    ] as const) {
      await expect(run('build_dagboard', args), rule).resolves.toEqual({ output: `build_dagboard failed: ${rule}`, isError: true });
    }
    for (const { name } of thirteen) expect(await stored(name), name).toBeUndefined();
  });

  it('answers a build that computed and saved in short: a line a brick and a node, with its status and the start of its values, what shows nothing, and where it saved', async () => {
    const { run, answer } = workspace();
    // dagboardOf's 6 nodes, and `orders`, a table of 1,000 rows, whose rows `count_rows` counts and nothing shows
    const eight = {
      ...dagboardOf(),
      dag: { nodes: { ...dagboardOf().dag.nodes, 7: { function: { functionId: 'orders' } }, 8: { function: { functionId: 'count_rows' } } }, arcs: [...dagboardOf().dag.arcs, arc(7, '', 8, 'table')] },
    };
    const bricks = [...THREE, brick('orders', ORDERS_TABLE_CODE), brick('count_rows', COUNT_ROWS_CODE)];
    const result = await run('build_dagboard', { resource_id: 'sales', bricks, dagboard: eight, detail: false });
    expect(result.isError, result.output).toBe(false);
    expect(result.output.length).toBeLessThanOrEqual(1_200);
    expect(result.made).toEqual({ type: 'save_dagboard', id: 'mq.dagboard.Dagboard/_root/_private/sales' });
    const { draft } = JSON.parse((await run('compute_dag', { dagboard_json: JSON.stringify(eight) })).output) as { draft: string };
    expect(answer(result)).toEqual({
      summary: 'Created all 5 bricks. Every node computed, and the dagboard was saved as sales.',
      bricks: ['double: created', 'redouble: created', 'series: created', 'orders: created', 'count_rows: created'],
      nodes: [
        '1 Float Input: computed, 21',
        '2 double: computed, 42',
        '3 redouble: computed, 84',
        '4 Float Output: computed',
        '5 series: computed, series of 1000: 0, 1, …',
        '6 Line Chart: computed',
        '7 orders: computed, table 1000×2, Units: 1, 2, …',
        '8 count_rows: computed, 1000',
      ],
      unshown: [{ node: 8, brick: 'count_rows', output: '' }],
      saved: true,
      resource_id: 'sales',
      draft,
    });
    // Without detail, or with it null, the same
    for (const detail of [null, undefined]) {
      const again = await workspace().run('build_dagboard', { resource_id: 'sales', bricks, dagboard: eight, ...(detail === null && { detail }) });
      expect(again.output).toBe(result.output);
    }
  });

  it("answers a brick that no node runs with its run on its fixtures, in short, and in full when that run raises", async () => {
    const { run, answer } = workspace();
    const result = await run('build_dagboard', { resource_id: 'sales', bricks: [...THREE, brick('spare', DOUBLE_FIXTURES_CODE)], dagboard: dagboardOf(), detail: null });
    expect(result.isError, result.output).toBe(false);
    expect(answer(result).bricks).toEqual(['double: created', 'redouble: created', 'series: created', 'spare: created, on its fixtures 42']);

    const raising = { resource_id: 'sales', bricks: [...THREE, brick('raiser', RAISING_CODE)], dagboard: dagboardOf() };
    const short = await workspace().run('build_dagboard', { ...raising, detail: false });
    const full = await workspace().run('build_dagboard', { ...raising, detail: true });
    expect(short).toEqual(full);
    expect(answer(short)).toMatchObject({ saved: true, resource_id: 'sales' });
    expect(answer(short).bricks[3]).toMatchObject({ name: 'raiser', status: 'created', fixtures_run: { error: { message: RAISED } } });
  });

  it('answers a build that failed in full, as with detail, whatever detail is', async () => {
    const builds = [
      // A node that fails
      { resource_id: 'sales', bricks: [brick('double'), brick('raiser', RAISING_CODE), brick('series', LONG_SERIES_CODE)], dagboard: dagboardOf('double', 'raiser') },
      // A brick that isn't created
      { resource_id: 'sales', bricks: [brick('double'), brick('broken', 'x = 1\n')], dagboard: dagboardOf() },
      // A dagboard compute_dag refuses
      { resource_id: 'sales', bricks: THREE, dagboard: { ...dagboardOf(), dag: { ...dagboardOf().dag, arcs: [...dagboardOf().dag.arcs, arc(1, '', 3, 'y')] } } },
    ];
    for (const [i, build] of builds.entries()) {
      const full = await workspace().run('build_dagboard', { ...build, detail: true });
      expect(full.isError, `${i}: ${full.output}`).toBe(true);
      expect(JSON.parse(full.output), String(i)).toHaveProperty('failures');
      for (const detail of [false, null, undefined]) {
        const result = await workspace().run('build_dagboard', { ...build, ...(detail !== undefined && { detail }) });
        expect(JSON.parse(result.output), `${i}, detail ${detail}`).toEqual(JSON.parse(full.output));
        expect(result, `${i}, detail ${detail}`).toEqual(full);
      }
    }
  });

  it('refuses a detail that is neither true, false nor null, and creates nothing', async () => {
    const { run, brick: stored } = workspace();
    await expect(run('build_dagboard', { resource_id: 'sales', bricks: [brick('b0')], dagboard: null, detail: 'yes' })).resolves.toEqual({
      output: 'build_dagboard failed: detail must be true for the full answer, or false or null for the short one on a build that computes and saves', isError: true,
    });
    expect(await stored('b0')).toBeUndefined();
  });

  it("stays out of the chat's tools", () => {
    expect(TOOLS.map(({ name }) => name)).not.toContain('build_dagboard');
  });
});
