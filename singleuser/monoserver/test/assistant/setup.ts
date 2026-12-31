// The assistant's test setup: the port router with its object store in a fake IndexedDB, and a
// fake runtime host that reads, checks and runs a library brick and a temporary one, called over a
// MessageChannel as backend-worker calls it. Also a fake of Anthropic's Messages API, and ways to
// look for the key in what the monoserver keeps and hands out.

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { fromJson } from '@bufbuild/protobuf';
import { probeUrlCode } from '@microquant/contracts/ai';
import { AI_KEY_METADATA, AI_MODEL_METADATA, AI_VENDOR_METADATA } from '@microquant/contracts/assistant';
import { Client, Code, RpcError, serve, type RpcStatus } from '@microquant/contracts/rpc';
import { FunctionMetadataSchema } from '@microquant/contracts/shared/faasd';
import { ValueMapSchema, type ValueJson } from '@microquant/contracts/shared/wire_types';
import { afterEach, expect } from 'vitest';
import { ThreadStore, type ChatStorage, type EngineFactory } from '../../src/assistant/index.ts';
import type { GitHostsOptions } from '../../src/bundles/git-hosts.ts';
import type { CodeAnalyser } from '../../src/code-import/index.ts';
import type { CodeScanner } from '../../src/code-review/index.ts';
import type { RuntimeHost } from '../../src/hosts/index.ts';
import type { LibraryBrick } from '../../src/registry/index.ts';
import { createRouter, type Router } from '../../src/router.ts';
import { ObjectStore } from '../../src/store/index.ts';
import { arc, brickMeta, fn, t, v, vmJson } from '../engine/builders.ts';
import { FakeHost, hang, libraryBrick, type FakeRun } from '../hosts/fake-host.ts';

export const KEY = 'sk-ant-api03-assistant-test-key-0123456789';
export const PYODIDE = { org: '_root', bucket: 'lib', name: 'pyodide' };
export const ASK = 'mq.ai_chat.AiChatService/AskQuestion';
export const CREATE_THREAD = 'mq.ai_chat.AiChatService/CreateThread';
export const HISTORY = 'mq.ai_chat.AiChatService/GetChatHistory';
export const SUGGEST = 'mq.faasd.FunctionService/SuggestFunctionCode';

/** The metadata backend-worker sends with a keyed call. */
export const keyed = (model = 'claude-test'): Record<string, string> => ({
  [AI_KEY_METADATA]: KEY, [AI_VENDOR_METADATA]: 'anthropic', [AI_MODEL_METADATA]: model, 'mq-org': '_root',
});

/** The library brick that gives 1. */
export const ONE = '_root.lib/basics/one';

/** A dagboard whose DAG gives 1 and doubles it, with _private/double. */
export const DOUBLING = {
  dag: { nodes: { 1: fn(ONE, {}, { '': t.float }), 2: fn('_private/double', { x: t.float }, { '': t.float }) }, arcs: [arc(1, '', 2, 'x')] },
  tabs: [{ name: 'Main' }],
};
export const DOUBLING_ID = 'mq.dagboard.Dagboard/_root/_private/Doubling';
/** DOUBLING as the model writes and reads it, with the refs people see. */
export const SHOWN_DOUBLING = {
  dag: { nodes: { 1: fn('microquant/basics/one', {}, { '': t.float }), 2: fn('double', { x: t.float }, { '': t.float }) }, arcs: [arc(1, '', 2, 'x')] },
  tabs: [{ name: 'Main' }],
};
export const DOUBLE_CODE = 'def handle(x):\n    return 2 * x\n';
/** The same brick, with an example input for x in its input_fixtures. */
export const DOUBLE_FIXTURES_CODE = `${DOUBLE_CODE}\ninput_fixtures = {"x": 21.0}\n`;
/** A brick that reads the sales workbook's Orders table and gives each order's revenue: 20 values, from 5 to 52.5. */
export const REVENUE_CODE = 'def handle():\n    orders = pd.read_csv("data/sales/Orders.csv")\n    return orders["Units"] * orders["Price"]\n';
/** A brick of bridge-core's sample project of two years of orders, which reads them from the workspace's data files. */
export const SALES_HISTORY_CODE = 'def handle():\n    orders = pd.read_csv("data/sales_history/data/orders.csv")\n    return float((orders["Units"] * orders["Price"]).sum())\n';
/** Its total revenue. */
export const SALES_HISTORY_REVENUE = 32895;
/** A brick of bridge-core's CSV sample of regional sales, which reads it from the workspace's data files: each row's revenue. */
export const REGIONAL_REVENUE_CODE = 'def handle():\n    sales = pd.read_csv("data/regional_sales/regional_sales.csv")\n    return sales["Units"] * sales["Price"]\n';
/** Its revenues, row by row: 13 weeks of the North's and the South's. */
export const REGIONAL_REVENUES = Array.from({ length: 13 }, (_, week) => [40 + 2 * week, 30 + 3 * week].map((units) => units * (week < 6 ? 2.5 : 2.75))).flat();

/** A brick that gives a table of 1,000 orders, each one's units, from 1 to 50 and back to 1, and its region. */
export const ORDERS_TABLE_CODE = 'def handle():\n    return orders\n';
/** ORDERS_TABLE_CODE's table, as protojson. */
export const ORDERS_TABLE = {
  dataframe: {
    rowsIndex: { dimensions: [{ size: 1000 }] },
    colsIndex: { dimensions: [{ values: { strings: { items: ['Units', 'Region'] } } }] },
    arrays: [
      { ints: { items: Array.from({ length: 1000 }, (_, i) => String((i % 50) + 1)) } },
      { strings: { items: Array.from({ length: 1000 }, (_, i) => (i % 2 === 0 ? 'South' : 'North')) } },
    ],
  },
};
/** What ORDERS_TABLE's columns hold past their first ten rows: their rows, and the units' sum, min and max. */
export const ORDERS_TABLE_WITHHELD = [
  { at: 'dataframe.arrays[0].ints', rows: 1000, sum: 25_500, min: 1, max: 50 },
  { at: 'dataframe.arrays[1].strings', rows: 1000 },
];
/** A brick that gives ORDERS_TABLE with tax at the rate it takes: the build guide's worked example's revenue. */
export const TAXED_ORDERS_CODE = 'def handle(tax_rate):\n    return orders * (1 + tax_rate)\n';
/** A brick that counts a table's rows. */
export const COUNT_ROWS_CODE = 'def handle(table):\n    return float(len(table))\n';
/** A brick that gives a series of 1,000 values, from 0 to 999. */
export const LONG_SERIES_CODE = 'def handle():\n    return pd.Series(range(1000), dtype=float)\n';

/** A brick that raises on its fixture: its run answers with the error it raised. */
export const RAISING_CODE = 'def handle(x):\n    raise ValueError("x must be positive")\n\ninput_fixtures = {"x": 1.0}\n';
/** The message of RAISING_CODE's error. */
export const RAISED = 'ValueError: x must be positive';
/** A brick that scales x by factor, with a fixture for x alone, so factor takes its default, 10. */
export const SCALE_CODE = 'def handle(x, factor):\n    return factor * x\n\ninput_fixtures = {"x": 4.0}\n';
/** A brick whose run never ends by itself, until its call is cancelled. */
export const HANGING_CODE = 'def handle():\n    while True:\n        pass\n';

/** Records the arguments of every method called on `target`. */
export function recorded<T extends object>(target: T, calls: unknown[][]): T {
  return new Proxy(target, {
    get: (object, property, receiver) => {
      const value: unknown = Reflect.get(object, property, receiver);
      return typeof value === 'function'
        ? (...args: unknown[]) => {
            calls.push([property, ...args]);
            return (value as (...a: unknown[]) => unknown).apply(object, args);
          }
        : value;
    },
  });
}

// Code with no line that starts with `def handle(` fails, as a runtime's syntax check does
const SYNTAX_ERROR = 'SyntaxError at line 1, column 1: invalid syntax';

// Reads `def handle(<names>)` as a runtime host would, each name a float with its fixture from
// `input_fixtures = {"<name>": <number>}` if any, and runs basics.one,
// which gives 1, the code that doubles x, the revenue's, the history's and the regional sales'
const host = (): FakeHost => new FakeHost({
  metadata: (code) => {
    const args = /^def handle\(([^)]*)\)/m.exec(code)?.[1];
    if (args === undefined) {
      throw new RpcError(Code.INTERNAL, SYNTAX_ERROR);
    }
    const fixtures = new Map([...code.matchAll(/"(\w+)": ([\d.]+)/g)].map(([, name, value]) => [name!, Number(value)]));
    return fromJson(FunctionMetadataSchema, {
      inputs: args.split(',').filter(Boolean).map((name) => {
        const fixture = fixtures.get(name.trim());
        return { name: name.trim(), spec: { dataType: t.float, ...(fixture !== undefined && { fixture: v.float(fixture) }) } };
      }),
      outputs: [{ name: '', dataType: t.float }],
    });
  },
  syntax: (code) => {
    if (!/^def handle\(/m.test(code)) {
      throw new RpcError(Code.INTERNAL, SYNTAX_ERROR);
    }
  },
  library: { 'basics.one': () => ({ union: { case: 'outputs', value: floats(1) } }) },
  code: {
    [DOUBLE_CODE]: doubles,
    [DOUBLE_FIXTURES_CODE]: doubles,
    // The URL probe, which answers with the URL it was given, and refuses one with a key
    [probeUrlCode]: (inputs) => {
      const url = inputs?.items[0].value?.union;
      const text = url?.case === 'scalar' && url.value.union.case === 'string' ? url.value.union.value : '';
      return text.includes('apikey=')
        ? { union: { case: 'error', value: { message: 'ValueError: probe_url sends no secrets: give the URL without its apikey parameter' } } }
        : { union: { case: 'outputs', value: fromJson(ValueMapSchema, { items: [{ name: '', value: { scalar: { string: JSON.stringify({ url: text, reached: true }) } } }] }) } };
    },
    [RAISING_CODE]: () => ({ union: { case: 'error', value: { message: RAISED } } }),
    [SCALE_CODE]: (inputs) => {
      const scalar = (name: string) => {
        const value = inputs?.items.find((item) => item.name === name)?.value?.union;
        return value?.case === 'scalar' && value.value.union.case === 'float' ? value.value.union.value : undefined;
      };
      return { union: { case: 'outputs', value: floats((scalar('factor') ?? 10) * (scalar('x') ?? NaN)) } };
    },
    [HANGING_CODE]: hang,
    [SALES_HISTORY_CODE]: () => ({ union: { case: 'outputs', value: floats(SALES_HISTORY_REVENUE) } }),
    [REGIONAL_REVENUE_CODE]: () => ({
      union: {
        case: 'outputs',
        value: fromJson(ValueMapSchema, {
          items: [{ name: '', value: { series: { index: { dimensions: [{ size: REGIONAL_REVENUES.length }] }, values: { doubles: { items: REGIONAL_REVENUES } } } } }],
        }),
      },
    }),
    [ORDERS_TABLE_CODE]: () => ({ union: { case: 'outputs', value: fromJson(ValueMapSchema, { items: [{ name: '', value: ORDERS_TABLE as ValueJson }] }) } }),
    [TAXED_ORDERS_CODE]: () => ({ union: { case: 'outputs', value: fromJson(ValueMapSchema, { items: [{ name: '', value: ORDERS_TABLE as ValueJson }] }) } }),
    [COUNT_ROWS_CODE]: (inputs) => {
      const table = inputs?.items[0]?.value?.union;
      return { union: { case: 'outputs', value: floats(table?.case === 'dataframe' ? Number(table.value.rowsIndex?.dimensions[0]?.size ?? NaN) : NaN) } };
    },
    [LONG_SERIES_CODE]: () => ({
      union: {
        case: 'outputs',
        value: fromJson(ValueMapSchema, {
          items: [{ name: '', value: { series: { index: { dimensions: [{ size: 1000 }] }, values: { doubles: { items: Array.from({ length: 1000 }, (_, i) => i) } } } } }],
        }),
      },
    }),
    [REVENUE_CODE]: () => ({
      union: {
        case: 'outputs',
        value: fromJson(ValueMapSchema, {
          items: [{ name: '', value: { series: { index: { dimensions: [{ size: 20 }] }, values: { doubles: { items: Array.from({ length: 20 }, (_, i) => 2.5 * (2 + i)) } } } } }],
        }),
      },
    }),
  },
});

const floats = (x: number) => fromJson(ValueMapSchema, vmJson({ '': v.float(x) }));

// The code that doubles x
const doubles: FakeRun = (inputs) => {
  const x = inputs?.items[0]?.value?.union;
  return { union: { case: 'outputs', value: floats(x?.case === 'scalar' && x.value.union.case === 'float' ? 2 * x.value.union.value : NaN) } };
};


export interface Monoserver {
  router: Router;
  client: Client;
  store: ObjectStore;
  indexedDB: IDBFactory;
  threads: ThreadStore;
  /** The calls of the runtime host, with their arguments. */
  hostCalls: unknown[][];
}

const open: (() => void)[] = [];
afterEach(() => open.splice(0).forEach((close) => close()));

/**
 * A monoserver whose assistant makes its engines with `engines`, whose conversions read code with
 * `analyser`, and whose reviews scan code with `scanner`. Its library holds `library`, or else one
 * brick, basics' one. Its bricks run on `host`, or else on the fake host above.
 */
export function monoserver(
  engines: EngineFactory,
  { threads = new ThreadStore(), analyser, scanner, git, chatStorage, library = [libraryBrick('basics', 'one', brickMeta({}, { '': t.float }))], runtimeHost = host() }: {
    threads?: ThreadStore; analyser?: CodeAnalyser; scanner?: CodeScanner; git?: GitHostsOptions; chatStorage?: ChatStorage; library?: LibraryBrick[]; runtimeHost?: RuntimeHost;
  } = {},
): Monoserver {
  const indexedDB = new IDBFactory();
  const store = new ObjectStore({ indexedDB, persist: async () => true });
  const hostCalls: unknown[][] = [];
  const router = createRouter({
    store, engines, threads, analyser, scanner, git, ...(chatStorage !== undefined && { chatStorage }), library,
    hosts: new Map([['_root.lib/pyodide', recorded<RuntimeHost>(runtimeHost, hostCalls)]]),
  });
  const { port1, port2 } = new MessageChannel();
  const stop = serve(port2, router);
  const client = new Client(port1);
  open.push(() => {
    client.close();
    stop();
    port1.close();
    port2.close();
    store.close();
  });
  return { router, client, store, indexedDB, threads, hostCalls };
}

/** The status a call failed with. */
export const failure = (call: Promise<unknown>): Promise<RpcStatus> =>
  call.then(
    () => expect.unreachable('the call should have failed'),
    (err: unknown) => {
      expect(err).toBeInstanceOf(RpcError);
      return (err as RpcError).status;
    },
  );

const decoder = new TextDecoder();

/** Anything as text, bytes decoded, to look for the key in. */
export const text = (value: unknown): string =>
  JSON.stringify(value, (_, item: unknown) =>
    typeof item === 'bigint' ? String(item)
    : item instanceof Uint8Array ? decoder.decode(item)
    : item instanceof ArrayBuffer ? decoder.decode(new Uint8Array(item))
    : item instanceof Error ? { name: item.name, message: item.message, stack: item.stack }
    : item) ?? String(value);

/** Every key and value in every database of `indexedDB`, as text. */
export async function indexedDBText(indexedDB: IDBFactory): Promise<string> {
  const contents: unknown[] = [];
  for (const { name } of await indexedDB.databases()) {
    const db = await requested(indexedDB.open(name!));
    for (const storeName of Array.from(db.objectStoreNames)) {
      const store = db.transaction(storeName).objectStore(storeName);
      contents.push({ name, storeName, keys: await requested(store.getAllKeys()), values: await requested(store.getAll()) });
    }
    db.close();
  }
  expect(contents.length).toBeGreaterThan(0);
  return text(contents);
}

const requested = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

type Block = Record<string, unknown>;

/**
 * A fake of Anthropic's Messages API: it answers each request with the next turn's content
 * blocks, or the response a turn gives, and keeps each request.
 */
export class FakeAnthropic {
  readonly requests: { url: string; init: RequestInit; body: Record<string, unknown> }[] = [];
  private readonly turns: (Block[] | (() => Response))[];

  constructor(turns: (Block[] | (() => Response))[]) {
    this.turns = [...turns];
  }

  readonly fetch: typeof fetch = async (input, init = {}) => {
    const url = String(input);
    this.requests.push({ url, init, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    init.signal?.throwIfAborted();
    const turn = this.turns.shift();
    if (turn === undefined) {
      throw new Error('the fake API has no turn left');
    }
    if (typeof turn === 'function') {
      return turn();
    }
    const stopReason = turn.some(({ type }) => type === 'tool_use') ? 'tool_use' : 'end_turn';
    return Response.json({ id: `msg_${this.requests.length}`, type: 'message', role: 'assistant', content: turn, stop_reason: stopReason });
  };
}

/** A content block that calls a tool. */
export const toolUse = (id: string, name: string, input: unknown): Block => ({ type: 'tool_use', id, name, input });
export const textBlock = (text: string): Block => ({ type: 'text', text });
export const thinking = (thought: string): Block => ({ type: 'thinking', thinking: thought, signature: `sig-${thought.length}` });
