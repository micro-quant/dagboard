// build_from_module on Pyodide, with the real analyser in the Pyodide host: bridge-core's sample
// module (common/workers/py/tests/analysis/onefile/sales.py) split there, its bricks created and
// described there, and its dagboard computed there on a sales file in the workspace and saved. Then
// get_dagboard with as_module gives it back as the module the host joins from the dagboard's plan.
// Both run for a call that carries the one_file_build variant, as the endpoint that turned it on
// marks its calls; without it, build_from_module is refused as an operation there isn't.

import { readFileSync } from 'node:fs';
// The store lists objects with the global IDBKeyRange, as a browser has it
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { ONE_FILE_BUILD, RUN_OPERATION, type RunOperationResult } from '@microquant/contracts/mcp-app';
import { Code } from '@microquant/contracts/rpc';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ScriptedEngine } from '../../src/assistant/index.ts';
import { pyodideMonoserver, type PyodideMonoserver } from '../../src/node/pyodide-monoserver.ts';
import { ObjectStore } from '../../src/store/index.ts';

const ONEFILE = new URL('../../../../common/workers/py/tests/analysis/onefile/', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, ONEFILE), 'utf8');
const SALES_CSV = 'date,region,units,price\n2024-01-01,north,5,2\n2024-01-01,south,3,1\n2024-01-02,north,10,3\n';

let store: ObjectStore;
let monoserver: PyodideMonoserver;

beforeAll(async () => {
  store = new ObjectStore({ indexedDB: new IDBFactory(), persist: async () => true });
  monoserver = await pyodideMonoserver({ store, engines: new ScriptedEngine([]).factory(), defaultSources: [] });
  await store.write({ data: [{ path: 'sales/sales.csv', bytes: new TextEncoder().encode(SALES_CSV) }] });
});

afterAll(() => {
  monoserver?.close();
  store?.close();
});

const run = async (name: string, args: Record<string, unknown>, variants?: string[]) =>
  (await monoserver.client.unary(RUN_OPERATION, { name, arguments: args, ...(variants !== undefined && { variants }) })) as RunOperationResult;

describe('build_from_module on Pyodide', () => {
  it("builds bridge-core's sample module, computing its dagboard on the workspace's sales file, and gives it back as its module", async () => {
    const module = read('sales.py');
    await expect(run('build_from_module', { resource_id: 'sales', module, runtime: null, detail: true })).rejects.toMatchObject({ code: Code.INVALID_ARGUMENT });

    const built = await run('build_from_module', { resource_id: 'sales', module, runtime: null, detail: true }, [ONE_FILE_BUILD]);
    expect(built.isError, built.output).toBe(false);
    const answer = JSON.parse(built.output) as { saved: boolean; bricks: { name: string; status: string; line: number }[]; nodes: { id: number; status: string; results?: unknown }[] };
    expect(answer.saved).toBe(true);
    expect(answer.bricks.map(({ name, status, line }) => [name, status, line])).toEqual([
      ['sales', 'created', 18], ['regions', 'created', 24], ['totals', 'created', 30], ['daily', 'created', 37],
    ]);
    expect(answer.nodes.filter(({ status }) => status !== 'computed')).toEqual([]);
    expect(answer.nodes.find(({ id }) => id === 4)?.results).toEqual({
      items: [{ name: 'units', value: { scalar: { float: 18 } } }, { name: 'revenue', value: { scalar: { float: 43 } } }],
    });

    const asModule = await run('get_dagboard', { resource_id: 'sales', with_code: null, as_module: true }, [ONE_FILE_BUILD]);
    expect(asModule.isError, asModule.output).toBe(false);
    expect(JSON.parse(asModule.output)).toMatchObject({ resource_id: 'sales', module: read('sales.joined.py') });
    // Without the variant, as_module is an argument get_dagboard doesn't read
    expect(await run('get_dagboard', { resource_id: 'sales', with_code: null, as_module: true })).toEqual(await run('get_dagboard', { resource_id: 'sales' }));
  });
});
