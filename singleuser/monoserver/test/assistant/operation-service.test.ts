// The Operations method on the port router: one AI operation at a time, with no key,
// as the app in an AI client's frame runs the tool calls that reach it, create_widgets' among them.
// Then the import's
// operations there, on the files the app sends, read by a fake analyser: start_import,
// analyze_sheet and analyze_project keep the data files, a workbook's tables and a project's data
// files in the workspace. Bricks' results reach the model summarised, import or none, whatever the
// request's withhold says.

import { unzipSync } from 'fflate';
import { importCode, probeUrlCode, sectionIn, sectionMarkdown } from '@microquant/contracts/ai';
import type { ImportFile } from '@microquant/contracts/code-import';
import { APP_VARIANTS, importInstructions, importSpecialist, MAX_ANALYSIS_CHARS, MAX_GUIDE_CHARS, ranInTabAnswer, RUN_OPERATION } from '@microquant/contracts/mcp-app';
import { Code, type CallContext } from '@microquant/contracts/rpc';
import { LIST_WIDGETS } from '@microquant/contracts/widget-packages';
import { describe, expect, it } from 'vitest';
import { ScriptedEngine } from '../../src/assistant/index.ts';
import { FakeAnalyser, ORDERS, sample } from '../code-import/fake-analyser.ts';
import { arc, fn, t, widget } from '../engine/builders.ts';
import { DOUBLE_CODE, DOUBLING, DOUBLING_ID, failure, monoserver, ORDERS_TABLE, ORDERS_TABLE_CODE, ORDERS_TABLE_WITHHELD, REVENUE_CODE, SHOWN_DOUBLING } from './setup.ts';

// The widgets whose catalogue entries start_import gives, which an import uses most
const COMMON_WIDGETS = ['Table', 'Float Output', 'Bar Chart', 'Line Chart', 'Markdown', 'Text Output', 'Single Select', 'Multi Select', 'Int Input'];

// Keeps `count` of the user's dagboards in the workspace, each with a long name
const saveDagboards = (store: ReturnType<typeof monoserver>['store'], count: number) =>
  store.write({
    save: Array.from({ length: count }, (_, i) => ({
      type: 'mq.dagboard.Dagboard', id: `Quarterly sales by region ${i + 1}`, object: { '@type': 'type.googleapis.com/mq.dagboard.Dagboard', ...DOUBLING },
    })),
  });

const run = (client: ReturnType<typeof monoserver>['client'], name: string, args: Record<string, unknown>, files?: ImportFile[], withhold?: boolean) =>
  client.unary(RUN_OPERATION, { name, arguments: args, ...(files !== undefined && { files }), ...(withhold !== undefined && { withhold }) });

const NOTEBOOK = { name: 'sales_report.ipynb', data: sample('notebooks/sales_report.ipynb') };
const PROJECT = { name: 'sales_project.zip', data: sample('projects/sales_project.zip') };
const SALES = { name: 'sales.csv', data: sample('notebooks/sales.csv') };
const WORKBOOK = { name: 'sales.xlsx', data: sample('workbooks/sales.xlsx') };
const HISTORY = { name: 'sales_history.zip', data: sample('projects/sales_history.zip') };
const BOOK = { name: 'sales_book.zip', data: sample('projects/sales_book.zip') };
const MODULE = { name: 'portfolio_report.py', data: sample('modules/portfolio_report.py') };
const REGIONAL = { name: 'regional_sales.csv', data: sample('workbooks/regional_sales.csv') };
// The model names the dagboard and the bricks as people see them
const REPORT = {
  resource_id: 'Doubling',
  summary: 'Doubles one.',
  map: [{ file: 'sales_report.ipynb', step: 'load', bricks: ['double'], widgets: ['2'], note: null }],
  checks: [{ step: 'rolling', output: 0, node: '2', status: 'differed', expected: '545', actual: '2', note: 'A test brick.' }],
  missing_packages: [],
};

describe('singleuser.Operations/Run', () => {
  it('runs operations with no key, and says what create_function and save_dagboard made', async () => {
    const engine = new ScriptedEngine([]);
    const { client, store } = monoserver(engine.factory());
    const dagboard = JSON.stringify(SHOWN_DOUBLING);

    // The client's model writes and reads the refs people see, and the app gets the stored ids.
    // create_function's answer goes on with the brick's run on its fixtures (create-function-fixtures.test.ts)
    await expect(run(client, 'create_function', { name: 'double', code: DOUBLE_CODE, runtime: 'microquant/pyodide' })).resolves.toEqual({
      output: expect.stringMatching(/^\{"status":"created","function_id":"double",/), isError: false, made: { type: 'create_function', id: '_private/double' },
    });
    await expect(run(client, 'save_dagboard', { resource_id: 'Doubling', dagboard_json: dagboard })).resolves.toEqual({
      output: JSON.stringify({ status: 'saved', resource_id: 'Doubling' }), isError: false, made: { type: 'save_dagboard', id: DOUBLING_ID },
    });
    const computed = (await run(client, 'compute_dag', { dagboard_json: dagboard })) as { output: string; isError: boolean };
    expect(computed.isError).toBe(false);
    expect(JSON.parse(computed.output)).toMatchObject({
      results: expect.arrayContaining([expect.objectContaining({ id: 2, results: { items: [{ value: { scalar: { float: 2 } } }] } })]),
    });
    await expect(run(client, 'list_dagboards', {})).resolves.toEqual({ output: JSON.stringify({ dagboards: ['Doubling'] }), isError: false });
    // An older client's stored ids still work
    await expect(run(client, 'save_dagboard', { resource_id: DOUBLING_ID, dagboard_json: JSON.stringify(DOUBLING) })).resolves.toEqual({
      output: JSON.stringify({ status: 'saved', resource_id: 'Doubling' }), isError: false, made: { type: 'save_dagboard', id: DOUBLING_ID },
    });

    // Nothing asked a vendor, and the workspace has what the operations saved
    expect(engine.requests).toEqual([]);
    expect((await store.list('mq.dagboard.Dagboard')).map(({ id }) => id)).toEqual(['Doubling']);
  });

  it("refuses to save a dagboard under a name the app's Save dialog refuses, and saves one it takes", async () => {
    const { client, store } = monoserver(new ScriptedEngine([]).factory());
    await run(client, 'create_function', { name: 'double', code: DOUBLE_CODE, runtime: 'microquant/pyodide' });
    const dagboard = JSON.stringify(SHOWN_DOUBLING);
    for (const [name, rule] of [
      ['_new', "names don't start with an underscore"],
      ['x', 'names have at least 2 letters'],
      ['a:b', 'names can\'t contain any of / \\ : * ? " < > | or control characters'],
      ['.hidden', "names don't start or end with a period"],
      ['Анализ продаж по регионам за третий квартал года', 'the name is too long'],
    ]) {
      await expect(run(client, 'save_dagboard', { resource_id: `mq.dagboard.Dagboard/_root/_private/${name}`, dagboard_json: dagboard }), name).resolves.toMatchObject({
        output: expect.stringContaining(`${JSON.stringify(name)} can't name a dagboard: ${rule}`), isError: true,
      });
    }
    for (const name of ["Regression with R's glm", 'Café']) {
      await expect(run(client, 'save_dagboard', { resource_id: name, dagboard_json: dagboard }), name).resolves.toMatchObject({ isError: false });
    }
    expect((await store.list('mq.dagboard.Dagboard')).map(({ id }) => id).sort()).toEqual(['Café', "Regression with R's glm"]);
  });

  it("keeps a dagboard's description, icon and tags when save_dagboard saves it again", async () => {
    const { client, store } = monoserver(new ScriptedEngine([]).factory());
    const dagboard = JSON.stringify(SHOWN_DOUBLING);
    await run(client, 'create_function', { name: 'double', code: DOUBLE_CODE, runtime: 'microquant/pyodide' });

    // A new dagboard gets the defaults
    await run(client, 'save_dagboard', { resource_id: 'Doubling', dagboard_json: dagboard });
    const DAGBOARD = 'mq.dagboard.Dagboard';
    expect((await store.metadata(DAGBOARD, 'Doubling')).searchMetadata).toEqual({
      singleValue: { description: '', icon: 'tabler:layout-dashboard' }, multiValue: {},
    });

    // The user describes it, and the assistant saves it again
    const mine = { singleValue: { description: 'My notes', icon: 'tabler:chart-line' }, multiValue: { tags: { items: ['finance'] } } };
    const { object } = await store.get(DAGBOARD, 'Doubling');
    await store.save({ type: DAGBOARD, id: 'Doubling', object, searchMetadata: mine });
    await expect(run(client, 'save_dagboard', { resource_id: 'Doubling', dagboard_json: dagboard })).resolves.toMatchObject({ isError: false });
    expect((await store.metadata(DAGBOARD, 'Doubling')).searchMetadata).toEqual(mine);
  });

  it('runs probe_url as the contracts\' probe, with the URL as its input, in the runtime named', async () => {
    const { client, hostCalls } = monoserver(new ScriptedEngine([]).factory());
    const url = 'https://rates.example.com/v1/latest?base=EUR';
    await expect(run(client, 'probe_url', { url, runtime: 'microquant/pyodide' })).resolves.toEqual({
      output: JSON.stringify({ url, reached: true }), isError: false,
    });
    const [, request] = hostCalls.find(([method]) => method === 'computeTmpFn') as [string, { code: string; inputs: unknown }];
    expect(request.code).toBe(probeUrlCode);
    expect(request.code).not.toContain('rates.example.com');

    await expect(run(client, 'probe_url', { url: 'https://api.example.com/v1?apikey=abc', runtime: 'microquant/pyodide' })).resolves.toEqual({
      output: 'probe_url failed: ValueError: probe_url sends no secrets: give the URL without its apikey parameter', isError: true,
    });
    await expect(run(client, 'probe_url', { url, runtime: 'microquant//pyodide' })).resolves.toEqual({
      output: 'probe_url failed: runtime: "microquant//pyodide" doesn\'t name a brick or a runtime', isError: true,
    });
    await expect(run(client, 'probe_url', { url, runtime: 'microquant/brickutils/txt.uppercase' })).resolves.toEqual({
      output: 'probe_url failed: runtime: "microquant/brickutils/txt.uppercase" names a brick, not a runtime environment', isError: true,
    });
  });

  it("runs create_widgets' operations, whose Input or Viz Brick has no page for the app to open", async () => {
    const { client } = monoserver(new ScriptedEngine([]).factory());
    const viz = {
      kind: 'visualization', type: 'Sales Bars', description: 'Bars.', inputs: [{ name: '', label: null, type: 'float', container: 'series', default_json: null }],
      outputs: [], settings: [], layout: { w: 8, h: 5 }, script: 'connect(({ inputs }) => { document.body.textContent = String(inputs[""]); });\n', stylesheet: null,
    };
    await expect(run(client, 'validate_widget', viz)).resolves.toEqual({
      output: JSON.stringify({ status: 'valid', type: 'Sales Bars', kind: 'visualization' }), isError: false,
    });
    await expect(run(client, 'create_widget', viz)).resolves.toEqual({
      output: JSON.stringify({ status: 'created', type: 'Sales Bars', kind: 'visualization', package: { name: '@workspace/sales-bars', version: '1.0.0' } }),
      isError: false,
    });
    await expect(run(client, 'get_widget', { type: 'Sales Bars' })).resolves.toEqual({
      output: JSON.stringify({ ...viz, package: { name: '@workspace/sales-bars', version: '1.0.0', own: true } }), isError: false,
    });
    await expect(run(client, 'create_widget', { ...viz, type: 'Text Input' })).resolves.toMatchObject({
      output: expect.stringContaining('"Text Input" is a built-in widget\'s type'), isError: true,
    });
  });

  it('gives every widget for widget_catalog with subtypes null or left out, and only those asked for otherwise', async () => {
    const { client } = monoserver(new ScriptedEngine([]).factory());
    const every = (await run(client, 'widget_catalog', { subtypes: null })) as { output: string; isError: boolean };
    expect(every.isError).toBe(false);
    expect(JSON.parse(every.output).widgets.length).toBeGreaterThan(1);
    await expect(run(client, 'widget_catalog', {})).resolves.toEqual(every);
    const line = (await run(client, 'widget_catalog', { subtypes: ['Line Chart'] })) as { output: string };
    expect((JSON.parse(line.output) as { widgets: { subType: string }[] }).widgets.map(({ subType }) => subType)).toEqual(['Line Chart']);
    await expect(run(client, 'widget_catalog', { subtypes: 'Line Chart' })).resolves.toEqual({
      output: 'widget_catalog failed: subtypes must be a list of widget subtypes, or null', isError: true,
    });
  });

  it("validates a dagboard in compute_dag and save_dagboard, which refuse one with bad nodes with validate_dagboard's answer, and compute and save nothing", async () => {
    const { client, store, hostCalls } = monoserver(new ScriptedEngine([]).factory());
    await run(client, 'create_function', { name: 'double', code: DOUBLE_CODE, runtime: 'microquant/pyodide' });
    // An arc to a slot that double doesn't declare
    const invalid = JSON.stringify({ ...SHOWN_DOUBLING, dag: { ...SHOWN_DOUBLING.dag, arcs: [arc(1, '', 2, 'y')] } });

    // validate_dagboard answers each bad node, as it always has
    const validated = (await run(client, 'validate_dagboard', { dagboard_json: invalid })) as { output: string; isError: boolean };
    expect(validated.isError).toBe(false);
    const badNodes = JSON.parse(validated.output) as { items: Record<string, { code: string; message: string }> };
    expect(badNodes).toEqual({ items: { 2: { code: 'MISSING_INPUT', message: 'Arc with non-existing target slot', details: { slot: '"y"' } } } });

    // compute_dag runs no brick, and its error gives the same bad nodes
    const ran = hostCalls.length;
    await expect(run(client, 'compute_dag', { dagboard_json: invalid })).resolves.toEqual({
      output: `compute_dag failed: the dag isn't valid, so nothing was computed; fix its bad nodes: ${validated.output}`, isError: true,
    });
    expect(hostCalls).toHaveLength(ran);

    // save_dagboard saves nothing, and its error gives them too
    await expect(run(client, 'save_dagboard', { resource_id: 'Doubling', dagboard_json: invalid })).resolves.toEqual({
      output: `save_dagboard failed: dagboard validation failed; fix the validation errors before saving: ${validated.output}`, isError: true,
    });
    await expect(store.get('mq.dagboard.Dagboard', 'Doubling')).rejects.toThrow('No id `Doubling`');

    // Fixed, it computes as before, and validate_dagboard still answers an empty result
    const valid = JSON.stringify(SHOWN_DOUBLING);
    await expect(run(client, 'validate_dagboard', { dagboard_json: valid })).resolves.toEqual({ output: '{}', isError: false });
    const computed = (await run(client, 'compute_dag', { dagboard_json: valid })) as { output: string; isError: boolean };
    expect(computed.isError).toBe(false);
    expect(JSON.parse(computed.output)).toMatchObject({
      results: expect.arrayContaining([expect.objectContaining({ id: 2, inputs: { items: [{ name: 'x', from: { node: 1, output: '' } }] }, results: { items: [{ value: { scalar: { float: 2 } } }] } })]),
    });
    expect(hostCalls.length).toBeGreaterThan(ran);
  });

  it("answers a failed operation's reason for the model", async () => {
    const { client } = monoserver(new ScriptedEngine([]).factory());
    await expect(run(client, 'get_dagboard', { resource_id: 'mq.dagboard.Dagboard/_root/_private/Missing' })).resolves.toEqual({
      output: 'get_dagboard failed: dagboard not found', isError: true,
    });
    await expect(run(client, 'compute_dag', { dagboard_json: '{' })).resolves.toEqual({ output: 'compute_dag failed: invalid dagboard JSON', isError: true });
  });

  it("refuses a dagboard of a source there isn't, such as a removed one's, and leaves the user's own of that name alone", async () => {
    const { client, store } = monoserver(new ScriptedEngine([]).factory());
    await run(client, 'create_function', { name: 'double', code: DOUBLE_CODE, runtime: 'microquant/pyodide' });
    await run(client, 'save_dagboard', { resource_id: 'Doubling', dagboard_json: JSON.stringify(SHOWN_DOUBLING) });
    const before = await store.get('mq.dagboard.Dagboard', 'Doubling');
    const noSource = 'no source is called rates, so no dagboard is there: list_dagboards names every dagboard there is';

    for (const resource_id of ['rates/Doubling', 'mq.dagboard.Dagboard/_root/rates/Doubling']) {
      await expect(run(client, 'get_dagboard', { resource_id })).resolves.toEqual({ output: `get_dagboard failed: ${noSource}`, isError: true });
      await expect(run(client, 'save_dagboard', { resource_id, dagboard_json: JSON.stringify({ ...SHOWN_DOUBLING, tabs: [{ name: 'typo' }] }) })).resolves.toEqual({
        output: `save_dagboard failed: ${noSource}`, isError: true,
      });
    }
    expect(await store.get('mq.dagboard.Dagboard', 'Doubling')).toEqual(before);
  });

  it("refuses a dagboard whose panels don't name their widgets, which the app couldn't open", async () => {
    const { client, store } = monoserver(new ScriptedEngine([]).factory());
    await run(client, 'create_function', { name: 'double', code: DOUBLE_CODE, runtime: 'microquant/pyodide' });
    const input = { widget: { outputs: [{ name: 'value', spec: { dataType: { scalar: 'FLOAT' } } }] } };
    const text = { widget: { inputs: [{ name: 'text', spec: { dataType: { scalar: 'STRING' } } }] } };
    const dag = { ...SHOWN_DOUBLING.dag, nodes: { ...SHOWN_DOUBLING.dag.nodes, 3: input, 4: text } };
    const dagboard = (inputWidgets: unknown[], visualizationWidgets: unknown[] = []) =>
      JSON.stringify({ dag, inputPanel: { inputWidgets }, tabs: [{ name: 'Main', outputPanels: [{ title: 'Out', visualizationWidgets }] }] });
    const asked = 'Write each entry as {"widget": {"id": <its widget node\'s id>, "widgetSubtype": ..., "label": ..., "jsonSettings": ...}}, ' +
      "and a visualization widget's layoutByLayoutmode beside its widget";

    // An entry written flat reads as one with no widget
    for (const name of ['save_dagboard', 'validate_dagboard']) {
      await expect(run(client, name, { resource_id: 'Doubling', dagboard_json: dagboard([{ id: 3, widgetSubtype: 'Float Input' }, { widget: null }]) })).resolves.toEqual({
        output: `${name} failed: the dagboard's panels don't name their widgets: inputPanel.inputWidgets[0] has no widget; inputPanel.inputWidgets[1] has no widget. ${asked}`,
        isError: true,
      });
    }
    await expect(run(client, 'save_dagboard', {
      resource_id: 'Doubling',
      dagboard_json: dagboard([{ widget: { id: 1, widgetSubtype: 'Float Input' } }], [{ widget: { id: 4 } }, { layoutByLayoutmode: {} }]),
    })).resolves.toEqual({
      output: "save_dagboard failed: the dagboard's panels don't name their widgets: inputPanel.inputWidgets[0]'s widget 1 is no widget node of the dag; " +
        `tabs[0].outputPanels[0].visualizationWidgets[0]'s widget 4 has no widgetSubtype; tabs[0].outputPanels[0].visualizationWidgets[1] has no widget. ${asked}`,
      isError: true,
    });
    await expect(store.get('mq.dagboard.Dagboard', 'Doubling')).rejects.toThrow('No id `Doubling`');

    await expect(run(client, 'save_dagboard', {
      resource_id: 'Doubling',
      dagboard_json: dagboard([{ widget: { id: 3, widgetSubtype: 'Float Input' } }], [{ widget: { id: 4, widgetSubtype: 'Text Output' } }]),
    })).resolves.toMatchObject({ isError: false });
  });

  it('refuses panels the app would show wrong: a widget node in two entries, a widget of the other kind or misspelt, and no tab', async () => {
    const { client, store } = monoserver(new ScriptedEngine([]).factory());
    await run(client, 'create_function', { name: 'double', code: DOUBLE_CODE, runtime: 'microquant/pyodide' });
    const input = { widget: { outputs: [{ name: 'value', spec: { dataType: { scalar: 'FLOAT' } } }] } };
    const text = { widget: { inputs: [{ name: 'text', spec: { dataType: { scalar: 'STRING' } } }] } };
    const dag = { ...SHOWN_DOUBLING.dag, nodes: { ...SHOWN_DOUBLING.dag.nodes, 3: input, 4: text } };
    const entry = (id: number, widgetSubtype: string) => ({ widget: { id, widgetSubtype, label: 'A' } });
    const dagboard = (inputWidgets: unknown[], visualizationWidgets: unknown[], tabs = true) =>
      JSON.stringify({ dag, inputPanel: { inputWidgets }, tabs: tabs ? [{ name: 'Main', outputPanels: [{ title: 'Out', visualizationWidgets }] }] : [] });
    const refused = (problems: string) => ({
      output: expect.stringContaining(`failed: the dagboard's panels don't name their widgets: ${problems}. Write each entry as`), isError: true,
    });

    for (const name of ['save_dagboard', 'validate_dagboard']) {
      // As an input and as a chart, which the app can't open, and twice as a chart
      await expect(run(client, name, {
        resource_id: 'Doubling',
        dagboard_json: dagboard([entry(3, 'Float Input')], [entry(4, 'Text Output'), entry(3, 'Line Chart'), entry(4, 'Text Output')]),
      })).resolves.toEqual(refused(
        "tabs[0].outputPanels[0].visualizationWidgets[1]'s widget 3 is inputPanel.inputWidgets[0]'s too: a widget node shows in one entry, so give it its own node; " +
          "tabs[0].outputPanels[0].visualizationWidgets[2]'s widget 4 is tabs[0].outputPanels[0].visualizationWidgets[0]'s too: a widget node shows in one entry, so give it its own node",
      ));
      await expect(run(client, name, {
        resource_id: 'Doubling', dagboard_json: dagboard([entry(3, 'Text Output')], [entry(4, 'Float Input')]),
      })).resolves.toEqual(refused(
        'inputPanel.inputWidgets[0]\'s widgetSubtype "Text Output" isn\'t an input widget, so it goes in visualizationWidgets; ' +
          'tabs[0].outputPanels[0].visualizationWidgets[0]\'s widgetSubtype "Float Input" isn\'t a visualization widget, so it goes in an input panel',
      ));
      await expect(run(client, name, {
        resource_id: 'Doubling', dagboard_json: dagboard([entry(3, 'float input')], [entry(4, 'TextOutput')]),
      })).resolves.toEqual(refused(
        'inputPanel.inputWidgets[0]\'s widgetSubtype "float input" is spelled "Float Input"; ' +
          'tabs[0].outputPanels[0].visualizationWidgets[0]\'s widgetSubtype "TextOutput" is spelled "Text Output"',
      ));
      await expect(run(client, name, { resource_id: 'Doubling', dagboard_json: dagboard([entry(3, 'Float Input')], [], false) })).resolves.toEqual(refused(
        'the dagboard has no tab: give it at least one, with an output panel, where the app adds the widgets the user adds',
      ));
    }
    await expect(store.get('mq.dagboard.Dagboard', 'Doubling')).rejects.toThrow('No id `Doubling`');

    // A widget the catalogue doesn't know, as a dagboard made elsewhere can hold, which the app keeps
    await expect(run(client, 'save_dagboard', {
      resource_id: 'Doubling', dagboard_json: dagboard([entry(3, 'Float Input')], [entry(4, 'Sankey From Elsewhere')]),
    })).resolves.toMatchObject({ isError: false });
  });

  it("is INVALID_ARGUMENT for an operation that doesn't exist, or a request that isn't one", async () => {
    const { client } = monoserver(new ScriptedEngine([]).factory());
    await expect(failure(run(client, 'delete_everything', {}))).resolves.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: 'there is no operation delete_everything',
    });
    await expect(failure(client.unary(RUN_OPERATION, { name: 'list_dagboards', arguments: [] }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
    await expect(failure(client.unary(RUN_OPERATION, { arguments: {} }))).resolves.toMatchObject({ code: Code.INVALID_ARGUMENT });
  });
});

describe("singleuser.Operations/Run, for the import's operations", () => {
  it('reads the files the app sends, by their names, and a file of a zip as <zip>/<path>', async () => {
    const analyser = new FakeAnalyser();
    const { client } = monoserver(new ScriptedEngine([]).factory(), { analyser });
    const analysed = (await run(client, 'analyze_code', { file: NOTEBOOK.name }, [NOTEBOOK, SALES])) as { output: string; isError: boolean };
    expect(analysed.isError).toBe(false);
    expect(JSON.parse(analysed.output)).toMatchObject({ source: expect.objectContaining({ name: NOTEBOOK.name }) });
    const read = (await run(client, 'read_code', { file: NOTEBOOK.name, steps: null }, [NOTEBOOK])) as { output: string; isError: boolean };
    expect(JSON.parse(read.output)).toMatchObject({ file: NOTEBOOK.name, steps: expect.any(Array) });
    const project = (await run(client, 'analyze_project', { file: PROJECT.name }, [PROJECT])) as { output: string; isError: boolean };
    expect(project.isError).toBe(false);
    const inZip = `${PROJECT.name}/sales_project/sales/metrics.py`;
    await expect(run(client, 'read_code', { file: inZip, steps: null }, [PROJECT])).resolves.toMatchObject({ isError: false });
    expect(analyser.calls).toEqual([
      ['analyzeCode', NOTEBOOK.name], ['readCode', NOTEBOOK.name], ['analyzeProject', PROJECT.name], ['readCode', inZip],
    ]);
  });

  it("answers why it can't read, for the model: no files, a file the import doesn't have, or no analyser", async () => {
    const { client } = monoserver(new ScriptedEngine([]).factory(), { analyser: new FakeAnalyser() });
    await expect(run(client, 'analyze_code', { file: NOTEBOOK.name })).resolves.toEqual({
      output: 'analyze_code failed: there are no files to import: call start_import first, which hands the app the files', isError: true,
    });
    await expect(run(client, 'read_code', { file: 'other.py', steps: null }, [NOTEBOOK, SALES])).resolves.toEqual({
      output: "read_code failed: there's no file other.py; the files are sales_report.ipynb, sales.csv", isError: true,
    });
    await expect(run(client, 'analyze_project', { file: NOTEBOOK.name }, [NOTEBOOK])).resolves.toEqual({
      output: "analyze_project failed: sales_report.ipynb isn't a project's zip: analyze_code reads it", isError: true,
    });
    const alone = monoserver(new ScriptedEngine([]).factory());
    await expect(run(alone.client, 'analyze_code', { file: NOTEBOOK.name }, [NOTEBOOK])).resolves.toEqual({
      output: "analyze_code failed: the analyser isn't available here, so the files can't be read", isError: true,
    });
  });

  it('checks the saved dagboard with import_bundle, and hands its report to the app, saving nothing', async () => {
    const { client, store } = monoserver(new ScriptedEngine([]).factory(), { analyser: new FakeAnalyser() });
    await expect(run(client, 'import_bundle', REPORT, [NOTEBOOK])).resolves.toEqual({
      output: 'import_bundle failed: dagboard not found', isError: true,
    });
    await run(client, 'create_function', { name: 'double', code: DOUBLE_CODE, runtime: 'microquant/pyodide' });
    await run(client, 'save_dagboard', { resource_id: 'Doubling', dagboard_json: JSON.stringify(SHOWN_DOUBLING) });
    // The app's report has the stored ids, which it shows as people see them
    await expect(run(client, 'import_bundle', REPORT, [NOTEBOOK])).resolves.toEqual({
      output: JSON.stringify({ status: 'in_review', resource_id: 'Doubling' }),
      isError: false,
      report: {
        dagboard: 'Doubling', summary: 'Doubles one.', map: [{ ...REPORT.map[0], bricks: ['_private/double'] }], missingPackages: [],
        checks: [{ step: 'rolling', output: 0, node: '2', status: 'differed', expected: '545', actual: '2', note: 'A test brick.' }],
      },
    });
    expect((await store.list('mq.dagboard.Dagboard')).map(({ id }) => id)).toEqual(['Doubling']);
    await expect(run(client, 'import_bundle', { ...REPORT, checks: [{ ...REPORT.checks[0], status: 'maybe' }] }, [NOTEBOOK])).resolves.toEqual({
      output: 'import_bundle failed: checks[0].status must be matched, differed or unchecked', isError: true,
    });
  });

  it("reads a map entry that names several steps as one entry per step, so the report is the same as the model's writing each one", async () => {
    const { client } = monoserver(new ScriptedEngine([]).factory(), { analyser: new FakeAnalyser() });
    await run(client, 'create_function', { name: 'double', code: DOUBLE_CODE, runtime: 'microquant/pyodide' });
    await run(client, 'save_dagboard', { resource_id: 'Doubling', dagboard_json: JSON.stringify(SHOWN_DOUBLING) });
    const file = 'sales_report.ipynb';
    const perStep = [
      { file, step: 'parameters', bricks: [], widgets: [], note: 'The inputs.' },
      { file, step: 'load', bricks: ['double'], widgets: ['2'], note: 'Doubles each quarter.' },
      { file, step: 'q2', bricks: ['double'], widgets: ['2'], note: 'Doubles each quarter.' },
      { file, step: 'q3', bricks: ['double'], widgets: ['2'], note: 'Doubles each quarter.' },
      { file, step: 'chart', bricks: [], widgets: ['2'], note: null },
    ];
    const grouped = [
      { file, step: 'parameters', steps: null, bricks: [], widgets: [], note: 'The inputs.' },
      { file, step: null, steps: ['load', 'q2', 'q3'], bricks: ['double'], widgets: ['2'], note: 'Doubles each quarter.' },
      { file, steps: ['chart'], bricks: [], widgets: ['2'], note: null },
    ];
    const reportOf = async (map: unknown[]) => {
      const answer = (await run(client, 'import_bundle', { ...REPORT, map }, [NOTEBOOK])) as { output: string; isError: boolean; report: { map: unknown[] } };
      expect(answer.output).toBe(JSON.stringify({ status: 'in_review', resource_id: 'Doubling' }));
      return answer.report;
    };
    const expanded = await reportOf(grouped);
    // One entry per step, in the order given, each with its entry's file, bricks, widgets and note
    expect(expanded.map).toEqual(perStep.map((entry) => ({ ...entry, bricks: entry.bricks.map((brick) => `_private/${brick}`) })));
    expect(JSON.stringify(expanded)).toBe(JSON.stringify(await reportOf(perStep)));
  });

  it("refuses a map entry with both step and steps, neither, or no steps, naming the entry", async () => {
    const { client } = monoserver(new ScriptedEngine([]).factory(), { analyser: new FakeAnalyser() });
    await run(client, 'create_function', { name: 'double', code: DOUBLE_CODE, runtime: 'microquant/pyodide' });
    await run(client, 'save_dagboard', { resource_id: 'Doubling', dagboard_json: JSON.stringify(SHOWN_DOUBLING) });
    const refusal = (entry: Record<string, unknown>) =>
      run(client, 'import_bundle', { ...REPORT, map: [REPORT.map[0], { ...REPORT.map[0], ...entry }] }, [NOTEBOOK]);
    await expect(refusal({ steps: ['q2', 'q3'] })).resolves.toEqual({
      output: "import_bundle failed: map[1] has both step and steps: give one step's id in step, or several steps' ids in steps, and null for the other", isError: true,
    });
    await expect(refusal({ step: null, steps: null })).resolves.toEqual({
      output: "import_bundle failed: map[1] names no step: give its id in step, or several steps' ids in steps", isError: true,
    });
    await expect(refusal({ step: undefined })).resolves.toEqual({
      output: "import_bundle failed: map[1] names no step: give its id in step, or several steps' ids in steps", isError: true,
    });
    await expect(refusal({ step: null, steps: [] })).resolves.toEqual({
      output: "import_bundle failed: map[1].steps is empty: give the ids of the steps it stands for, or one step's id in step with steps null", isError: true,
    });
    await expect(refusal({ step: null, steps: ['q2', 3] })).resolves.toEqual({
      output: 'import_bundle failed: map[1].steps must be a list of strings', isError: true,
    });
    await expect(refusal({ step: 3 })).resolves.toEqual({ output: 'import_bundle failed: map[1].step must be a string', isError: true });
  });

  it("is INVALID_ARGUMENT for files that aren't a list of {name, data}", async () => {
    const { client } = monoserver(new ScriptedEngine([]).factory(), { analyser: new FakeAnalyser() });
    await expect(failure(client.unary(RUN_OPERATION, { name: 'analyze_code', arguments: { file: 'a.py' }, files: [{ name: 'a.py', data: 'x = 1' }] })))
      .resolves.toMatchObject({ code: Code.INVALID_ARGUMENT, message: 'files must be a list of files, {name, data}, with their bytes as a Uint8Array' });
  });
});

describe("singleuser.Operations/Run, for the import's data in the workspace", () => {
  it("starts an import: keeps its data files under the code file's name, and answers their paths and the instructions", async () => {
    const { client, store } = monoserver(new ScriptedEngine([]).factory(), { analyser: new FakeAnalyser() });
    const started = (await run(client, 'start_import', { files: null }, [NOTEBOOK, SALES])) as { output: string; isError: boolean };
    expect(started.isError).toBe(false);
    const { files, specialist, instructions } = JSON.parse(started.output) as { files: unknown; specialist: string; instructions: string };
    expect(files).toEqual([
      { name: NOTEBOOK.name, bytes: NOTEBOOK.data.byteLength, path: null },
      { name: SALES.name, bytes: SALES.data.byteLength, path: 'sales_report/sales.csv' },
    ]);
    expect(specialist).toBe('notebook');
    expect(instructions).toMatch(/^# Importing code in an AI client\n/);
    // As the app's own conversion gives them: the dagboard is proved with compute_dag, which validates it, with no validate_dagboard step
    expect(instructions).toBe(importInstructions(importSpecialist(NOTEBOOK.name)!, APP_VARIANTS));
    expect(instructions).toContain('1. compute_dag, which validates the dagboard first, finds no bad nodes, and gives every node results');
    expect(instructions).not.toMatch(/Check your result with validate_dagboard|validate_dagboard(\*\*)? finds no bad nodes/);
    expect(await store.dataFile('sales_report/sales.csv')).toEqual(SALES.data);
    expect(await store.dataPaths()).toEqual(['sales_report/sales.csv']);
  });

  it("gives the runtimes, the user's dagboards and the most-used widgets, as their operations answer the model, in place of looking them up", async () => {
    const { client } = monoserver(new ScriptedEngine([]).factory(), { analyser: new FakeAnalyser() });
    const answer = async (name: string, args: Record<string, unknown>) => {
      const { output, isError } = (await run(client, name, args)) as { output: string; isError: boolean };
      expect(isError).toBe(false);
      return JSON.parse(output) as Record<string, unknown>;
    };
    const started = (await run(client, 'start_import', { files: null }, [SALES])) as { output: string; isError: boolean };
    expect(started.isError).toBe(false);
    const parsed = JSON.parse(started.output) as Record<string, unknown>;
    // The answer as before, with the analysis, then the lookups, with nothing left out
    expect(Object.keys(parsed)).toEqual(['files', 'specialist', 'instructions', 'analysis', 'runtimes', 'dagboards', 'widgets']);
    expect(parsed.instructions).toBe(importInstructions(importSpecialist(SALES.name)!, APP_VARIANTS));
    const runtimes = (await answer('list_runtime_environments', {})).items as { runtime: string }[];
    expect(runtimes.length).toBeGreaterThan(0);
    expect(parsed.runtimes).toEqual(runtimes);
    expect(parsed.dagboards).toEqual([]);
    expect(parsed.widgets).toEqual((await answer('widget_catalog', { subtypes: COMMON_WIDGETS })).widgets);
    expect((parsed.widgets as { subType: string }[]).map(({ subType }) => subType).sort()).toEqual([...COMMON_WIDGETS].sort());
    // The lookups answer as ever
    await expect(run(client, 'list_dagboards', {})).resolves.toEqual({ output: JSON.stringify({ dagboards: [] }), isError: false });
  });

  it(`gives the build guide and the code file's analysis, each at most ${MAX_GUIDE_CHARS} characters, for every kind of import, each naming where the rest is`, async () => {
    const { client } = monoserver(new ScriptedEngine([]).factory(), { analyser: new FakeAnalyser() });
    const guide = sectionMarkdown(sectionIn(importCode.mcp.instructions.find(({ id }) => id === 'build-guide')!, APP_VARIANTS));
    expect(guide.length).toBeLessThanOrEqual(MAX_GUIDE_CHARS);
    expect(guide).toContain('read_instructions gives a full section for what it leaves out');
    const kinds = [
      [NOTEBOOK, 'notebook', 'analyze_code', 'read_code'], [MODULE, 'python', 'analyze_code', 'read_code'],
      [WORKBOOK, 'spreadsheet', 'analyze_sheet', 'read_sheet'], [REGIONAL, 'spreadsheet', 'analyze_sheet', 'read_sheet'],
      [PROJECT, 'project', 'analyze_project', 'read_code'], [HISTORY, 'project', 'analyze_project', 'read_code'], [BOOK, 'project', 'analyze_project', 'read_sheet'],
    ] as const;
    expect(new Set(kinds.map(([, specialist]) => specialist))).toEqual(new Set(importCode.specialists.map(({ id }) => id)));
    for (const [file, specialist, whole, read] of kinds) {
      const { output, isError } = (await run(client, 'start_import', { files: null }, [file])) as { output: string; isError: boolean };
      expect(isError, file.name).toBe(false);
      const parsed = JSON.parse(output) as { specialist: string; instructions: string; analysis: string; notes?: string[] };
      expect(parsed.specialist, file.name).toBe(specialist);
      // The guide, once, right after the section on importing in an AI client
      expect(parsed.instructions.match(/^# .*/gm)!.slice(0, 2), file.name).toEqual(['# Importing code in an AI client', '# Build guide']);
      expect(parsed.instructions.split(guide), file.name).toHaveLength(2);
      // The analysis, in brief, whose last line names the tool that gives it whole and the one that reads the rest
      expect(parsed.analysis.length, file.name).toBeLessThanOrEqual(MAX_ANALYSIS_CHARS);
      expect(parsed.analysis.startsWith(`${file.name}: `), file.name).toBe(true);
      const last = parsed.analysis.slice(parsed.analysis.lastIndexOf('\n') + 1);
      expect(last, file.name).toContain(`${whole} gives the whole`);
      expect(last, file.name).toContain(read);
      expect(parsed.notes ?? [], file.name).not.toContainEqual(expect.stringMatching(/^analysis /));
    }
  });

  it("gives a project the sections of the specialists for the kinds of file it holds, and every one when its analysis fails", async () => {
    const { client } = monoserver(new ScriptedEngine([]).factory(), { analyser: new FakeAnalyser() });
    const titles = async (file: ImportFile) => {
      const { output } = (await run(client, 'start_import', { files: null }, [file])) as { output: string };
      return (JSON.parse(output) as { instructions: string }).instructions.match(/^# .*/gm);
    };
    const project = importSpecialist(PROJECT.name)!;
    // Notebooks and modules, but no workbook
    expect(await titles(PROJECT)).toEqual(['# Importing code in an AI client', '# Build guide', '# Importing a project', '# Importing a notebook', '# Importing a Python module', '# Importing code']);
    expect(await titles(BOOK)).toEqual(['# Importing code in an AI client', '# Build guide', '# Importing a project', '# Importing a spreadsheet', '# Importing code']);
    // A zip the analyser refuses: every specialist's, as before, and why the analysis is left out
    const { output } = (await run(client, 'start_import', { files: null }, [{ name: 'broken.zip', data: PROJECT.data }])) as { output: string };
    const parsed = JSON.parse(output) as Record<string, unknown>;
    expect(parsed.instructions).toBe(importInstructions(project, APP_VARIANTS));
    expect(parsed).not.toHaveProperty('analysis');
    expect(parsed.notes).toContain(
      "analysis is left out, since analyze_project failed: broken.zip isn't a zip that can be read. Instead, call analyze_project as the instructions say.",
    );
  });

  it("still starts an import when the analysis fails, naming the tool to call instead", async () => {
    const { client } = monoserver(new ScriptedEngine([]).factory(), { analyser: new FakeAnalyser() });
    const { output, isError } = (await run(client, 'start_import', { files: null }, [{ name: 'old.ipynb', data: NOTEBOOK.data }])) as { output: string; isError: boolean };
    expect(isError).toBe(false);
    const parsed = JSON.parse(output) as Record<string, unknown>;
    expect(Object.keys(parsed)).toEqual(['files', 'specialist', 'instructions', 'runtimes', 'dagboards', 'widgets', 'notes']);
    expect(parsed.notes).toEqual([
      'analysis is left out, since analyze_code failed: old.ipynb is in nbformat 3, and only nbformat 4 can be analysed. Instead, call analyze_code as the instructions say, or read the file with read_code.',
    ]);
    // With no analyser, the same
    const alone = monoserver(new ScriptedEngine([]).factory());
    const without = JSON.parse(((await run(alone.client, 'start_import', { files: null }, [NOTEBOOK])) as { output: string }).output) as { notes: string[] };
    expect(without.notes).toEqual([
      "analysis is left out, since analyze_code failed: the analyser isn't available here, so the files can't be read. Instead, call analyze_code as the instructions say, or read the file with read_code.",
    ]);
  });

  it("puts the data files a project's code reads in the workspace when start_import analyses it, as analyze_project does", async () => {
    const { client, store } = monoserver(new ScriptedEngine([]).factory(), { analyser: new FakeAnalyser() });
    const { output } = (await run(client, 'start_import', { files: null }, [HISTORY])) as { output: string };
    expect((JSON.parse(output) as { analysis: string }).analysis).toContain('in data/sales_history/data/orders.csv');
    expect(await store.dataPaths()).toEqual(['sales_history/data/orders.csv']);
    expect(await store.dataFile('sales_history/data/orders.csv')).toEqual(unzipSync(HISTORY.data)['sales_history/data/orders.csv']);
  });

  it(`cuts a long analysis to ${MAX_ANALYSIS_CHARS} characters, saying what it left out and which tools give it`, async () => {
    // A workbook of 2,000 formula groups, whose analysis alone is longer than a client shows whole
    const groups = Array.from({ length: 2000 }, (_, i) => ({ id: `Model!B${i + 1}`, direction: 'single', cells: 1, formula: `=Data!C${i + 1}*Rate`, label: `Line ${i + 1}`, output: true, value: i, values: null }));
    const analyser = new FakeAnalyser();
    analyser.analyzeSheet = async () => JSON.stringify({ source: { kind: 'workbook', name: WORKBOOK.name, format: 'xlsx' }, sheets: [], tables: [], inputs: [], groups, charts: [], issues: [], names: [] });
    const { client } = monoserver(new ScriptedEngine([]).factory(), { analyser });
    const { output } = (await run(client, 'start_import', { files: null }, [WORKBOOK])) as { output: string };
    const { analysis } = JSON.parse(output) as { analysis: string };
    expect(analysis.length).toBeLessThanOrEqual(MAX_ANALYSIS_CHARS);
    expect(analysis).toContain('- Model!B1 "Line 1": =Data!C1*Rate');
    expect(analysis.slice(analysis.lastIndexOf('\n') + 1)).toMatch(/^Left out: \d+ of 2000 formula groups\. analyze_sheet gives the whole analysis, .* and read_sheet the cells of the ranges you name\.$/);
  });

  it("gives the first 50 of the user's dagboards' names, and says how many more list_dagboards lists", async () => {
    const { client, store } = monoserver(new ScriptedEngine([]).factory(), { analyser: new FakeAnalyser() });
    await saveDagboards(store, 60);
    const { dagboards } = JSON.parse(((await run(client, 'list_dagboards', {})) as { output: string }).output) as { dagboards: string[] };
    expect(dagboards).toHaveLength(60);
    const { output } = (await run(client, 'start_import', { files: null }, [SALES])) as { output: string };
    const parsed = JSON.parse(output) as { dagboards: string[]; notes: string[] };
    expect(parsed.dagboards).toEqual(dagboards.slice(0, 50));
    expect(parsed.notes).toEqual([
      "dagboards names 50 of the user's 60 dagboards: 10 more exist, and list_dagboards lists them all. Call it before you first save the import's dagboard.",
    ]);
  });

  it("answers short enough for an AI client to show whole, as the endpoint relays it, for every specialist, leaving out the widgets first", async () => {
    // A client such as Claude Code saves a tool's answer of over 50,000 characters to a file, which
    // the model then reads back: the relayed answer stays well under that
    const { client, store } = monoserver(new ScriptedEngine([]).factory(), { analyser: new FakeAnalyser() });
    await saveDagboards(store, 50);
    const relayed = async (file: ImportFile) => {
      const { output, isError } = (await run(client, 'start_import', { files: null }, [file])) as { output: string; isError: boolean };
      expect(isError).toBe(false);
      return { length: JSON.stringify(ranInTabAnswer('start_import', crypto.randomUUID(), output)).length, parsed: JSON.parse(output) as { widgets?: unknown[]; notes?: string[] } };
    };
    const module = { name: 'model.py', data: new TextEncoder().encode('x = 1\n') };
    // A CSV file's answer doesn't depend on what it holds, only on its name and size
    const csv = { name: 'sales.csv', data: new TextEncoder().encode('x\n'.repeat(600)) };
    for (const file of [csv, NOTEBOOK, module, WORKBOOK, SALES]) {
      const { length, parsed } = await relayed(file);
      expect(length, file.name).toBeLessThan(44_000);
      expect(parsed.widgets, file.name).toHaveLength(COMMON_WIDGETS.length);
    }
    // A project's sections are the longest: its answer leaves the widgets out, and names them for widget_catalog
    const { length, parsed } = await relayed(PROJECT);
    expect(length).toBeLessThan(44_000);
    expect(parsed).not.toHaveProperty('widgets');
    expect(parsed.notes).toContain(`widgets is left out, to keep this answer short enough to show whole. Instead, call widget_catalog with ${JSON.stringify(COMMON_WIDGETS)} for them.`);
  });

  it("keeps a project's lookups as before it gave an analysis, leaving the analysis out first, even for a project that holds every kind of file", async () => {
    // A project of notebooks, modules and a workbook gets every specialist's section, the longest
    // instructions an import has
    class Mixed extends FakeAnalyser {
      override async analyzeProject(file: { name: string; data: Uint8Array }, signal: AbortSignal): Promise<string> {
        const overview = JSON.parse(await super.analyzeProject({ ...file, name: PROJECT.name }, signal)) as { files: unknown[] };
        overview.files.push({ path: 'sales_project/budget.xlsx', kind: 'workbook', bytes: 1000 });
        return JSON.stringify(overview);
      }
    }
    const leftOut = (field: string, instead: string) => `${field} is left out, to keep this answer short enough to show whole. Instead, ${instead}.`;
    // The lookups it kept before: the runtimes, and the dagboards when the user has few
    for (const [count, kept] of [[0, ['runtimes', 'dagboards']], [50, ['runtimes']]] as const) {
      const { client, store } = monoserver(new ScriptedEngine([]).factory(), { analyser: new Mixed() });
      await saveDagboards(store, count);
      const { output, isError } = (await run(client, 'start_import', { files: null }, [{ name: 'mixed.zip', data: PROJECT.data }])) as { output: string; isError: boolean };
      expect(isError).toBe(false);
      expect(JSON.stringify(ranInTabAnswer('start_import', crypto.randomUUID(), output)).length, `${count}`).toBeLessThan(44_000);
      const parsed = JSON.parse(output) as Record<string, unknown>;
      expect((parsed.instructions as string).match(/^# Importing a .*/gm)).toEqual(['# Importing a project', '# Importing a notebook', '# Importing a Python module', '# Importing a spreadsheet']);
      expect(Object.keys(parsed), `${count}`).toEqual(['files', 'specialist', 'instructions', ...kept, 'notes']);
      expect(parsed.notes).toContain(leftOut('analysis', 'call analyze_project as the instructions say'));
      expect(parsed.notes).toContain(leftOut('widgets', `call widget_catalog with ${JSON.stringify(COMMON_WIDGETS)} for them`));
    }
    // A project of notebooks and modules keeps its analysis where the widgets don't fit
    const { client } = monoserver(new ScriptedEngine([]).factory(), { analyser: new FakeAnalyser() });
    const { output } = (await run(client, 'start_import', { files: null }, [PROJECT])) as { output: string };
    expect(Object.keys(JSON.parse(output) as object)).toEqual(['files', 'specialist', 'instructions', 'analysis', 'runtimes', 'dagboards', 'notes']);
  });

  it("still starts an import when one of its lookups fails, leaving that field out and naming the tool to call instead", async () => {
    const { router } = monoserver(new ScriptedEngine([]).factory());
    const { OperationService } = await import('../../src/assistant/operation-service.ts');
    const failing = [
      ['runtimes', 'mq.cluster_interface.ClusterInterfaceService/ListRuntimeEnvironmentDetails', 'list_runtime_environments', 'call list_runtime_environments for them'],
      ['dagboards', 'mq.object_store.SimpleObjectStore/ListObjects', 'list_dagboards', "call list_dagboards before you first save the import's dagboard"],
      ['widgets', LIST_WIDGETS, 'widget_catalog', `call widget_catalog with ${JSON.stringify(COMMON_WIDGETS)} for them`],
    ] as const;
    for (const [field, method, operation, instead] of failing) {
      const gateway = {
        unary: (called: string, body: unknown, context: CallContext) => (called === method ? Promise.reject(new Error('the store is closed')) : router.unary(called, body, context)),
      };
      // The analysis puts the CSV file's table in the workspace, which takes it
      const service = new OperationService(gateway, new FakeAnalyser(), async () => {});
      const { output, isError } = await service.run({ name: 'start_import', arguments: { files: null }, files: [SALES] }, { metadata: {}, signal: new AbortController().signal });
      expect(isError, field).toBe(false);
      const parsed = JSON.parse(output) as Record<string, unknown>;
      expect(Object.keys(parsed), field).toEqual(['files', 'specialist', 'instructions', 'analysis', ...['runtimes', 'dagboards', 'widgets'].filter((f) => f !== field), 'notes']);
      expect(parsed.notes, field).toEqual([`${field} is left out, since ${operation} failed: the store is closed. Instead, ${instead}.`]);
    }
  });

  it("refuses files that can't be an import's, and keeps nothing", async () => {
    const { client, store } = monoserver(new ScriptedEngine([]).factory(), { analyser: new FakeAnalyser() });
    await expect(run(client, 'start_import', { files: null }, [WORKBOOK, SALES])).resolves.toEqual({
      output: 'start_import failed: A workbook takes no data files: it holds its data.', isError: true,
    });
    await expect(run(client, 'start_import', { files: null })).resolves.toEqual({ output: 'start_import failed: the app passed no files to import', isError: true });
    await expect(run(client, 'start_import', { files: null }, [NOTEBOOK, { name: 'a"b.csv', data: SALES.data }, { name: 'a_b.csv', data: SALES.data }])).resolves.toEqual({
      output: 'start_import failed: two data files would have the same path: sales_report/a_b.csv, sales_report/a_b.csv', isError: true,
    });
    expect(await store.dataPaths()).toEqual([]);
  });

  it("puts a workbook's tables in the workspace when start_import's analysis or analyze_sheet reads it, reads its ranges, and withholds its rows", async () => {
    const analyser = new FakeAnalyser();
    const { client, store } = monoserver(new ScriptedEngine([]).factory(), { analyser });
    // start_import analyses the workbook, as analyze_sheet does, so its tables are there for the bricks
    const started = (await run(client, 'start_import', { files: null }, [WORKBOOK])) as { output: string };
    expect(JSON.parse(started.output)).toMatchObject({ files: [{ name: WORKBOOK.name, path: null }], specialist: 'spreadsheet', analysis: expect.stringContaining(`data/${ORDERS.path}`) });
    expect(new TextDecoder().decode(await store.dataFile(ORDERS.path))).toBe(ORDERS.text);
    expect(analyser.calls.map(([method]) => method)).toEqual(['analyzeSheet', 'sheetTables']);
    // analyze_sheet still gives the whole analysis, and puts them there again, in place of what's there
    await store.write({ data: [{ path: ORDERS.path, bytes: new TextEncoder().encode('stale\n') }] });

    const analysed = (await run(client, 'analyze_sheet', { file: WORKBOOK.name }, [WORKBOOK])) as { output: string; isError: boolean };
    expect(JSON.parse(analysed.output)).toMatchObject({ tables: [{ dataFile: ORDERS.path }] });
    expect(new TextDecoder().decode(await store.dataFile(ORDERS.path))).toBe(ORDERS.text);
    await expect(run(client, 'read_sheet', { file: WORKBOOK.name, ranges: ['Inputs!B3'] }, [WORKBOOK])).resolves.toEqual({
      output: JSON.stringify({ file: WORKBOOK.name, cells: [{ cell: 'Inputs!B3', type: 'number', value: 0.25, formula: null }], withheld: 0, truncated: false }),
      isError: false,
    });
    expect(analyser.calls.map(([method]) => method)).toEqual(['analyzeSheet', 'sheetTables', 'analyzeSheet', 'sheetTables', 'readSheet']);

    // The brick reads the table; its first ten rows reach the model, and the rest summed up, as an
    // older app's request that says the import is a workbook's gets them
    await run(client, 'create_function', { name: 'revenue', code: REVENUE_CODE, runtime: '_root.lib/pyodide' });
    for (const withhold of [undefined, true]) {
      const ran = (await run(client, 'call_function', { function_id: '_private/revenue', inputs_json: '{}' }, undefined, withhold)) as { output: string };
      expect(JSON.parse(ran.output)).toMatchObject({ withheld: [{ at: 'outputs.items[0].value.series.values.doubles', rows: 20, sum: 575, min: 5, max: 52.5 }] });
    }
  });

  it("gives an AI client the summary of call_function's and compute_dag's results with no import kept, whatever the request's withhold says", async () => {
    const { client } = monoserver(new ScriptedEngine([]).factory());
    await run(client, 'create_function', { name: 'orders', code: ORDERS_TABLE_CODE, runtime: 'microquant/pyodide' });
    // A table, and a widget that shows it; the table's node gives a float, as the fake runtime host
    // describes every brick's output
    const dagboard = JSON.stringify({
      dag: { nodes: { 1: fn('orders', {}, { '': t.float }), 2: widget({ data: t.series }, {}) }, arcs: [arc(1, '', 2, 'data')] }, tabs: [{ name: 'Main' }],
    });
    // A request as older apps send it: without withhold, or with it false, or true for a kept workbook
    for (const withhold of [undefined, false, true]) {
      const ran = (await run(client, 'call_function', { function_id: 'orders', inputs_json: '{}' }, undefined, withhold)) as { output: string; isError: boolean };
      expect(ran.isError).toBe(false);
      expect(JSON.parse(ran.output)).toMatchObject({
        functionId: 'orders', withheld: ORDERS_TABLE_WITHHELD.map(({ at, ...rest }) => ({ at: `outputs.items[0].value.${at}`, ...rest })),
      });
      const computed = (await run(client, 'compute_dag', { dagboard_json: dagboard }, undefined, withhold)) as { output: string; isError: boolean };
      expect(computed.isError).toBe(false);
      // The widget's input names the table rather than repeat it
      expect(JSON.parse(computed.output)).toMatchObject({
        results: [
          { id: 1, results: { items: [{ value: { dataframe: { arrays: [{ ints: { items: ORDERS_TABLE.dataframe.arrays[0]!.ints!.items.slice(0, 10) } }, expect.anything()] } } }] } },
          { id: 2, inputs: { items: [{ name: 'data', from: { node: 1, output: '' } }] } },
        ],
        withheld: ORDERS_TABLE_WITHHELD.map(({ at, ...rest }) => ({ at: `results[0].results.items[0].value.${at}`, ...rest })),
      });
    }
  });

  it("puts the data files a project's code reads in the workspace when analyze_project reads it, where its overview names them", async () => {
    const { client, store } = monoserver(new ScriptedEngine([]).factory(), { analyser: new FakeAnalyser() });
    const analysed = (await run(client, 'analyze_project', { file: HISTORY.name }, [HISTORY])) as { output: string; isError: boolean };
    const { files } = JSON.parse(analysed.output) as { files: { path: string; dataFile: string | null }[] };
    expect(files.filter(({ dataFile }) => dataFile !== null)).toMatchObject([{ path: 'sales_history/data/orders.csv', dataFile: 'sales_history/data/orders.csv' }]);
    expect(await store.dataPaths()).toEqual(['sales_history/data/orders.csv']);
    expect(await store.dataFile('sales_history/data/orders.csv')).toEqual(unzipSync(HISTORY.data)['sales_history/data/orders.csv']);
  });

  it("says why it can't keep data files without a store's writes", async () => {
    const { OperationService } = await import('../../src/assistant/operation-service.ts');
    const service = new OperationService({ call: async () => { throw new Error('no gateway'); } } as never, new FakeAnalyser());
    await expect(service.run({ name: 'start_import', arguments: { files: null }, files: [NOTEBOOK, SALES] }, { signal: new AbortController().signal } as never)).resolves.toEqual({
      output: "start_import failed: the workspace's data files can't be written here", isError: true,
    });
  });

  it("is INVALID_ARGUMENT for a withhold that isn't a boolean", async () => {
    const { client } = monoserver(new ScriptedEngine([]).factory());
    await expect(failure(client.unary(RUN_OPERATION, { name: 'list_dagboards', arguments: {}, withhold: 'yes' }))).resolves.toMatchObject({
      code: Code.INVALID_ARGUMENT, message: 'withhold must be a boolean',
    });
  });
});
