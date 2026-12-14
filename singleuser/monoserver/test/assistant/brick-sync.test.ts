// validate_dagboard, compute_dag and save_dagboard check a dagboard's function nodes against their
// bricks as the editor does when the dagboard opens (outOfSyncNodes): validate_dagboard reports a
// node whose slots don't match its brick's, and compute_dag and save_dagboard refuse it, so a
// dagboard the assistant saves opens with no node out of sync.

import { fromJson, type JsonValue } from '@bufbuild/protobuf';
import { RUN_OPERATION } from '@microquant/contracts/mcp-app';
import { DAGSchema, type DAGJson, type NodeJson } from '@microquant/contracts/shared/dag';
import { FunctionMetadataSchema, type FunctionMetadata, type FunctionMetadataJson } from '@microquant/contracts/shared/faasd';
import { dagFunctionNodes, outOfSyncNodes } from '@microquant/model/dashboards/utils/brick-api';
import { describe, expect, it } from 'vitest';
import { ScriptedEngine } from '../../src/assistant/index.ts';
import { toGatewayJson } from '../../src/protojson.ts';
import { arc, brickMeta, fn, t, v } from '../engine/builders.ts';
import { libraryBrick } from '../hosts/fake-host.ts';
import { DOUBLE_CODE, monoserver } from './setup.ts';

type Client = ReturnType<typeof monoserver>['client'];
const run = async (client: Client, name: string, args: Record<string, unknown>) =>
  (await client.unary(RUN_OPERATION, { name, arguments: args })) as { output: string; isError: boolean };

const DAGBOARD = 'mq.dagboard.Dagboard';

// A library brick that gives a pd.Series, whose metadata gives the series no value type, as
// bridge-core describes a `-> pd.Series` brick
const SERIES_META = brickMeta({}, { '': { series: {} } });
const ONE_META = brickMeta({}, { '': t.float });
// A brick of two floats, x and y, which the fake runtime host describes from its code
const ADD_CODE = 'def handle(x, y):\n    return x + y\n';

async function server(): Promise<ReturnType<typeof monoserver>> {
  const mono = monoserver(new ScriptedEngine([]).factory(), {
    library: [libraryBrick('basics', 'one', ONE_META), libraryBrick('basics', 'series', SERIES_META)],
  });
  await run(mono.client, 'create_function', { name: 'double', code: DOUBLE_CODE, runtime: 'microquant/pyodide' });
  await run(mono.client, 'create_function', { name: 'add', code: ADD_CODE, runtime: 'microquant/pyodide' });
  return mono;
}

// A dagboard of the series brick's node, with its output as `output`
const seriesDagboard = (output: Record<string, unknown>) => ({
  dag: { nodes: { 2: { function: { functionId: 'microquant/basics/series', outputs: [{ name: '', ...output }] } } } },
  tabs: [{ name: 'Main' }],
});
// The series' output typed as a series of FLOAT, which its brick doesn't say
const RETYPED = seriesDagboard({ spec: { dataType: { series: { values: 'FLOAT' } } } });

// The nodes outOfSyncNodes finds out of sync, by id, in the API gateway's JSON as the editor reads
// them, for a DAG of the bricks' stored ids
function editorsOutOfSync(dag: DAGJson, bricks: Record<string, FunctionMetadata>): string[] {
  const nodes = dagFunctionNodes(toGatewayJson(DAGSchema, fromJson(DAGSchema, dag as JsonValue)) as DAGJson);
  const metadata = Object.fromEntries(Object.entries(bricks).map(([id, brick]) => [id, toGatewayJson(FunctionMetadataSchema, brick) as FunctionMetadataJson]));
  return Object.keys(outOfSyncNodes(nodes, metadata));
}

describe('the dagboard operations, on a function node whose slots differ from its brick\'s', () => {
  it('refuse to save a series output typed as a series of FLOAT on a brick whose series has no value type, naming the node, the slot and the brick\'s type', async () => {
    const { client, store } = await server();
    const saved = await run(client, 'save_dagboard', { resource_id: 'Series', dagboard_json: JSON.stringify(RETYPED) });
    expect(saved.isError).toBe(true);
    expect(saved.output).toContain('dagboard validation failed; fix the validation errors before saving');
    const { items } = JSON.parse(saved.output.slice(saved.output.indexOf('{'))) as { items: Record<string, { code: string; message: string }> };
    expect(Object.keys(items)).toEqual(['2']);
    expect(items[2]!.code).toBe('OUT_OF_SYNC');
    expect(items[2]!.message).toContain('node 2\'s slots don\'t match its brick\'s: output "" has the data type {"series":{"values":"FLOAT"}}, and the brick\'s is {"series":{}}');
    expect(items[2]!.message).toContain('Leave out its slots\' dataType and defaultValue, and the engine takes the brick\'s');
    await expect(store.get(DAGBOARD, 'Series')).rejects.toThrow();
  });

  it('save the dagboard with the output\'s data type left out, which the editor then finds in sync with its brick', async () => {
    const { client, store } = await server();
    await expect(run(client, 'save_dagboard', { resource_id: 'Series', dagboard_json: JSON.stringify(seriesDagboard({})) })).resolves.toMatchObject({ isError: false });
    const { dag } = (await store.get(DAGBOARD, 'Series')).object as { dag: DAGJson };
    expect(dag.nodes?.[2]?.function).toMatchObject({ functionId: '_root.lib/basics/series', outputs: [{ spec: { dataType: { series: {} } } }] });
    expect(editorsOutOfSync(dag, { '_root.lib/basics/series': SERIES_META })).toEqual([]);
  });

  it('refuse to compute the dagboard with the same message as the save, and report the node among validate_dagboard\'s bad nodes', async () => {
    const { client } = await server();
    const dagboard_json = JSON.stringify(RETYPED);
    const validated = await run(client, 'validate_dagboard', { dagboard_json });
    expect(JSON.parse(validated.output)).toEqual({ items: { 2: { code: 'OUT_OF_SYNC', message: expect.stringContaining('output ""') as unknown } } });
    await expect(run(client, 'compute_dag', { dagboard_json })).resolves.toEqual({
      output: `compute_dag failed: the dag isn't valid, so nothing was computed; fix its bad nodes: ${validated.output}`, isError: true,
    });
    await expect(run(client, 'save_dagboard', { resource_id: 'Series', dagboard_json })).resolves.toEqual({
      output: `save_dagboard failed: dagboard validation failed; fix the validation errors before saving: ${validated.output}`, isError: true,
    });
  });

  it('report the nodes the editor finds out of sync, with its kinds: an input renamed, one the brick added, one it doesn\'t have, one moved and a default changed', async () => {
    const { client } = await server();
    // The DAG as the model writes it, with the refs people see, and as it's stored
    const nodes: Record<string, { node: NodeJson; text?: string }> = {
      // add's y written as z
      1: { node: fn('add', { x: t.float, z: t.float }, { '': t.float }), text: 'the brick has input "y", which the node lacks; the brick has no input "z"' },
      // add's y left out, with x's data type given, so the engine fills nothing
      2: { node: fn('add', { x: t.float }, { '': t.float }), text: 'the brick has input "y", which the node lacks' },
      // double with an input it doesn't have
      3: { node: fn('double', { x: t.float, w: t.float }, { '': t.float }), text: 'the brick has no input "w"' },
      // add's inputs out of order
      4: { node: fn('add', { y: t.float, x: t.float }, { '': t.float }), text: 'input "x" isn\'t in the brick\'s order; input "y" isn\'t in the brick\'s order' },
      // double's x with a default its brick doesn't give
      5: { node: fn('double', { x: { type: t.float, default: v.float(3) } }, { '': t.float }), text: 'input "x" has the defaultValue {"scalar":{"float":3}}, and the brick\'s is none' },
      // a node in sync, with all its slots
      6: { node: fn('double', { x: t.float }, { '': t.float }) },
    };
    const dagboard = { dag: { nodes: Object.fromEntries(Object.entries(nodes).map(([id, { node }]) => [id, node])) }, tabs: [{ name: 'Main' }] };
    const validated = JSON.parse((await run(client, 'validate_dagboard', { dagboard_json: JSON.stringify(dagboard) })).output) as { items: Record<string, { code: string; message: string }> };
    expect(Object.keys(validated.items)).toEqual(['1', '2', '3', '4', '5']);
    for (const [id, { text }] of Object.entries(nodes)) {
      if (text !== undefined) expect(validated.items[id]).toEqual({ code: 'OUT_OF_SYNC', message: expect.stringContaining(`node ${id}'s slots don't match its brick's: ${text}.`) as unknown });
    }
    // The nodes the editor finds out of sync, for the same nodes and the bricks' metadata
    const stored = (id: string) => id.replace(/^(add|double)$/, '_private/$1');
    const storedDag = { nodes: Object.fromEntries(Object.entries(dagboard.dag.nodes).map(([id, node]) => [id, { function: { ...node.function, functionId: stored(node.function!.functionId!) } }])) };
    const bricks = {
      '_private/add': brickMeta({ x: t.float, y: t.float }, { '': t.float }),
      '_private/double': brickMeta({ x: t.float }, { '': t.float }),
    };
    expect(editorsOutOfSync(storedDag, bricks)).toEqual(Object.keys(validated.items));
    await expect(run(client, 'compute_dag', { dagboard_json: JSON.stringify(dagboard) })).resolves.toMatchObject({ isError: true });
  });

  it('validate, compute and save as before a dagboard whose nodes match their bricks, or leave their slots out for the engine to fill', async () => {
    const { client } = await server();
    const dagboard = {
      dag: {
        nodes: { 1: fn('microquant/basics/one', {}, { '': t.float }), 2: fn('double', { x: t.float }, { '': t.float }), 3: { function: { functionId: 'double' } }, 4: { function: { functionId: 'microquant/basics/series' } } },
        arcs: [arc(1, '', 2, 'x'), arc(2, '', 3, 'x')],
      },
      tabs: [{ name: 'Main' }],
    };
    const dagboard_json = JSON.stringify(dagboard);
    await expect(run(client, 'validate_dagboard', { dagboard_json })).resolves.toEqual({ output: '{}', isError: false });
    await expect(run(client, 'save_dagboard', { resource_id: 'Matching', dagboard_json })).resolves.toMatchObject({ isError: false });
  });
});
