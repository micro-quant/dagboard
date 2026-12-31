// compute_dag, save_dagboard and validate_dagboard on a dagboard the model wrote without what the
// engine fills: function nodes without their bricks' slots, widget nodes without the catalogue's,
// a widget with only layout mode "4", and none of the defaults a dagboard written out in full has.
// They fill it first, so it validates, computes and is stored as the dagboard written out in full.

import { RUN_OPERATION } from '@microquant/contracts/mcp-app';
import { describe, expect, it } from 'vitest';
import { ScriptedEngine } from '../../src/assistant/index.ts';
import { arc, fn, t, v, widget } from '../engine/builders.ts';
import { DOUBLE_CODE, monoserver } from './setup.ts';

type Client = ReturnType<typeof monoserver>['client'];
const run = async (client: Client, name: string, args: Record<string, unknown>) =>
  (await client.unary(RUN_OPERATION, { name, arguments: args })) as { output: string; isError: boolean };

const DAGBOARD = 'mq.dagboard.Dagboard';

// An input widget that feeds double, the library's one, and a Float Output that shows the double,
// placed in mode "4" alone
const SLIM = {
  dag: {
    nodes: { 1: { widget: {} }, 2: { function: { functionId: 'double' } }, 3: { function: { functionId: 'microquant/basics/one' } }, 4: { widget: {} } },
    arcs: [arc(1, '', 2, 'x'), arc(2, '', 4, '')],
  },
  inputPanel: { inputWidgets: [{ widget: { id: 1, widgetSubtype: 'Float Input', label: 'X' } }] },
  tabs: [{ name: 'Main', outputPanels: [{ visualizationWidgets: [{ widget: { id: 4, widgetSubtype: 'Float Output' }, layoutByLayoutmode: { 4: { width: 3, height: 1 } } }] }] }],
  settings: { layoutModes: { report: { orientation: 'LANDSCAPE', size: 'A4' } }, refreshOnInputChange: true },
  defaultValues: { 1: { items: [{ value: v.float(21) }] } },
};

// The same dagboard as the instructions without the engine's filling ask the model to write it: every
// slot of every node, every built-in layout mode, and the "Minimal dagboard"'s defaults
const layout = (width: number) => ({ row: 0, column: 0, width, height: 1, minimumWidth: 0, minimumHeight: 0 });
const FULL = {
  dag: {
    nodes: {
      1: widget({}, { '': t.float }),
      2: fn('double', { x: t.float }, { '': t.float }),
      3: fn('microquant/basics/one', {}, { '': t.float }),
      4: widget({ '': t.float }, {}),
    },
    arcs: SLIM.dag.arcs,
    outputSlotAliases: {},
  },
  subdagboardSelector: [],
  inputPanel: { inputWidgets: SLIM.inputPanel.inputWidgets, mergeInputsWithParent: false },
  tabs: [{
    name: 'Main',
    description: '',
    outputPanels: [{
      title: '',
      description: '',
      collapsible: false,
      visualizationWidgets: [{
        widget: { id: 4, widgetSubtype: 'Float Output' },
        // A Float Output 3 columns wide in mode "4": as wide in proportion on the other grids
        layoutByLayoutmode: { 1: layout(1), 2: layout(2), 3: layout(2), 4: layout(3), 5: layout(4), 6: layout(4) },
      }],
    }],
  }],
  modals: [],
  settings: {
    layoutModes: {
      report: {
        orientation: 'LANDSCAPE', size: 'A4', margins: { top: 0, bottom: 0, left: 0, right: 0 }, header: { left: '', center: '', right: '' }, footer: { left: '', center: '', right: '' },
      },
      customLayouts: [],
    },
    customCss: '',
    refreshOnInputChange: true,
    automaticRefreshTimeout: 0,
    hideRefreshButton: false,
  },
  defaultValues: SLIM.defaultValues,
};

async function withDouble(): Promise<ReturnType<typeof monoserver>> {
  const server = monoserver(new ScriptedEngine([]).factory());
  await run(server.client, 'create_function', { name: 'double', code: DOUBLE_CODE, runtime: 'microquant/pyodide' });
  return server;
}

describe('the dagboard operations, on a dagboard without what the engine fills', () => {
  it('save the dagboard as the one written out in full: its nodes with their bricks\' and widgets\' slots, every layout mode, and the defaults', async () => {
    const { client, store } = await withDouble();
    await expect(run(client, 'save_dagboard', { resource_id: 'Slim', dagboard_json: JSON.stringify(SLIM) })).resolves.toMatchObject({ isError: false });
    await expect(run(client, 'save_dagboard', { resource_id: 'Full', dagboard_json: JSON.stringify(FULL) })).resolves.toMatchObject({ isError: false });
    const stored = async (name: string) => (await store.get(DAGBOARD, name)).object;
    expect(await stored('Slim')).toEqual(await stored('Full'));
    // The stored function node is the brick's, with its stored id, as the model wrote it out before
    expect(await stored('Slim')).toMatchObject({
      dag: { nodes: { 2: { function: { functionId: '_private/double', inputs: [{ name: 'x', spec: { dataType: t.float } }], outputs: [{ spec: { dataType: t.float } }] } } } },
    });
    // and so is what get_dagboard gives back
    const slim = await run(client, 'get_dagboard', { resource_id: 'Slim' });
    expect(slim).toEqual(await run(client, 'get_dagboard', { resource_id: 'Full' }));
    expect(JSON.parse(slim.output)).toMatchObject({ dag: { nodes: { 2: { function: { functionId: 'double' } } } } });
  });

  it('compute the dagboard as the one written out in full, and validate it as valid', async () => {
    const { client } = await withDouble();
    const slim = await run(client, 'compute_dag', { dagboard_json: JSON.stringify(SLIM) });
    const full = await run(client, 'compute_dag', { dagboard_json: JSON.stringify(FULL) });
    expect(slim.isError).toBe(false);
    const results = (output: string) => (JSON.parse(output) as { results: { id?: number }[]; computationUuid?: string }).results.sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
    expect(results(slim.output)).toEqual(results(full.output));
    expect(results(slim.output)).toEqual(expect.arrayContaining([expect.objectContaining({ id: 2, results: { items: [{ value: v.float(42) }] } })]));
    await expect(run(client, 'validate_dagboard', { dagboard_json: JSON.stringify(SLIM) })).resolves.toEqual({ output: '{}', isError: false });
  });

  it("keep the fixture a node gives one input, and fill that input's type and the brick's other slots", async () => {
    const { client, store } = await withDouble();
    const constant = { ...SLIM, dag: { nodes: { 2: { function: { functionId: 'double', inputs: [{ name: 'x', spec: { fixture: v.float(5) } }] } } } }, inputPanel: undefined, tabs: [{ name: 'Main' }], defaultValues: undefined };
    const computed = await run(client, 'compute_dag', { dagboard_json: JSON.stringify(constant) });
    expect(JSON.parse(computed.output)).toMatchObject({ results: [{ id: 2, results: { items: [{ value: v.float(10) }] } }] });
    await run(client, 'save_dagboard', { resource_id: 'Constant', dagboard_json: JSON.stringify(constant) });
    expect((await store.get(DAGBOARD, 'Constant')).object).toMatchObject({
      dag: { nodes: { 2: { function: { inputs: [{ name: 'x', spec: { dataType: t.float, fixture: v.float(5) } }], outputs: [{ spec: { dataType: t.float } }] } } } },
    });
  });

  it("keep the slots a node gives, and report the slot that isn't its brick's; a brick there isn't leaves its node as it is, its arc to a slot it doesn't have reported as before", async () => {
    const { client } = await withDouble();
    // double's input written as y: the node's slots are its own, so it doesn't match its brick
    const misnamed = { ...SLIM, dag: { ...SLIM.dag, nodes: { ...SLIM.dag.nodes, 2: fn('double', { y: t.float }, { '': t.float }) } } };
    // a brick GetFunction doesn't find, whose node then declares no slot
    const missing = { ...SLIM, dag: { ...SLIM.dag, nodes: { ...SLIM.dag.nodes, 2: { function: { functionId: 'nope' } } } } };
    const errors = [
      { code: 'OUT_OF_SYNC', message: expect.stringContaining('the brick has input "x", which the node lacks; the brick has no input "y"') as unknown },
      { code: 'MISSING_INPUT', message: 'Arc with non-existing target slot', details: { slot: '"x"' } },
    ];
    for (const [i, dagboard] of [misnamed, missing].entries()) {
      const validated = await run(client, 'validate_dagboard', { dagboard_json: JSON.stringify(dagboard) });
      expect(JSON.parse(validated.output)).toEqual({ items: { 2: errors[i] } });
      await expect(run(client, 'compute_dag', { dagboard_json: JSON.stringify(dagboard) })).resolves.toEqual({
        output: `compute_dag failed: the dag isn't valid, so nothing was computed; fix its bad nodes: ${validated.output}`, isError: true,
      });
    }
  });
});
