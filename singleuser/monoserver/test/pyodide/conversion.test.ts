// The conversion of code to import on Pyodide, with the scripted engine: the
// sales_report notebook, analysed and read by the real analyser in the Pyodide host, turned into
// two bricks that run there, and a dagboard whose bundle imports into the workspace and computes
// the notebook's saved totals. Then bridge-core's sample project, as a zip, whose
// overview and files the analyser reads from the zip for the project and notebook specialists, and
// bridge-core's sales workbook, whose table its bricks read from the draft, and whose
// bundle carries it and computes the workbook's total revenue, alone and in bridge-core's sample of
// workbooks, a project's zip whose specialist hands it on. Last, bridge-core's sample of two
// years of orders, over 16 KB, which the conversion puts in the draft where its brick reads them,
// and whose bundle carries them and computes their revenue.

import { readFileSync } from 'node:fs';
import { IDBFactory } from 'fake-indexeddb';
import { SPECIALIST_TOOL } from '@microquant/contracts/ai';
import { IMPORT_BUNDLE } from '@microquant/contracts/bundles';
import { CONVERT_CODE, type ConvertCodeEvent, type ConvertCodeResult } from '@microquant/contracts/code-import';
import type { DagResultsJson } from '@microquant/contracts/shared/dag';
import type { DataTypeJson } from '@microquant/contracts/shared/type_system';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { calls, says, ScriptedEngine, type EnginePart, type EngineRequest } from '../../src/assistant/index.ts';
import { unzip } from '../../src/bundles/files.ts';
import { readRepo } from '../../src/bundles/repo.ts';
import { pyodideMonoserver, type PyodideMonoserver } from '../../src/node/pyodide-monoserver.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { keyed } from '../assistant/setup.ts';
import { arc, fn, t, v, widget } from '../engine/builders.ts';

const SAMPLES = new URL('../../../../common/workers/py/tests/analysis/notebooks/', import.meta.url);
const WORKBOOKS = new URL('../../../../common/workers/py/tests/analysis/workbooks/', import.meta.url);
const NOTEBOOK = { name: 'sales_report.ipynb', data: new Uint8Array(readFileSync(new URL('sales_report.ipynb', SAMPLES))) };
const SALES = { name: 'sales.csv', data: new Uint8Array(readFileSync(new URL('sales.csv', SAMPLES))) };
const PROJECTS = new URL('../../../../common/workers/py/tests/analysis/projects/', import.meta.url);
const PROJECT = { name: 'sales_project.zip', data: new Uint8Array(readFileSync(new URL('sales_project.zip', PROJECTS))) };
const RUNTIME = '_root.lib/pyodide';
const DAGBOARD = 'mq.dagboard.Dagboard/_root/_private/Weekly sales report';

// The notebook's load and summary cells, as one brick with the data copied in, and its print's total
const WEEKLY = `"""The weekly units and revenue of one region's sales between two dates."""
import io

import pandas as pd

SALES = """${new TextDecoder().decode(SALES.data).trimEnd()}
"""


def handle(region: str, start: str, end: str) -> pd.DataFrame:
    """Sums the units sold and their revenue by ISO week.

    Args:
        region: The region, such as north.
        start: The first day, as YYYY-MM-DD.
        end: The last day, as YYYY-MM-DD.

    Returns:
        One row per week, with its week number, units and revenue.
    """
    sales = pd.read_csv(io.StringIO(SALES), parse_dates=["date"])
    sales = sales[(sales["region"] == region) & sales["date"].between(start, end)]
    sales["revenue"] = sales["units"] * sales["price"]
    weekly = sales.groupby(sales["date"].dt.isocalendar().week)[["units", "revenue"]].sum()
    weekly.index = weekly.index.astype(int)
    return weekly.reset_index()


input_fixtures = {"region": "north", "start": "2024-03-01", "end": "2024-03-24"}
`;
const TOTAL = `"""The units of a weekly report, in total."""
import pandas as pd


def handle(weekly: pd.DataFrame) -> int:
    """Adds up the units.

    Args:
        weekly: The weekly report, with a units column.

    Returns:
        The units sold.
    """
    return int(weekly["units"].sum())


input_fixtures = {"weekly": pd.DataFrame({"units": [1, 2]})}
`;

// The project's notebook's totals cell, with the module functions it calls and the orders it reads copied in
const WEEKLY_REVENUE = `"""Each week's revenue from the orders, for one region."""
import io

import pandas as pd

ORDERS = """${new TextDecoder().decode(readFileSync(new URL('sales_project/data/orders.csv', PROJECTS))).trimEnd()}
"""


def handle(region: str) -> pd.DataFrame:
    """Sums the revenue of one region's orders by week, leaving out orders without units.

    Args:
        region: The region, such as North.

    Returns:
        One row per week, with the week's last day and its revenue.
    """
    orders = pd.read_csv(io.StringIO(ORDERS)).dropna(subset=["units"])
    orders["date"] = pd.to_datetime(orders["date"])
    orders["revenue"] = orders["units"] * orders["price"]
    orders = orders[orders["region"] == region]
    weekly = orders.resample("W", on="date")["revenue"].sum()
    weekly.index = weekly.index.strftime("%Y-%m-%d")
    return weekly.reset_index()


input_fixtures = {"region": "North"}
`;

const DATAFRAME = { dataframe: { arrays: [], colsIndex: [], rowsIndex: [] } };
const DAG = {
  nodes: {
    1: fn('_private/weekly_sales', { region: { type: t.str, fixture: v.str('north') }, start: { type: t.str, fixture: v.str('2024-03-01') }, end: { type: t.str, fixture: v.str('2024-03-24') } }, { '': DATAFRAME }),
    2: fn('_private/total_units', { weekly: DATAFRAME }, { '': t.int }),
  },
  arcs: [arc(1, '', 2, 'weekly')],
};
const DAGBOARD_JSON = JSON.stringify({ dag: DAG, tabs: [{ name: 'Weekly sales report' }] });
const REPORT = {
  resource_id: DAGBOARD, summary: 'The weekly totals of one region.',
  map: [{ file: NOTEBOOK.name, step: 'summary', bricks: ['_private/weekly_sales'], widgets: [], note: null }],
  checks: [{ step: 'rolling', output: 0, node: '2', status: 'matched', expected: null, actual: null, note: null }],
  missing_packages: [],
};

// The sales workbook's Orders!E2:E21, the revenue of each order, and Summary!B1, its total
const WORKBOOK = { name: 'sales.xlsx', data: new Uint8Array(readFileSync(new URL('sales.xlsx', WORKBOOKS))) };
const SALES_DAGBOARD = 'mq.dagboard.Dagboard/_root/_private/Sales';
const REVENUE = `"""The revenue of each order of the sales workbook."""
import pandas as pd


def handle() -> pd.Series:
    """Multiplies each order's units by its price, as Orders!E2:E21 does.

    Returns:
        Each order's revenue.
    """
    orders = pd.read_csv("data/sales/Orders.csv", parse_dates=["Date"])
    return orders["Units"] * orders["Price"]
`;
const TOTAL_REVENUE = `"""The total revenue, as Summary!B1 sums it."""
import pandas as pd


def handle(revenue: pd.Series) -> float:
    """Adds up the revenue.

    Args:
        revenue: Each order's revenue.

    Returns:
        The total revenue.
    """
    return float(revenue.sum())


input_fixtures = {"revenue": pd.Series([1.0, 2.0])}
`;
// A pd.Series without type arguments, as bridge-core describes the bricks' revenue: a series whose
// values' type isn't given. The nodes' slots give the bricks' types, or the assistant refuses the
// dagboard as out of sync with its bricks
const SERIES = { series: { index: [], container: 'SERIES' } } satisfies DataTypeJson;
const SALES_DAG = {
  nodes: { 1: fn('_private/revenue', {}, { '': SERIES }), 2: fn('_private/total_revenue', { revenue: SERIES }, { '': t.float }) },
  arcs: [arc(1, '', 2, 'revenue')],
};
const SALES_JSON = JSON.stringify({ dag: SALES_DAG, tabs: [{ name: 'Sales' }] });
// What the model gets of the revenue past its first ten values
const REVENUE_WITHHELD = { at: expect.stringMatching(/\.values\.floats$/), rows: 20, sum: 575, min: 5, max: 52.5 };
// bridge-core's sample of workbooks: the sales workbook, and the regions' targets, which have no formulas
const BOOK = { name: 'sales_book.zip', data: new Uint8Array(readFileSync(new URL('sales_book.zip', PROJECTS))) };
// bridge-core's sample of two years of orders, and a brick that reads them where the conversion puts them
const HISTORY = { name: 'sales_history.zip', data: new Uint8Array(readFileSync(new URL('sales_history.zip', PROJECTS))) };
const HISTORY_REVENUE = `"""The revenue of two years of orders."""
import pandas as pd


def handle() -> float:
    """Adds up each order's units times its price.

    Returns:
        The total revenue.
    """
    orders = pd.read_csv("data/sales_history/data/orders.csv", parse_dates=["Date"])
    return float((orders["Units"] * orders["Price"]).sum())
`;

const engine = new ScriptedEngine();
let monoserver: PyodideMonoserver;
let store: ObjectStore;

beforeAll(async () => {
  store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
  monoserver = await pyodideMonoserver({ store, engines: engine.factory() });
});

afterAll(() => {
  monoserver?.close();
  store?.close();
});

// The results the model got back for its tool calls in a request, by tool
const results = (request: EngineRequest): string[] =>
  (request.messages.at(-1)?.parts ?? []).flatMap((part: EnginePart) => (part.type === 'tool_result' ? [part.isError ? `error: ${part.output}` : part.output] : []));

describe('a conversion on Pyodide', () => {
  it('converts the sales report into bricks and a dagboard whose bundle imports and computes its totals', async () => {
    engine.add(
      calls([SPECIALIST_TOOL, { specialist: 'notebook', file: NOTEBOOK.name, brief: 'Data: sales.csv' }]),
      calls(['analyze_code', { file: NOTEBOOK.name }]),
      calls(['read_code', { file: NOTEBOOK.name, steps: ['parameters', 'summary'] }], ['read_code', { file: SALES.name, steps: null }]),
      calls(
        ['create_function', { name: 'weekly_sales', code: WEEKLY, runtime: RUNTIME }],
        ['create_function', { name: 'total_units', code: TOTAL, runtime: RUNTIME }],
      ),
      calls(['call_function', {
        function_id: '_private/weekly_sales',
        inputs_json: JSON.stringify({ items: [['region', 'north'], ['start', '2024-03-01'], ['end', '2024-03-24']].map(([name, s]) => ({ name, value: v.str(s!) })) }),
      }]),
      says('## Bricks\n- _private/weekly_sales, and _private/total_units, which gives 545.'),
      calls(['save_dagboard', { resource_id: DAGBOARD, dagboard_json: DAGBOARD_JSON }], ['compute_dag', { dagboard_json: DAGBOARD_JSON }]),
      calls(['import_bundle', REPORT]),
    );
    const events: ConvertCodeEvent[] = [];
    for await (const event of monoserver.client.stream(CONVERT_CODE, { code: NOTEBOOK, data: [SALES] }, { metadata: keyed() })) {
      events.push(event as ConvertCodeEvent);
    }
    const result = events.pop() as ConvertCodeResult;
    expect(events.map((e) => (e.type === 'operation' ? `${e.agent} ${e.operation}${e.error === undefined ? '' : `: ${e.error}`}` : e.type))).toEqual([
      'notebook analyze_code', 'notebook read_code', 'notebook read_code', 'notebook create_function', 'notebook create_function',
      'notebook call_function', `coordinator ${SPECIALIST_TOOL}`, 'coordinator save_dagboard', 'coordinator compute_dag', 'coordinator import_bundle',
    ]);

    // The analyser's analysis, the cells and the data it read, and the brick's run
    // The coordinator's first request, then the specialist's
    const [, , analysed, read, , ran] = engine.requests;
    expect(JSON.parse(results(analysed!)[0]!)).toMatchObject({
      language: 'python', steps: expect.arrayContaining([expect.objectContaining({ id: 'parameters' }), expect.objectContaining({ id: 'summary' })]),
    });
    const [cells, data] = results(read!).map((output) => JSON.parse(output));
    expect(cells.steps.map(({ id }: { id: string }) => id)).toEqual(['parameters', 'summary']);
    expect(cells.steps[0].source).toContain('REGION = "north"');
    expect(data).toMatchObject({ file: 'sales.csv', steps: [{ id: 'file', kind: 'raw', truncated: false }], omitted: [] });
    expect(results(ran!)[0]).toContain('1791.5');

    // The bundle holds the dagboard and its two bricks, and the workspace has nothing until it imports it
    expect(await readRepo(unzip(result.bundle!), [])).toMatchObject({
      dagboards: [{ id: 'Weekly sales report' }], bricks: [{ id: '_private/total_units' }, { id: '_private/weekly_sales' }],
    });
    expect(result.report).toMatchObject({ dagboard: 'Weekly sales report', checks: [{ status: 'matched' }] });
    expect(await store.list('mq.dagboard.Dagboard')).toEqual([]);
    await expect(monoserver.client.unary(IMPORT_BUNDLE, { bundle: result.bundle, conflicts: 'skip' }))
      .resolves.toMatchObject({ imported: { dagboards: ['Weekly sales report'], functions: ['_private/total_units', '_private/weekly_sales'] } });
    const { results: computed } = (await monoserver.client.unary('mq.dag.DagService/Compute', { dag: DAG })) as DagResultsJson;
    expect(computed?.find(({ id }) => id === 2)).toMatchObject({ results: { items: [{ value: { scalar: { int: '545' } } }] } });
  });

  it("converts a project's zip, whose overview and files the analyser reads from the zip", async () => {
    const inZip = (path: string): string => `${PROJECT.name}/sales_project/${path}`;
    const dag = { nodes: { 1: fn('_private/weekly_revenue', { region: { type: t.str, fixture: v.str('North') } }, { '': DATAFRAME }) }, arcs: [] };
    const dagboard = 'mq.dagboard.Dagboard/_root/_private/Weekly revenue';
    const dagboardJson = JSON.stringify({ dag, tabs: [{ name: 'Weekly revenue' }] });
    engine.add(
      calls([SPECIALIST_TOOL, { specialist: 'project', file: PROJECT.name, brief: '' }]),
      calls(['analyze_project', { file: PROJECT.name }], ['read_code', { file: inZip('README.md'), steps: null }]),
      calls([SPECIALIST_TOOL, { specialist: 'notebook', file: inZip('report.ipynb'), brief: 'It imports sales/metrics.py, and reads data/orders.csv.' }]),
      calls(['analyze_code', { file: inZip('report.ipynb') }], ['read_code', { file: inZip('report.ipynb'), steps: ['setup', 'totals'] }]),
      calls(
        ['read_code', { file: inZip('sales/metrics.py'), steps: ['function-weekly_totals'] }],
        ['read_code', { file: inZip('sales/clean.py'), steps: ['function-tidy'] }],
        ['read_code', { file: inZip('data/orders.csv'), steps: null }],
      ),
      calls(['create_function', { name: 'weekly_revenue', code: WEEKLY_REVENUE, runtime: RUNTIME }]),
      calls(['call_function', { function_id: '_private/weekly_revenue', inputs_json: JSON.stringify({ items: [{ name: 'region', value: v.str('North') }] }) }]),
      says('## Bricks\n- _private/weekly_revenue, for report.ipynb `totals`.'),
      says('## Bricks\n- _private/weekly_revenue, for sales_project.zip/sales_project/report.ipynb `totals`.'),
      calls(['save_dagboard', { resource_id: dagboard, dagboard_json: dagboardJson }], ['compute_dag', { dagboard_json: dagboardJson }]),
      calls(['import_bundle', {
        resource_id: dagboard, summary: "A region's weekly revenue.",
        map: [{ file: inZip('report.ipynb'), step: 'totals', bricks: ['_private/weekly_revenue'], widgets: [], note: null }],
        checks: [], missing_packages: [],
      }]),
    );
    const before = engine.requests.length;
    const events: ConvertCodeEvent[] = [];
    for await (const event of monoserver.client.stream(CONVERT_CODE, { code: PROJECT, data: [] }, { metadata: keyed() })) {
      events.push(event as ConvertCodeEvent);
    }
    const result = events.pop() as ConvertCodeResult;
    expect(events.map((e) => (e.type === 'operation' ? `${e.agent} ${e.operation}${e.error === undefined ? '' : `: ${e.error}`}` : e.type))).toEqual([
      'project analyze_project', 'project read_code', 'notebook analyze_code', 'notebook read_code', 'notebook read_code', 'notebook read_code',
      'notebook read_code', 'notebook create_function', 'notebook call_function', `project ${SPECIALIST_TOOL}`, `coordinator ${SPECIALIST_TOOL}`,
      'coordinator save_dagboard', 'coordinator compute_dag', 'coordinator import_bundle',
    ]);

    // The project's overview, as bridge-core's tests expect it, the notebook's analysis and the files it read, each from the zip
    // The project specialist's requests, then the notebook specialist's, after the coordinator's first
    const [, overview, , analysed, read, , ran] = engine.requests.slice(before + 1);
    const [project, readme] = results(overview!).map((output) => JSON.parse(output));
    expect(project).toEqual(JSON.parse(readFileSync(new URL('sales_project.analysis.json', PROJECTS), 'utf8')));
    expect(readme.steps[0].source).toContain('# Weekly sales');
    const [analysis, cells] = results(analysed!).map((output) => JSON.parse(output));
    expect(analysis).toMatchObject({ source: { name: inZip('report.ipynb') }, steps: expect.arrayContaining([expect.objectContaining({ id: 'totals' })]) });
    expect(cells.steps.map(({ id }: { id: string }) => id)).toEqual(['setup', 'totals']);
    const [metrics, clean, orders] = results(read!).map((output) => JSON.parse(output));
    expect(metrics.steps[0].source).toContain('def weekly_totals(');
    expect(clean.steps[0].source).toContain('def tidy(');
    expect(orders).toMatchObject({ file: inZip('data/orders.csv'), steps: [{ id: 'file', kind: 'raw', truncated: false }] });
    expect(results(ran!)[0]).toContain('92.5');

    expect(await readRepo(unzip(result.bundle!), [])).toMatchObject({ dagboards: [{ id: 'Weekly revenue' }], bricks: [{ id: '_private/weekly_revenue' }] });
    expect(result.report).toMatchObject({ dagboard: 'Weekly revenue', map: [{ file: inZip('report.ipynb'), step: 'totals' }] });
  });

  it("converts the sales workbook into bricks that read its table, and a dagboard whose bundle carries it and computes its total", async () => {
    const before = engine.requests.length;
    engine.add(
      calls([SPECIALIST_TOOL, { specialist: 'spreadsheet', file: WORKBOOK.name, brief: '' }]),
      calls(['analyze_sheet', { file: WORKBOOK.name }]),
      calls(['read_sheet', { file: WORKBOOK.name, ranges: ['Inputs!B3'] }]),
      calls(
        ['create_function', { name: 'revenue', code: REVENUE, runtime: RUNTIME }],
        ['create_function', { name: 'total_revenue', code: TOTAL_REVENUE, runtime: RUNTIME }],
      ),
      calls(['call_function', { function_id: '_private/revenue', inputs_json: '{}' }]),
      says('## Bricks\n- _private/revenue, Orders!E2:E21, and _private/total_revenue, Summary!B1, which gives 575.'),
      calls(['save_dagboard', { resource_id: SALES_DAGBOARD, dagboard_json: SALES_JSON }], ['compute_dag', { dagboard_json: SALES_JSON }]),
      calls(['import_bundle', {
        resource_id: SALES_DAGBOARD, summary: "The workbook's revenue.",
        map: [{ file: WORKBOOK.name, step: 'Orders!E2:E21', bricks: ['_private/revenue'], widgets: [], note: null }],
        checks: [{ step: 'Summary!B1', output: 0, node: '2', status: 'matched', expected: '575', actual: '575', note: null }],
        missing_packages: [],
      }]),
    );
    const events: ConvertCodeEvent[] = [];
    for await (const event of monoserver.client.stream(CONVERT_CODE, { code: WORKBOOK }, { metadata: keyed() })) {
      events.push(event as ConvertCodeEvent);
    }
    const result = events.pop() as ConvertCodeResult;
    expect(events.map((e) => (e.type === 'operation' ? `${e.agent} ${e.operation}${e.error === undefined ? '' : `: ${e.error}`}` : e.type))).toEqual([
      'spreadsheet analyze_sheet', 'spreadsheet read_sheet', 'spreadsheet create_function', 'spreadsheet create_function',
      'spreadsheet call_function', `coordinator ${SPECIALIST_TOOL}`, 'coordinator save_dagboard', 'coordinator compute_dag', 'coordinator import_bundle',
    ]);

    // The analysis names the table's data file, and the brick read it from the draft: the model got its first ten values, and the rest summed up
    const [, , analysed, read, , ran, , computed] = engine.requests.slice(before);
    expect(JSON.parse(results(analysed!)[0]!)).toMatchObject({ tables: [{ id: 'Orders!A1:F21', dataFile: 'sales/Orders.csv', rows: 20 }] });
    expect(JSON.parse(results(read!)[0]!)).toMatchObject({ cells: [{ cell: 'Inputs!B3', value: 0.25 }] });
    const revenue = JSON.parse(results(ran!)[0]!);
    expect(revenue.outputs.items[0].value.series.values.floats.items).toEqual([5, 7.5, 10, 12.5, 15, 17.5, 20, 22.5, 25, 27.5]);
    expect(revenue.withheld).toEqual(expect.arrayContaining([REVENUE_WITHHELD]));
    const dag = JSON.parse(results(computed!)[1]!);
    expect(dag.results.find(({ id }: { id: number }) => id === 2).results).toEqual({ items: [{ value: { scalar: { float: 575 } } }] });
    expect(dag.withheld).toEqual(expect.arrayContaining([REVENUE_WITHHELD]));

    // The bundle carries the table, and the workspace has none of it until it imports the bundle, whose dagboard then computes the total
    expect(await readRepo(unzip(result.bundle!), [])).toMatchObject({
      dagboards: [{ id: 'Sales' }], bricks: [{ id: '_private/revenue' }, { id: '_private/total_revenue' }], data: [{ path: 'sales/Orders.csv' }],
    });
    expect(await store.dataPaths()).toEqual([]);
    await expect(monoserver.client.unary(IMPORT_BUNDLE, { bundle: result.bundle, conflicts: 'skip' }))
      .resolves.toMatchObject({ imported: { dagboards: ['Sales'], functions: ['_private/revenue', '_private/total_revenue'], data: ['sales/Orders.csv'] } });
    expect(await store.dataPaths()).toEqual(['sales/Orders.csv']);
    const { results: totals } = (await monoserver.client.unary('mq.dag.DagService/Compute', { dag: SALES_DAG })) as DagResultsJson;
    expect(totals?.find(({ id }) => id === 2)).toMatchObject({ results: { items: [{ value: { scalar: { float: 575 } } }] } });
  });

  it("converts the sample of workbooks' sales workbook, read from the zip, into bricks that read its table, and a dagboard whose bundle computes its total", async () => {
    const inZip = (path: string): string => `${BOOK.name}/sales_book/${path}`;
    const dagboard = 'mq.dagboard.Dagboard/_root/_private/Sales book';
    const dag = {
      nodes: { 1: fn('_private/book_revenue', {}, { '': SERIES }), 2: fn('_private/book_total', { revenue: SERIES }, { '': t.float }) },
      arcs: [arc(1, '', 2, 'revenue')],
    };
    const dagboardJson = JSON.stringify({ dag, tabs: [{ name: 'Sales book' }] });
    const before = engine.requests.length;
    engine.add(
      calls([SPECIALIST_TOOL, { specialist: 'project', file: BOOK.name, brief: '' }]),
      calls(['analyze_project', { file: BOOK.name }]),
      calls([SPECIALIST_TOOL, { specialist: 'spreadsheet', file: inZip('sales.xlsx'), brief: 'Part of the project sales_book.zip.' }]),
      calls(['analyze_sheet', { file: inZip('sales.xlsx') }]),
      calls(['read_sheet', { file: inZip('sales.xlsx'), ranges: ['Rate'] }]),
      calls(
        ['create_function', { name: 'book_revenue', code: REVENUE, runtime: RUNTIME }],
        ['create_function', { name: 'book_total', code: TOTAL_REVENUE, runtime: RUNTIME }],
      ),
      calls(['call_function', { function_id: '_private/book_revenue', inputs_json: '{}' }]),
      says('## Bricks\n- _private/book_revenue, Orders!E2:E21, and _private/book_total, Summary!B1, which gives 575.'),
      says('## Bricks\n- _private/book_revenue and _private/book_total, for sales_book.zip/sales_book/sales.xlsx.\n\n## Data files\n- sales/Orders.csv.'),
      calls(['save_dagboard', { resource_id: dagboard, dagboard_json: dagboardJson }], ['compute_dag', { dagboard_json: dagboardJson }]),
      calls(['import_bundle', {
        resource_id: dagboard, summary: "The workbook's revenue.",
        map: [{ file: inZip('sales.xlsx'), step: 'Orders!E2:E21', bricks: ['_private/book_revenue'], widgets: [], note: null }],
        checks: [{ step: 'Summary!B1', output: 0, node: '2', status: 'matched', expected: '575', actual: '575', note: null }],
        missing_packages: [],
      }]),
    );
    const events: ConvertCodeEvent[] = [];
    for await (const event of monoserver.client.stream(CONVERT_CODE, { code: BOOK }, { metadata: keyed() })) {
      events.push(event as ConvertCodeEvent);
    }
    const result = events.pop() as ConvertCodeResult;
    expect(events.map((e) => (e.type === 'operation' ? `${e.agent} ${e.operation}${e.error === undefined ? '' : `: ${e.error}`}` : e.type))).toEqual([
      'project analyze_project', 'spreadsheet analyze_sheet', 'spreadsheet read_sheet', 'spreadsheet create_function', 'spreadsheet create_function',
      'spreadsheet call_function', `project ${SPECIALIST_TOOL}`, `coordinator ${SPECIALIST_TOOL}`, 'coordinator save_dagboard', 'coordinator compute_dag',
      'coordinator import_bundle',
    ]);

    // The overview, as bridge-core's tests expect it, makes the sales workbook one to convert and the regions' targets data;
    // the workbook's analysis names its table's data file after the workbook, and the brick read it from the draft
    const [, , overview, , analysed, read, , ran, , , computed] = engine.requests.slice(before);
    const project = JSON.parse(results(overview!)[0]!);
    expect(project).toEqual(JSON.parse(readFileSync(new URL('sales_book.analysis.json', PROJECTS), 'utf8')));
    expect(project.files.map(({ path, kind }: { path: string; kind: string }) => [path, kind])).toEqual([
      ['sales_book/README.md', 'text'], ['sales_book/data/regions.xlsx', 'data'], ['sales_book/sales.xlsx', 'workbook'],
    ]);
    expect(JSON.parse(results(analysed!)[0]!)).toMatchObject({ source: { name: inZip('sales.xlsx') }, tables: [{ dataFile: 'sales/Orders.csv', rows: 20 }] });
    expect(JSON.parse(results(read!)[0]!)).toMatchObject({ file: inZip('sales.xlsx'), cells: [{ cell: 'Inputs!B3', value: 0.25 }] });
    const revenue = JSON.parse(results(ran!)[0]!);
    expect(revenue.outputs.items[0].value.series.values.floats.items).toEqual([5, 7.5, 10, 12.5, 15, 17.5, 20, 22.5, 25, 27.5]);
    expect(revenue.withheld).toEqual(expect.arrayContaining([REVENUE_WITHHELD]));
    const computedDag = JSON.parse(results(computed!)[1]!);
    expect(computedDag.results.find(({ id }: { id: number }) => id === 2).results).toEqual({ items: [{ value: { scalar: { float: 575 } } }] });

    // The bundle carries the table, and its dagboard computes the total once imported
    expect(await readRepo(unzip(result.bundle!), [])).toMatchObject({
      dagboards: [{ id: 'Sales book' }], bricks: [{ id: '_private/book_revenue' }, { id: '_private/book_total' }], data: [{ path: 'sales/Orders.csv' }],
    });
    expect(result.report).toMatchObject({ dagboard: 'Sales book', map: [{ file: inZip('sales.xlsx'), step: 'Orders!E2:E21' }] });
    await expect(monoserver.client.unary(IMPORT_BUNDLE, { bundle: result.bundle, conflicts: 'skip' }))
      .resolves.toMatchObject({ imported: { dagboards: ['Sales book'], functions: ['_private/book_revenue', '_private/book_total'] } });
    const { results: totals } = (await monoserver.client.unary('mq.dag.DagService/Compute', { dag })) as DagResultsJson;
    expect(totals?.find(({ id }) => id === 2)).toMatchObject({ results: { items: [{ value: { scalar: { float: 575 } } }] } });
  });

  it("converts a project whose code reads a data file over 16 KB, which its brick reads from the draft, and whose bundle carries it and computes", async () => {
    const inZip = (path: string): string => `${HISTORY.name}/sales_history/${path}`;
    const dagboard = 'mq.dagboard.Dagboard/_root/_private/Sales history';
    // The revenue shown in a widget, without which its node, an island, wouldn't run
    const dag = { nodes: { 1: fn('_private/history_revenue', {}, { '': t.float }), 2: widget({ data: t.float }, {}) }, arcs: [arc(1, '', 2, 'data')] };
    const dagboardJson = JSON.stringify({ dag, tabs: [{ name: 'Sales history' }] });
    const before = engine.requests.length;
    engine.add(
      calls([SPECIALIST_TOOL, { specialist: 'project', file: HISTORY.name, brief: '' }]),
      calls(['analyze_project', { file: HISTORY.name }]),
      calls([SPECIALIST_TOOL, {
        specialist: 'python', file: inZip('history.py'),
        brief: 'Part of the project sales_history.zip. It reads data/sales_history/data/orders.csv, and names data/eur_rates.csv, which it doesn\'t hold.',
      }]),
      calls(['analyze_code', { file: inZip('history.py') }]),
      calls(['create_function', { name: 'history_revenue', code: HISTORY_REVENUE, runtime: RUNTIME }]),
      calls(['call_function', { function_id: '_private/history_revenue', inputs_json: '{}' }]),
      says('## Bricks\n- _private/history_revenue: the total revenue, 32895.'),
      says('## Bricks\n- _private/history_revenue, for sales_history.zip/sales_history/history.py.'),
      calls(['save_dagboard', { resource_id: dagboard, dagboard_json: dagboardJson }], ['compute_dag', { dagboard_json: dagboardJson }]),
      calls(['import_bundle', {
        resource_id: dagboard, summary: 'The revenue of two years of orders.',
        map: [{ file: inZip('history.py'), step: 'file', bricks: ['_private/history_revenue'], widgets: [], note: null }], checks: [], missing_packages: [],
      }]),
    );
    const events: ConvertCodeEvent[] = [];
    for await (const event of monoserver.client.stream(CONVERT_CODE, { code: HISTORY }, { metadata: keyed() })) {
      events.push(event as ConvertCodeEvent);
    }
    const result = events.pop() as ConvertCodeResult;
    expect(events.map((e) => (e.type === 'operation' ? `${e.agent} ${e.operation}${e.error === undefined ? '' : `: ${e.error}`}` : e.type))).toEqual([
      'project analyze_project', 'python analyze_code', 'python create_function', 'python call_function', `project ${SPECIALIST_TOOL}`,
      `coordinator ${SPECIALIST_TOOL}`, 'coordinator save_dagboard', 'coordinator compute_dag', 'coordinator import_bundle',
    ]);

    // The overview, as bridge-core's tests expect it, names where the orders go, and the brick read all of them from the draft
    const [, , overview, , analysed, , ran, , , computed] = engine.requests.slice(before);
    const project = JSON.parse(results(overview!)[0]!);
    expect(project).toEqual(JSON.parse(readFileSync(new URL('sales_history.analysis.json', PROJECTS), 'utf8')));
    expect(project.files.find(({ dataFile }: { dataFile: string | null }) => dataFile !== null)).toMatchObject({
      path: 'sales_history/data/orders.csv', dataFile: 'sales_history/data/orders.csv', size: expect.any(Number),
    });
    expect(JSON.parse(results(analysed!)[0]!)).toMatchObject({ source: { name: inZip('history.py') } });
    expect(JSON.parse(results(ran!)[0]!)).toMatchObject({ outputs: { items: [{ value: { scalar: { float: 32895 } } }] } });
    expect(JSON.parse(results(computed!)[1]!).results.find(({ id }: { id: number }) => id === 1).results).toEqual({ items: [{ value: { scalar: { float: 32895 } } }] });

    // The bundle carries the orders, and its dagboard computes their revenue once imported
    expect(await readRepo(unzip(result.bundle!), [])).toMatchObject({
      dagboards: [{ id: 'Sales history' }], bricks: [{ id: '_private/history_revenue' }], data: [{ path: 'sales_history/data/orders.csv' }],
    });
    await expect(monoserver.client.unary(IMPORT_BUNDLE, { bundle: result.bundle, conflicts: 'skip' }))
      .resolves.toMatchObject({ imported: { dagboards: ['Sales history'], functions: ['_private/history_revenue'], data: ['sales_history/data/orders.csv'] } });
    const { results: revenue } = (await monoserver.client.unary('mq.dag.DagService/Compute', { dag })) as DagResultsJson;
    expect(revenue?.find(({ id }) => id === 1)).toMatchObject({ results: { items: [{ value: { scalar: { float: 32895 } } }] } });
  });
});
