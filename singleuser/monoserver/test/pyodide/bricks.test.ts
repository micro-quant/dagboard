// Bricks on Pyodide through the router, as the app runs them: a dagboard mixing a
// library brick and a temporary one, a looping brick that its node's timeout interrupts, after
// which the same worker runs the next brick, the workspace's data files the bricks name,
// code that isn't saved, and call_function through the assistant's scripted engine. One Pyodide host runs every brick,
// in order. It also scans code from outside the workspace, against the lock of the host's assets
// and the app's libraries.

import { IDBFactory } from 'fake-indexeddb';
import { SCAN_FILES, type CodeScan } from '@microquant/contracts/code-review';
import type { DagResultsJson } from '@microquant/contracts/shared/dag';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { calls, says, ScriptedEngine, type EnginePart } from '../../src/assistant/index.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { ASK, CREATE_THREAD, keyed } from '../assistant/setup.ts';
import { arc, fn, t, v } from '../engine/builders.ts';
import { pyodideMonoserver, type PyodideMonoserver } from '../../src/node/pyodide-monoserver.ts';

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

const save = (name: string, code: string) => monoserver.client.unary('mq.faasd.FunctionService/SaveTmpFunction', {
  functionCode: { functionId: `_private/${name}`, code, runtimeEnvId: { org: '_root', bucket: 'lib', name: 'pyodide' } },
});

// Each node's first output, or its error
const compute = async (dag: object) => {
  const { results } = (await monoserver.client.unary('mq.dag.DagService/Compute', { dag })) as DagResultsJson;
  return Object.fromEntries((results ?? []).map((r) => [r.id, r.error?.message ?? r.results?.items?.[0]?.value?.scalar]));
};

describe('bricks on Pyodide', () => {
  it('compute a dagboard with a library brick and a temporary one', async () => {
    await save('double', 'def handle(x: float) -> float:\n    return 2 * x\n');
    const dag = {
      nodes: {
        1: fn('_root.lib/examples/math.square', { x: { type: t.float, fixture: v.float(3) } }, { '': t.float }),
        2: fn('_private/double', { x: t.float }, { '': t.float }),
      },
      arcs: [arc(1, '', 2, 'x')],
    };
    expect(await compute(dag)).toEqual({ 1: { float: 9 }, 2: { float: 18 } });
  });

  it("interrupt a looping brick at its node's timeout, and run the next brick in the same worker", async () => {
    await save('mark', 'import builtins\n\n\ndef handle(x: float) -> str:\n    builtins.marked = "before"\n    return builtins.marked\n');
    await save('loop', 'def handle(x: float) -> str:\n    while True:\n        pass\n');
    await save('marked', 'import builtins\n\n\ndef handle(x: float) -> str:\n    return getattr(builtins, "marked", "a new worker")\n');
    // A node with a fixture, since an island without one isn't computed
    const brick = (name: string, timeoutMilliseconds = 0) => ({ nodes: { 1: { function: {
      ...fn(`_private/${name}`, { x: { type: t.float, fixture: v.float(1) } }, { '': t.str }).function, timeoutMilliseconds,
    } } }, arcs: [] });

    expect(await compute(brick('mark'))).toEqual({ 1: { string: 'before' } });
    const started = Date.now();
    expect(await compute(brick('loop', 1_000))).toEqual({ 1: 'timed out after 1000 ms' });
    // The pool's grace is 1 s, and a new worker would take seconds to start
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(await compute(brick('marked'))).toEqual({ 1: { string: 'before' } });
  });

  it("read the workspace's data files that their code or their inputs name, and no others", async () => {
    const encode = (text: string) => new TextEncoder().encode(text);
    await store.write({ data: [{ path: 'sales/Orders.csv', bytes: encode('region,units\nNorth,3\nSouth,4\n') }, { path: 'secret.csv', bytes: encode('x\n') }] });
    await save('units', [
      'import csv', '', '', 'def handle(x: float) -> float:', '    with open("data/sales/Orders.csv") as f:',
      '        return x * sum(int(row["units"]) for row in csv.DictReader(f))', '',
    ].join('\n'));
    await save('listed', 'import os\n\n\ndef handle(path: str) -> str:\n    with open(path) as f:\n        return ",".join(os.listdir("data")) + ":" + f.read().strip()\n');
    const dag = {
      nodes: {
        1: fn('_private/units', { x: { type: t.float, fixture: v.float(2) } }, { '': t.float }),
        2: fn('_private/listed', { path: { type: t.str, fixture: v.str('data/secret.csv') } }, { '': t.str }),
      },
      arcs: [],
    };
    expect(await compute(dag)).toEqual({ 1: { float: 14 }, 2: { string: 'secret.csv:x' } });
    // Again, in a worker that holds the files of the brick it ran last
    expect(await compute(dag)).toEqual({ 1: { float: 14 }, 2: { string: 'secret.csv:x' } });
  });

  it("describe and run code that isn't saved, such as an edit of a library brick that imports its package's other modules", async () => {
    const runtimeEnvId = { org: '_root', bucket: 'lib', name: 'pyodide' };
    const functionId = '_root.lib/examples/stats.zscore';
    const code = [
      'from examples.stats.series_helpers import column_key', '', '', 'def handle(name: str) -> float:', "    '''How many parts the name has.'''",
      "    return float(len(column_key(tuple(name.split('.')))))", '',
    ].join('\n');
    await expect(monoserver.client.unary('mq.faasd.FunctionService/DescribeCode', { runtimeEnvId, functionId, code })).resolves.toMatchObject({
      inputs: [{ name: 'name', spec: { dataType: { scalar: 'STRING' } } }], outputs: [{ name: '', dataType: { scalar: 'FLOAT' } }],
      doc: 'How many parts the name has.', runtimeEnvId,
    });
    const inputs = { items: [{ name: 'name', value: { scalar: { string: 'AAPL.close' } } }] };
    await expect(monoserver.client.unary('mq.faasd.FunctionService/ComputeCode', { runtimeEnvId, functionId, code, inputs })).resolves.toMatchObject({
      functionId, outputs: { items: [{ name: '', value: { scalar: { float: 2 } } }] },
    });
    // The library brick is as it was
    await expect(monoserver.client.unary('mq.faasd.FunctionService/GetFunction', { functionId })).resolves.not.toMatchObject({ code });
  });

  it("run call_function's brick for the assistant", async () => {
    engine.add(
      calls(['call_function', { function_id: 'microquant/examples/math.square', inputs_json: JSON.stringify({ items: [{ name: 'x', value: { scalar: { float: 12 } } }] }) }]),
      says('12 squared is 144.'),
    );
    const { thread } = (await monoserver.client.unary(CREATE_THREAD, { initialMessage: '' })) as { thread: { id: string } };
    await expect(monoserver.client.unary(ASK, { threadId: thread.id, question: 'What is 12 squared?' }, { metadata: keyed() }))
      .resolves.toMatchObject({ response: { content: '12 squared is 144.' } });
    const [result] = (engine.requests.at(-1)?.messages.at(-1)?.parts ?? []) as Extract<EnginePart, { type: 'tool_result' }>[];
    expect(result).toMatchObject({ type: 'tool_result', isError: false });
    // The model names the brick as people see it
    expect(JSON.parse(result.output)).toMatchObject({ functionId: 'microquant/examples/math.square', outputs: { items: [{ value: { scalar: { float: 144 } } }] } });
  });

  it("scans code from outside against the assets' lock, the app's libraries, which the default sources hold, and the files' own modules", async () => {
    const code = 'import pandas as pd\nimport yfinance\nfrom examples import math\nfrom brickutils import casts\nfrom prices import clean\n\n\ndef handle(x: float) -> float:\n    return x\n';
    const scan = (await monoserver.client.unary(SCAN_FILES, {
      files: [{ path: 'prices/load.py', text: code }, { path: 'prices/clean.py', text: 'def handle(x):\n    return x\n' }],
    })) as CodeScan;
    expect(scan.files.map(({ file, findings }) => [file, findings.map(({ rule, name, line }) => [rule, name, line])])).toEqual([
      ['prices/clean.py', []],
      ['prices/load.py', [['unlisted-import', 'yfinance', 2]]],
    ]);
  });
});
