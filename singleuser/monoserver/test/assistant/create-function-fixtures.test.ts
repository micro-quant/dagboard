// create_function over MCP, as the app in an AI client's frame runs it: it creates the brick, then
// runs it on its input_fixtures as call_function would, as the app's own conversion does, and the
// answer carries the run, summarised as call_function's answer is. A run that fails doesn't fail
// the create, an input with no fixture takes its default, a refused create runs nothing, and a
// cancelled call stops the run. create_functions gives each brick it created the same run.

import { RUN_OPERATION } from '@microquant/contracts/mcp-app';
import { Code, RpcError } from '@microquant/contracts/rpc';
import { describe, expect, it } from 'vitest';
import { ScriptedEngine } from '../../src/assistant/index.ts';
import {
  DOUBLE_CODE, DOUBLE_FIXTURES_CODE, HANGING_CODE, monoserver, ORDERS_TABLE_CODE, ORDERS_TABLE_WITHHELD, RAISED, RAISING_CODE, SCALE_CODE,
} from './setup.ts';

type Result = { output: string; isError: boolean; made?: { type: string; id: string } };

const RUNTIME = 'microquant/pyodide';
// Code that no fake brick runs, so its run fails
const UNKNOWN_CODE = 'def handle(x):\n    return x - 1\n\ninput_fixtures = {"x": 3.0}\n';

function workspace() {
  const server = monoserver(new ScriptedEngine([]).factory());
  const run = async (name: string, args: Record<string, unknown>, signal?: AbortSignal) =>
    (await server.client.unary(RUN_OPERATION, { name, arguments: args }, { signal })) as Result;
  const create = (name: string, code: string, runtime = RUNTIME) => run('create_function', { name, code, runtime });
  // The brick's runs on the runtime host
  const runs = () => server.hostCalls.filter(([method]) => method === 'computeTmpFn');
  return { ...server, run, create, runs };
}

const floatIn = (name: string, float: number) => ({ name, value: { scalar: { float } } });

describe('create_function over MCP', () => {
  it("answers with the brick's run on its fixtures, as call_function answers it with them as its inputs", async () => {
    const { run, create } = workspace();
    const created = await create('double', DOUBLE_FIXTURES_CODE);
    expect(created.isError).toBe(false);
    expect(created.made).toEqual({ type: 'create_function', id: '_private/double' });
    const answer = JSON.parse(created.output) as Record<string, unknown>;
    expect(Object.keys(answer)).toEqual(['status', 'function_id', 'fixtures_run']);
    expect(answer).toMatchObject({ status: 'created', function_id: 'double' });

    const called = await run('call_function', { function_id: 'double', inputs_json: JSON.stringify({ items: [floatIn('x', 21)] }) });
    expect(called.isError).toBe(false);
    expect(answer.fixtures_run).toEqual(JSON.parse(called.output));
    // The fixture of x, 21, doubled
    expect(answer.fixtures_run).toEqual({ functionId: 'double', outputs: { items: [{ value: { scalar: { float: 42 } } }] } });
  });

  it("creates a brick that raises on its fixtures, and answers with the error it raised, as call_function's", async () => {
    const { run, create } = workspace();
    const created = await create('raises', RAISING_CODE);
    expect(created).toMatchObject({ isError: false, made: { type: 'create_function', id: '_private/raises' } });
    const answer = JSON.parse(created.output) as Record<string, unknown>;
    expect(answer).toMatchObject({ status: 'created', function_id: 'raises', fixtures_run: { functionId: 'raises', error: { message: RAISED } } });
    const called = await run('call_function', { function_id: 'raises', inputs_json: JSON.stringify({ items: [floatIn('x', 1)] }) });
    expect(answer.fixtures_run).toEqual(JSON.parse(called.output));
  });

  it("creates a brick that can't run on its fixtures, and says why in fixtures_run_failed, with no error", async () => {
    const { run, create } = workspace();
    const created = await create('minus_one', UNKNOWN_CODE);
    expect(created).toMatchObject({ isError: false, made: { type: 'create_function', id: '_private/minus_one' } });
    expect(JSON.parse(created.output)).toEqual({
      status: 'created', function_id: 'minus_one', fixtures_run_failed: expect.stringMatching(/^it couldn't run on its fixtures: .*no fake brick has the code/),
    });
    // The brick exists, so creating it again is refused
    await expect(run('get_function', { function_id: 'minus_one' })).resolves.toMatchObject({ isError: false });
    await expect(create('minus_one', UNKNOWN_CODE)).resolves.toMatchObject({ isError: true, output: expect.stringContaining('already exists') });
  });

  it('runs an input with no fixture on its default, sending only the fixtures there are', async () => {
    const { create, runs } = workspace();
    const answer = JSON.parse((await create('scale', SCALE_CODE)).output) as Record<string, unknown>;
    // x's fixture, 4, by factor's default, 10
    expect(answer.fixtures_run).toEqual({ functionId: 'scale', outputs: { items: [{ value: { scalar: { float: 40 } } }] } });
    const [[, request]] = runs() as [string, { inputs: { items: { name: string }[] } }][];
    expect(request!.inputs.items.map(({ name }) => name)).toEqual(['x']);
    // A brick with no fixtures at all runs on no inputs
    const doubled = JSON.parse((await create('double', DOUBLE_CODE)).output) as { fixtures_run_failed?: string; fixtures_run?: unknown };
    expect(runs()).toHaveLength(2);
    expect((runs()[1]![1] as { inputs?: { items: unknown[] } }).inputs?.items ?? []).toEqual([]);
    expect(doubled.fixtures_run ?? doubled.fixtures_run_failed).toBeDefined();
  });

  it("summarises a large result exactly as call_function's answer, so the run is no larger than that answer", async () => {
    const { run, create } = workspace();
    const created = await create('orders', ORDERS_TABLE_CODE);
    const answer = JSON.parse(created.output) as { fixtures_run: { withheld: unknown; outputs: { items: { value: { dataframe: { arrays: Record<string, { items: unknown[] }>[] } } }[] } } };
    expect(answer.fixtures_run.withheld).toEqual(ORDERS_TABLE_WITHHELD.map(({ at, ...rest }) => ({ at: `outputs.items[0].value.${at}`, ...rest })));
    // Each column to its first ten rows
    expect(answer.fixtures_run.outputs.items[0]!.value.dataframe.arrays.map((array) => Object.values(array)[0]!.items.length)).toEqual([10, 10]);
    const called = await run('call_function', { function_id: 'orders', inputs_json: JSON.stringify({ items: [] }) });
    expect(JSON.stringify(answer.fixtures_run)).toBe(called.output);
    expect(created.output).toBe(`{"status":"created","function_id":"orders","fixtures_run":${called.output}}`);
  });

  it('refuses a taken name, bad code and a bad runtime as before, and runs nothing', async () => {
    const { create, runs, hostCalls } = workspace();
    await create('double', DOUBLE_FIXTURES_CODE);
    const before = hostCalls.length;
    await expect(create('double', DOUBLE_FIXTURES_CODE)).resolves.toEqual({
      output: 'create_function failed: failed to save function: could not save function to Object Store: Object with id `double` already exists', isError: true,
    });
    await expect(create('broken', 'x = (\n')).resolves.toEqual({ output: 'create_function failed: failed to save function: SyntaxError at line 1, column 1: invalid syntax', isError: true });
    await expect(create('elsewhere', DOUBLE_FIXTURES_CODE, 'microquant')).resolves.toEqual({
      output: 'create_function failed: failed to save function: no runtime host runs _root._private/microquant', isError: true,
    });
    expect(runs()).toHaveLength(1);
    expect(hostCalls.slice(before).filter(([method]) => method !== 'extractTmpFnMetadata' && method !== 'validateSyntax')).toEqual([]);
  });

  it('stops the run when the call is cancelled, and keeps the brick', async () => {
    const { run, create, runs } = workspace();
    const controller = new AbortController();
    const creating = run('create_function', { name: 'forever', code: HANGING_CODE, runtime: RUNTIME }, controller.signal);
    await expect.poll(() => runs().length).toBe(1);
    controller.abort(new RpcError(Code.CANCELLED, 'cancelled'));
    await expect(creating).rejects.toMatchObject({ code: Code.CANCELLED });
    await expect(run('get_function', { function_id: 'forever' })).resolves.toMatchObject({ isError: false });
    await expect(create('forever', HANGING_CODE)).resolves.toMatchObject({ isError: true });
  });
});

describe('create_functions over MCP', () => {
  it('gives each brick it created its run on its fixtures, as create_function does', async () => {
    const { run, create } = workspace();
    await create('taken', DOUBLE_FIXTURES_CODE);
    const result = await run('create_functions', {
      bricks: [
        { name: 'double', code: DOUBLE_FIXTURES_CODE, runtime: RUNTIME },
        { name: 'minus_one', code: UNKNOWN_CODE, runtime: RUNTIME },
        { name: 'taken', code: DOUBLE_FIXTURES_CODE, runtime: RUNTIME },
      ],
    });
    expect(result.isError).toBe(true);
    const { results } = JSON.parse(result.output) as { results: Record<string, unknown>[] };
    expect(results).toEqual([
      { name: 'double', status: 'created', function_id: 'double', fixtures_run: { functionId: 'double', outputs: { items: [{ value: { scalar: { float: 42 } } }] } } },
      { name: 'minus_one', status: 'created', function_id: 'minus_one', fixtures_run_failed: expect.stringMatching(/^it couldn't run on its fixtures: /) },
      { name: 'taken', status: 'failed', error: expect.stringContaining('already exists') },
    ]);
  });
});
