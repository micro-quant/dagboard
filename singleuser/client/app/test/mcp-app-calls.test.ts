// The tool calls in an AI client's frame. The call: its operation, from the endpoint's
// answer or the client's tool, and its id, refusing a failed answer or an unknown tool. The calls
// ran, kept in storage up to a cap. What the model gets, cut to its limit, and what starts its next
// turn; what a write changes; and the page of what a call ran on. The runner, against fake
// operations and a fake client: a read runs and tells the model, a write waits for the user, who
// can decline it, a replayed call doesn't run again unless the user asks, a client that refuses
// what the app tells it, and the app's own tools. Then an import: start_import waits for
// the user's pick, or takes the model's text, confirming its data files, and the import's
// operations send the files it kept, and the others run as they would with no import.
// And create_widget, which waits for the user, opens no page, and names what it made.
// A call that ran in the user's own tab, through the local server's relay, runs nothing in the
// frame; and the tab runs the calls the relay passes it: a read at once, a write, or what
// the relay asks to confirm, once the user confirms it, and one the relay stops drops its prompt.
// Where the frame can't run bricks, the runner runs nothing, and the model, the frame and
// the app's own tools give the link that opens the call in the app.
import { Code, errorResponse } from '@microquant/api-core';
import type { Operation } from '@microquant/contracts/ai';
import type { ImportFile } from '@microquant/contracts/code-import';
import { APP_OPERATIONS, appOperation, type RunOperationResult } from '@microquant/contracts/mcp-app';
import { describe, expect, it, vi } from 'vitest';
import type { CallToolResult, HostBridge, HostContext } from '../src/mcp-app/bridge.ts';
import {
  APP_TOOLS, appLink, cantRunContext, declinedContext, doneSummary, followUp, MODEL_CONTEXT_LIMIT, NotACall, pageOf, ranCalls, ranContext, toolCallOf, writeSummary, type ToolCall,
} from '../src/mcp-app/calls.ts';
import { keptFiles, type KeptFiles } from '../src/mcp-app/import-files.ts';
import { createCalls, KEPT_CALLS, type CallEntry } from '../src/mcp-app/runner.ts';

const operation = (name: string): Operation<string> => appOperation(name)!;
const call = (name: string, args: Record<string, unknown> = {}, id?: string): ToolCall => ({
  operation: operation(name), arguments: args, ...(id !== undefined && { id }),
});
const answered = (structuredContent?: Record<string, unknown>, isError = false): CallToolResult => ({
  content: [{ type: 'text', text: 'Runs in the frame.' }], ...(structuredContent !== undefined && { structuredContent }), isError,
});

describe('the call', () => {
  const context: HostContext = { toolInfo: { id: 7, tool: { name: 'list_dagboards' } } };

  it("is the operation and call the endpoint's answer names, else the client's tool and id", () => {
    expect(toolCallOf({ dagboard_json: '{}' }, answered({ operation: 'compute_dag', call: 'c1' }), context)).toEqual({
      operation: operation('compute_dag'), arguments: { dagboard_json: '{}' }, id: 'call:c1',
    });
    expect(toolCallOf({}, answered(), context)).toEqual({ operation: operation('list_dagboards'), arguments: {}, id: 'client:7' });
    expect(toolCallOf({}, answered({ operation: 'get_dagboard' }), {})).toEqual({ operation: operation('get_dagboard'), arguments: {} });
  });

  it("says when the call ran in the user's tab, through the local server's relay, even if it failed there", () => {
    const ran = { operation: 'list_dagboards', call: 'c2', ranInTab: true, output: '[]' };
    expect(toolCallOf({}, answered(ran), context)).toEqual({ operation: operation('list_dagboards'), arguments: {}, id: 'call:c2', ranInTab: true });
    expect(toolCallOf({}, answered(ran, true), context)).toMatchObject({ ranInTab: true });
    expect(toolCallOf({}, answered({ ...ran, ranInTab: false }), context)).not.toHaveProperty('ranInTab');
  });

  it("isn't one when the answer failed or names no tool of the app's", () => {
    expect(() => toolCallOf({}, answered(undefined, true), context)).toThrow(new NotACall('Runs in the frame.'));
    expect(() => toolCallOf({}, { content: [], isError: true }, context)).toThrow("dagboard.ai's endpoint refused the call.");
    expect(() => toolCallOf({}, answered(), {})).toThrow("didn't say which of dagboard.ai's tools");
    expect(() => toolCallOf({}, answered({ operation: 'drop_tables' }), context)).toThrow('dagboard.ai has no tool drop_tables.');
  });

  it("lists the app's tools as the operations, the import's and create_widgets', read-only unless they write, or put data files in the workspace", () => {
    expect(APP_TOOLS.map(({ name }) => name)).toEqual(APP_OPERATIONS.map(({ name }) => name));
    expect(APP_TOOLS.find(({ name }) => name === 'create_widget')!.annotations).toEqual({ readOnlyHint: false });
    expect(APP_TOOLS.find(({ name }) => name === 'get_widget')!.annotations).toEqual({ readOnlyHint: true });
    expect(APP_TOOLS.find(({ name }) => name === 'start_import')!.annotations).toEqual({ readOnlyHint: false });
    expect(APP_TOOLS.find(({ name }) => name === 'read_sheet')!.annotations).toEqual({ readOnlyHint: true });
    expect(APP_TOOLS.find(({ name }) => name === 'import_bundle')!.annotations).toEqual({ readOnlyHint: false });
    expect(APP_TOOLS.find(({ name }) => name === 'save_dagboard')!.annotations).toEqual({ readOnlyHint: false });
    expect(APP_TOOLS.find(({ name }) => name === 'compute_dag')).toMatchObject({ title: 'Compute a dagboard', annotations: { readOnlyHint: true } });
  });
});

describe('the calls ran', () => {
  const memory = () => {
    const items = new Map<string, string>();
    return { items, getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value) };
  };

  it('keeps the latest 500 ids', () => {
    const storage = memory();
    const ran = ranCalls(storage);
    for (let n = 0; n < 501; n++) {
      ran.add(`call:${n}`);
    }
    ran.add('call:1');
    expect(ran.has('call:0')).toBe(false);
    expect(ran.has('call:500')).toBe(true);
    expect(ranCalls(storage).has('call:1')).toBe(true);
    const kept = JSON.parse(storage.items.get('mcp-app.ran-calls')!) as string[];
    expect(kept).toHaveLength(500);
    expect(kept.at(-1)).toBe('call:1');
  });

  it('reads what it can, keeps what it had when storage refuses, and has none without storage', () => {
    const storage = memory();
    storage.items.set('mcp-app.ran-calls', '{"not": "a list"}');
    expect(ranCalls(storage).has('call:1')).toBe(false);
    storage.items.set('mcp-app.ran-calls', '["call:1", 2]');
    expect(ranCalls(storage).has('call:1')).toBe(true);

    const full = ranCalls({ getItem: () => '["call:1"]', setItem: () => { throw new Error('QuotaExceededError'); } });
    full.add('call:2');
    expect(full.has('call:1')).toBe(true);
    expect(full.has('call:2')).toBe(false);

    const none = ranCalls(undefined);
    none.add('call:1');
    expect(none.has('call:1')).toBe(false);
  });
});

describe('what the model and the user get', () => {
  it("gives the model the output, cut to its limit, or that it failed or the user declined, and starts its turn", () => {
    const compute = call('compute_dag');
    expect(ranContext(compute, { output: '{"nodes":[]}', isError: false })).toBe("dagboard.ai ran compute_dag in the user's browser. Its output:\n{\"nodes\":[]}");
    expect(ranContext(compute, { output: 'no such brick', isError: true })).toBe("dagboard.ai ran compute_dag in the user's browser, and it failed:\nno such brick");
    const long = ranContext(compute, { output: 'x'.repeat(MODEL_CONTEXT_LIMIT + 12), isError: false });
    expect(long.endsWith(`${'x'.repeat(10)}\n… (12 more characters cut)`)).toBe(true);
    // the cut keeps whole characters: an emoji across the limit goes, rather than half of it
    const emoji = ranContext(compute, { output: `${'x'.repeat(MODEL_CONTEXT_LIMIT - 1)}📈 rising`, isError: false });
    expect(emoji).toContain(`${'x'.repeat(10)}\n… (9 more characters cut)`);
    expect(emoji).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(declinedContext(call('save_dagboard'))).toBe("The user declined save_dagboard, so dagboard.ai didn't run it.");

    expect(followUp(compute, 'ran')).toBe('dagboard.ai ran “Compute a dagboard”.');
    expect(followUp(compute, 'failed')).toBe("dagboard.ai's “Compute a dagboard” failed.");
    expect(followUp(call('save_dagboard'), 'declined')).toBe('I declined “Save a dagboard”.');
  });

  it("gives the model and the user the link that opens a call in the app, where the frame can't run it", () => {
    const base = 'https://dagboard.ai/';
    expect(appLink(call('get_dagboard', { resource_id: 'prices' }), base)).toBe('https://dagboard.ai/dagboards/prices');
    expect(appLink(call('call_function', { function_id: 'double' }), 'https://cdn.example/app/1.2/')).toBe('https://cdn.example/app/1.2/bricks/double');
    expect(appLink(call('list_dagboards'), base)).toBe('https://dagboard.ai/dagboards');
    // A dagboard the model hasn't saved, and no call, open the home, where the app's assistant takes the request
    expect(appLink(call('compute_dag', { dagboard_json: '{}' }), base)).toBe(`${base}~`);
    expect(appLink(undefined, base)).toBe(`${base}~`);

    const link = 'https://dagboard.ai/dagboards/prices';
    expect(cantRunContext(call('get_dagboard'), 'this browser runs no WebAssembly', link)).toBe(
      "dagboard.ai can't run get_dagboard in this client's frame, since this browser runs no WebAssembly, so nothing ran. " +
        `Give the user this link, which opens dagboard.ai in their browser, where its assistant can run it: ${link}`,
    );
    expect(followUp(call('get_dagboard'), 'cant-run', link)).toBe(`dagboard.ai can't run “Load a dagboard” here: I'll open ${link} instead.`);
  });

  it('says what a write changes', () => {
    expect(writeSummary(call('save_dagboard', { resource_id: 'mq.dagboard.Dagboard/_root/_private/prices' }))).toBe(
      'Save the dagboard prices in your workspace, in place of any with its id.',
    );
    expect(writeSummary(call('save_dagboard', { resource_id: '' }))).toBe('Save a dagboard in your workspace.');
    expect(writeSummary(call('create_function', { name: 'rsi' }))).toBe('Create the Logic Brick rsi in your workspace.');
    expect(writeSummary(call('create_function'))).toBe('Create a Logic Brick in your workspace.');
    expect(writeSummary(call('list_dagboards'))).toBe('List dagboards in your workspace.');
    expect(writeSummary(call('create_widget', { kind: 'visualization', type: 'Sales Bars' }))).toBe(
      'Create the Viz Brick Sales Bars in your workspace, in place of any of yours with its type.',
    );
    expect(writeSummary(call('create_widget', { kind: 'input', type: 'Count Field' }))).toBe(
      'Create the Input Brick Count Field in your workspace, in place of any of yours with its type.',
    );
    expect(writeSummary(call('create_widget', { kind: 'chart', type: 'Sales Bars' }))).toBe('Create an Input or Viz Brick in your workspace.');
    expect(writeSummary(call('start_import', { files: [{ name: 'sales report.py', text: '' }, { name: 'a.csv', text: '' }] }))).toBe(
      'Import sales report.py, and put its data file in your workspace, under data/sales report/, in place of any there.',
    );
    expect(writeSummary(call('start_import', { files: [{ name: 'a.ipynb', text: '' }, { name: 'b.csv', text: '' }, { name: 'c.csv', text: '' }] }))).toBe(
      'Import a.ipynb, and put its 2 data files in your workspace, under data/a/, in place of any there.',
    );
  });

  it('opens the page of what a call ran on, and none for a failure or what the app shows nothing of', () => {
    const made = (id: string): RunOperationResult => ({ output: '{}', isError: false, made: { type: 'save_dagboard', id } });
    expect(pageOf(call('save_dagboard', {}), made('mq.dagboard.Dagboard/_root/_private/prices'))).toBe('/dagboards/prices');
    expect(pageOf(call('get_dagboard', { resource_id: 'mq.dagboard.Dagboard/_root/samples/p' }))).toBe('/samples/dagboards/p');
    expect(pageOf(call('get_dagboard', { resource_id: 'mq.dagboard.Dagboard/_root/p' }))).toBeUndefined();
    expect(pageOf(call('get_dagboard', { resource_id: 'mq.function.Function/_root/_private/p' }))).toBeUndefined();
    expect(pageOf(call('create_function', { name: 'rsi' }))).toBe('/bricks/rsi');
    expect(pageOf(call('create_function', { name: 'rsi' }), { output: '{}', isError: false, made: { type: 'create_function', id: '_private/rsi2' } })).toBe(
      '/bricks/rsi2',
    );
    // The model names bricks and dagboards as people see them, and older clients by their stored ids
    expect(pageOf(call('call_function', { function_id: 'microquant/indicators/rsi' }))).toBe('/microquant/indicators/bricks/rsi');
    expect(pageOf(call('call_function', { function_id: '_root.lib/indicators/rsi' }))).toBe('/microquant/indicators/bricks/rsi');
    expect(pageOf(call('get_function', { function_id: 'double' }))).toBe('/bricks/double');
    expect(pageOf(call('get_dagboard', { resource_id: 'prices' }))).toBe('/dagboards/prices');
    expect(pageOf(call('get_dagboard', { resource_id: 'samples/p' }))).toBe('/samples/dagboards/p');
    expect(pageOf(call('get_dagboard', { resource_id: 'a//b' }))).toBeUndefined();
    expect(pageOf(call('list_dagboards'))).toBe('/dagboards');
    expect(pageOf(call('compute_dag'))).toBeUndefined();
    expect(pageOf(call('list_dagboards'), { output: 'down', isError: true })).toBeUndefined();
    expect(pageOf(call('import_bundle', { resource_id: 'mq.dagboard.Dagboard/_root/_private/Sales' }), { output: '{}', isError: false })).toBe(
      '/dagboards/Sales',
    );
    expect(pageOf(call('analyze_code', { file: 'a.py' }))).toBeUndefined();
    // An Input or Viz Brick has no page of its own
    expect(pageOf(call('create_widget', { kind: 'visualization', type: 'Sales Bars' }), { output: '{}', isError: false })).toBeUndefined();
  });

  it('names the Input or Viz Brick that create_widget made, or changed', () => {
    const made = (status: string, kind: string, version: string): RunOperationResult => ({
      output: JSON.stringify({ status, type: 'Sales Bars', kind, package: { name: '@workspace/sales-bars', version } }), isError: false,
    });
    expect(doneSummary(call('create_widget'), made('created', 'visualization', '1.0.0'))).toBe('Created the Viz Brick Sales Bars (@workspace/sales-bars 1.0.0).');
    expect(doneSummary(call('create_widget'), made('changed', 'input', '1.0.1'))).toBe('Changed the Input Brick Sales Bars (@workspace/sales-bars 1.0.1).');
    expect(doneSummary(call('create_widget'), { output: 'not JSON', isError: false })).toBeUndefined();
    expect(doneSummary(call('create_widget'), { output: 'create_widget failed: no', isError: true })).toBeUndefined();
  });

  it("says what start_import started, and import_bundle's checks", () => {
    const started = (names: string[]) => ({
      output: JSON.stringify({ files: names.map((name, i) => ({ name, bytes: 1, path: i === 0 ? null : `a/${name}` })), specialist: 'notebook', instructions: '' }),
      isError: false,
    });
    expect(doneSummary(call('start_import'), started(['a.ipynb']))).toBe('Importing a.ipynb.');
    expect(doneSummary(call('start_import'), started(['a.ipynb', 'b.csv']))).toBe('Importing a.ipynb, with 1 data file in data/a/.');
    expect(doneSummary(call('start_import'), started(['a.ipynb', 'b.csv', 'c.csv']))).toBe('Importing a.ipynb, with 2 data files in data/a/.');
    const step = (bricks: string[], widgets: string[] = []) => ({ file: 'a.ipynb', step: 's', bricks, widgets, note: null });
    const report = (statuses: ('matched' | 'differed' | 'unchecked')[], missingPackages: string[] = [], map = [step(['_private/load'])]): RunOperationResult => ({
      output: '{}', isError: false,
      report: {
        dagboard: 'Sales', summary: 'Sales by region.', map, missingPackages,
        checks: statuses.map((status) => ({ step: 's', output: 0, node: '1', status, expected: null, actual: null, note: null })),
      },
    });
    expect(doneSummary(call('import_bundle'), report(['matched', 'matched', 'differed', 'unchecked'], ['statsmodels'], [step(['_private/a']), step([], ['3']), step([]), step(['_private/b'])]))).toBe(
      "Sales is imported. Of its 4 steps, 2 became bricks and 1 was left out. Of its 4 checks, 2 matched, 1 differed and 1 wasn't checked. It needs packages no runtime has: statsmodels.",
    );
    expect(doneSummary(call('import_bundle'), report(['unchecked', 'unchecked']))).toBe(
      "Sales is imported. Of its 1 step, 1 became bricks and 0 were left out. Of its 2 checks, 0 matched, 0 differed and 2 weren't checked.",
    );
    expect(doneSummary(call('import_bundle'), report([], [], []))).toBe('Sales is imported. It has no outputs to check.');
    expect(doneSummary(call('import_bundle'), { output: 'bad', isError: true })).toBeUndefined();
    expect(doneSummary(call('compute_dag'), { output: '{}', isError: false })).toBeUndefined();
  });
});

/** A client that shows the app for a call: its arguments and answer, and what the app told it. */
function fakeBridge(args: Record<string, unknown>, result: CallToolResult, context: HostContext = {}) {
  const told: { context: string[]; messages: string[] } = { context: [], messages: [] };
  const refuse = { message: undefined as string | undefined };
  const bridge = {
    host: { name: 'Claude' },
    toolArguments: Promise.resolve(args),
    toolResult: Promise.resolve(result),
    context: () => context,
    updateModelContext: vi.fn(async ({ text }: { text: string }) => void told.context.push(text)),
    sendMessage: vi.fn(async (text: string) => {
      if (refuse.message !== undefined) {
        throw new Error(refuse.message);
      }
      told.messages.push(text);
    }),
  } as unknown as HostBridge;
  return { bridge, told, refuse };
}

function fakeRunner(results: Record<string, RunOperationResult | Error | Response> = {}) {
  const run = vi.fn(async (name: string) => {
    const result = results[name] ?? { output: `${name} output`, isError: false };
    if (result instanceof Error || result instanceof Response) {
      throw result;
    }
    return result;
  });
  const ids = new Set<string>();
  const ran = { has: (id: string) => ids.has(id), add: (id: string) => void ids.add(id) };
  const navigate = vi.fn();
  return { operations: { run }, run, ran, ids, navigate };
}

const until = async (check: () => boolean) => {
  for (let n = 0; n < 50 && !check(); n++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  expect(check()).toBe(true);
};
const steps = (entries: CallEntry[]) => entries.map(({ state }) => state.step);

describe('the runner', () => {
  it('runs a read at once, opens its page, and tells the model', async () => {
    const runner = fakeRunner();
    const calls = createCalls(runner);
    const { bridge, told } = fakeBridge({}, answered({ operation: 'list_dagboards', call: 'c1' }));
    await calls.runShown(bridge);

    expect(runner.run).toHaveBeenCalledWith('list_dagboards', {});
    expect(runner.navigate).toHaveBeenCalledWith('/dagboards');
    expect(runner.ids.has('call:c1')).toBe(true);
    expect(told.context).toEqual(["dagboard.ai ran list_dagboards in the user's browser. Its output:\nlist_dagboards output"]);
    expect(told.messages).toEqual(['dagboard.ai ran “List dagboards”.']);
    expect(calls.store.getState().entries).toEqual([
      { key: 1, shown: true, call: call('list_dagboards', {}, 'call:c1'), state: { step: 'done', result: { output: 'list_dagboards output', isError: false } }, told: { ok: true } },
    ]);
  });

  it('waits for the user to confirm a write, and tells the model they declined it', async () => {
    const runner = fakeRunner({ save_dagboard: { output: '{}', isError: false, made: { type: 'save_dagboard', id: 'mq.dagboard.Dagboard/_root/_private/p' } } });
    const calls = createCalls(runner);

    const saving = fakeBridge({ dagboard_json: '{}' }, answered({ operation: 'save_dagboard', call: 's1' }));
    const saved = calls.runShown(saving.bridge);
    await until(() => calls.store.getState().entries[0]?.state.step === 'confirm');
    expect(runner.run).not.toHaveBeenCalled();
    calls.answer(1, true);
    await saved;
    expect(runner.run).toHaveBeenCalledWith('save_dagboard', { dagboard_json: '{}' });
    expect(runner.navigate).toHaveBeenCalledWith('/dagboards/p');
    expect(saving.told.messages).toEqual(['dagboard.ai ran “Save a dagboard”.']);

    const creating = fakeBridge({ name: 'rsi' }, answered({ operation: 'create_function', call: 'f1' }));
    const created = calls.runShown(creating.bridge);
    await until(() => calls.store.getState().entries[1]?.state.step === 'confirm');
    calls.answer(2, false);
    await created;
    expect(runner.run).toHaveBeenCalledTimes(1);
    expect(runner.ids.has('call:f1')).toBe(true);
    expect(calls.store.getState().entries[1]!.state).toEqual({ step: 'declined' });
    expect(creating.told.context).toEqual(["The user declined create_function, so dagboard.ai didn't run it."]);
    expect(creating.told.messages).toEqual(['I declined “Create a brick”.']);
  });

  it('waits for the user to confirm create_widget, runs it on the monoserver, and opens no page', async () => {
    const output = JSON.stringify({ status: 'created', type: 'Sales Bars', kind: 'visualization', package: { name: '@workspace/sales-bars', version: '1.0.0' } });
    const runner = fakeRunner({ create_widget: { output, isError: false } });
    const calls = createCalls(runner);
    const args = { kind: 'visualization', type: 'Sales Bars', script: 'connect(() => {});' };
    const { bridge, told } = fakeBridge(args, answered({ operation: 'create_widget', call: 'w1' }));
    const creating = calls.runShown(bridge);
    await until(() => calls.store.getState().entries[0]?.state.step === 'confirm');
    expect(runner.run).not.toHaveBeenCalled();
    calls.answer(1, true);
    await creating;
    expect(runner.run).toHaveBeenCalledWith('create_widget', args);
    expect(runner.navigate).not.toHaveBeenCalled();
    expect(told.context).toEqual([`dagboard.ai ran create_widget in the user's browser. Its output:\n${output}`]);
    expect(told.messages).toEqual(['dagboard.ai ran “Create an Input or Viz Brick”.']);
  });

  it("doesn't run a call again, unless the user asks, and tells the model a failure", async () => {
    const runner = fakeRunner({ get_dagboard: new Error('no such dagboard') });
    runner.ids.add('call:g1');
    const calls = createCalls(runner);
    const { bridge, told } = fakeBridge({ resource_id: 'mq.dagboard.Dagboard/_root/_private/p' }, answered({ operation: 'get_dagboard', call: 'g1' }));
    await calls.runShown(bridge);
    expect(steps(calls.store.getState().entries)).toEqual(['ran-before']);
    expect(runner.run).not.toHaveBeenCalled();
    expect(runner.navigate).toHaveBeenCalledWith('/dagboards/p');
    expect(told.messages).toEqual([]);

    await calls.again(1);
    expect(runner.run).toHaveBeenCalledTimes(1);
    expect(calls.store.getState().entries[0]!.state).toEqual({ step: 'done', result: { output: 'get_dagboard failed: no such dagboard', isError: true } });
    expect(runner.navigate).toHaveBeenCalledTimes(1);
    expect(told.context).toEqual(["dagboard.ai ran get_dagboard in the user's browser, and it failed:\nget_dagboard failed: no such dagboard"]);
    expect(told.messages).toEqual(["dagboard.ai's “Load a dagboard” failed."]);
  });

  it("says when the client refuses what the app tells it, and when what it showed isn't a call", async () => {
    const runner = fakeRunner();
    const calls = createCalls(runner);
    const refusing = fakeBridge({}, answered({ operation: 'compute_dag' }));
    refusing.refuse.message = 'not now';
    await calls.runShown(refusing.bridge);
    expect(calls.store.getState().entries[0]!.told).toEqual({ ok: false, reason: 'not now' });

    await calls.runShown(fakeBridge({}, answered(undefined, true)).bridge);
    expect(calls.store.getState().entries[1]!.state).toEqual({ step: 'not-a-call', reason: 'Runs in the frame.' });
    expect(runner.run).toHaveBeenCalledTimes(1);
  });

  it("runs nothing for a call that ran in the user's tab, opens no page, and tells the model nothing", async () => {
    const runner = fakeRunner();
    const calls = createCalls(runner);
    const { bridge, told } = fakeBridge({ dagboard_json: '{}' }, answered({ operation: 'save_dagboard', call: 's2', ranInTab: true, output: '{}' }));
    await calls.runShown(bridge);
    expect(steps(calls.store.getState().entries)).toEqual(['ran-in-tab']);
    expect(runner.run).not.toHaveBeenCalled();
    expect(runner.navigate).not.toHaveBeenCalled();
    expect(runner.ids.size).toBe(0);
    expect(told).toEqual({ context: [], messages: [] });
    // Nor when the user asks
    await calls.again(1);
    expect(runner.run).not.toHaveBeenCalled();

    // One the tab answered with an error, such as the user's Don't there, keeps that answer
    const declined = fakeBridge({}, { ...answered({ operation: 'save_dagboard', call: 's3', ranInTab: true }, true), content: [{ type: 'text', text: "The user declined save_dagboard, so dagboard.ai didn't run it." }] });
    await calls.runShown(declined.bridge);
    expect(calls.store.getState().entries[1]!.state).toEqual({ step: 'ran-in-tab', answer: "The user declined save_dagboard, so dagboard.ai didn't run it." });
    expect(runner.run).not.toHaveBeenCalled();
  });

  it("runs a call of the app's own tools, confirming a write, and answers its output", async () => {
    const runner = fakeRunner({ validate_dagboard: { output: 'two errors', isError: true } });
    const calls = createCalls(runner);
    expect(calls.tools.list()).toBe(APP_TOOLS);
    await expect(calls.tools.call('list_dagboards', {})).resolves.toEqual({ content: [{ type: 'text', text: 'list_dagboards output' }], isError: false });
    await expect(calls.tools.call('validate_dagboard', {})).resolves.toEqual({ content: [{ type: 'text', text: 'two errors' }], isError: true });
    await expect(calls.tools.call('drop_tables', {})).rejects.toThrow('dagboard.ai has no tool drop_tables');

    const saving = calls.tools.call('save_dagboard', {});
    await until(() => calls.store.getState().entries[2]?.state.step === 'confirm');
    calls.answer(3, false);
    await expect(saving).resolves.toEqual({ content: [{ type: 'text', text: "The user declined save_dagboard, so dagboard.ai didn't run it." }], isError: true });
    expect(calls.store.getState().entries.map(({ shown }) => shown)).toEqual([false, false, false]);
    expect(runner.ids.size).toBe(0);

    // Only the shown call runs again
    await calls.again(1);
    expect(runner.run).toHaveBeenCalledTimes(2);
  });

  it('tells the model why the workspace refused a call, from the status the port rejected with', async () => {
    const runner = fakeRunner({ list_dagboards: errorResponse({ code: Code.UNAVAILABLE, message: 'The monoserver stopped', details: [] }) });
    const calls = createCalls(runner);
    await expect(calls.tools.call('list_dagboards', {})).resolves.toEqual({
      content: [{ type: 'text', text: 'list_dagboards failed: The monoserver stopped' }], isError: true,
    });
  });
});

describe("the runner, where the frame can't run bricks", () => {
  const BASE = 'https://dagboard.ai/';
  const REASON = "this client's frame compiles no WebAssembly, which Python needs";

  it('runs nothing, shows the link that opens the call in the app, and gives it to the model', async () => {
    const runner = fakeRunner();
    const calls = createCalls({ ...runner, appBase: BASE });
    const { bridge, told } = fakeBridge({ resource_id: 'prices' }, answered({ operation: 'get_dagboard', call: 'g1' }));
    await calls.cantRun(bridge, REASON);
    const link = 'https://dagboard.ai/dagboards/prices';
    expect(runner.run).not.toHaveBeenCalled();
    expect(runner.navigate).not.toHaveBeenCalled();
    expect(calls.store.getState().entries).toEqual([
      { key: 1, shown: true, call: call('get_dagboard', { resource_id: 'prices' }, 'call:g1'), state: { step: 'cant-run', reason: REASON, link }, told: { ok: true } },
    ]);
    expect(told.context).toEqual([cantRunContext(call('get_dagboard'), REASON, link)]);
    expect(told.messages).toEqual([`dagboard.ai can't run “Load a dagboard” here: I'll open ${link} instead.`]);
    // It didn't run, so a frame that can run it later does
    expect(runner.ids.size).toBe(0);
  });

  it("answers the app's own tools with the link, running nothing", async () => {
    const runner = fakeRunner();
    const calls = createCalls({ ...runner, appBase: BASE });
    await calls.cantRun(fakeBridge({}, answered({ operation: 'list_dagboards' })).bridge, REASON);
    await expect(calls.tools.call('list_dagboards', {})).resolves.toEqual({
      content: [{ type: 'text', text: cantRunContext(call('list_dagboards'), REASON, 'https://dagboard.ai/dagboards') }], isError: true,
    });
    await expect(calls.tools.call('drop_tables', {})).rejects.toThrow('dagboard.ai has no tool drop_tables');
    expect(runner.run).not.toHaveBeenCalled();
    expect(calls.store.getState().entries).toHaveLength(1);
  });

  it("says when the client refuses the link, what it showed isn't a call, or it ran in the user's tab", async () => {
    const calls = createCalls({ ...fakeRunner(), appBase: BASE });
    const refusing = fakeBridge({}, answered({ operation: 'compute_dag' }));
    refusing.refuse.message = 'not now';
    await calls.cantRun(refusing.bridge, REASON);
    expect(calls.store.getState().entries[0]).toMatchObject({ state: { step: 'cant-run', link: `${BASE}~` }, told: { ok: false, reason: 'not now' } });

    await calls.cantRun(fakeBridge({}, answered(undefined, true)).bridge, REASON);
    expect(calls.store.getState().entries[1]!.state).toEqual({ step: 'not-a-call', reason: 'Runs in the frame.' });

    const inTab = fakeBridge({}, answered({ operation: 'list_dagboards', call: 'l1', ranInTab: true, output: '[]' }));
    await calls.cantRun(inTab.bridge, REASON);
    expect(calls.store.getState().entries[2]!.state).toEqual({ step: 'ran-in-tab' });
    expect(inTab.told).toEqual({ context: [], messages: [] });
  });
});

describe("the runner, for the local server's relay", () => {
  it('runs a read at once, opens its page, and answers its output', async () => {
    const runner = fakeRunner({ validate_dagboard: { output: 'two errors', isError: true } });
    const calls = createCalls(runner);
    await expect(calls.relayed('list_dagboards', {})).resolves.toEqual({ text: 'list_dagboards output', isError: false });
    expect(runner.navigate).toHaveBeenCalledWith('/dagboards');
    await expect(calls.relayed('validate_dagboard', {})).resolves.toEqual({ text: 'two errors', isError: true });
    await expect(calls.relayed('drop_tables', {})).resolves.toEqual({ text: 'dagboard.ai has no tool drop_tables.', isError: true });
    expect(steps(calls.store.getState().entries)).toEqual(['done', 'done']);
    expect(calls.store.getState().entries.map(({ shown }) => shown)).toEqual([false, false]);
    expect(runner.ids.size).toBe(0);
  });

  it("cuts a long output to what the model's context takes, as for the call the frame shows", async () => {
    const output = 'x'.repeat(MODEL_CONTEXT_LIMIT + 12);
    const runner = fakeRunner({ compute_dag: { output, isError: false }, call_function: { output, isError: true } });
    const calls = createCalls(runner);
    const cut = `${'x'.repeat(MODEL_CONTEXT_LIMIT)}\n… (12 more characters cut)`;
    await expect(calls.relayed('compute_dag', {})).resolves.toEqual({ text: cut, isError: false });
    await expect(calls.relayed('call_function', {})).resolves.toEqual({ text: cut, isError: true });
    await expect(calls.tools.call('compute_dag', {})).resolves.toEqual({ content: [{ type: 'text', text: cut }], isError: false });
  });

  it('runs a write once the user confirms it, and answers that they declined it', async () => {
    const runner = fakeRunner({ save_dagboard: { output: '{"saved":true}', isError: false, made: { type: 'save_dagboard', id: 'mq.dagboard.Dagboard/_root/_private/p' } } });
    const calls = createCalls(runner);
    const saving = calls.relayed('save_dagboard', { dagboard_json: '{}' }, { confirm: true, signal: new AbortController().signal });
    await until(() => calls.store.getState().entries[0]?.state.step === 'confirm');
    expect(runner.run).not.toHaveBeenCalled();
    calls.answer(1, true);
    await expect(saving).resolves.toEqual({ text: '{"saved":true}', isError: false });
    expect(runner.run).toHaveBeenCalledWith('save_dagboard', { dagboard_json: '{}' }, { signal: expect.any(AbortSignal) });
    expect(runner.navigate).toHaveBeenCalledWith('/dagboards/p');

    const creating = calls.relayed('create_function', { name: 'rsi' });
    await until(() => calls.store.getState().entries[1]?.state.step === 'confirm');
    calls.answer(2, false);
    await expect(creating).resolves.toEqual({ text: "The user declined create_function, so dagboard.ai didn't run it.", isError: true });
    expect(runner.run).toHaveBeenCalledTimes(1);
    expect(calls.store.getState().entries[1]!.state).toEqual({ step: 'declined' });
  });

  it('asks the user to confirm a read when the relay says to', async () => {
    const runner = fakeRunner();
    const calls = createCalls(runner);
    const listing = calls.relayed('list_dagboards', {}, { confirm: true });
    await until(() => calls.store.getState().entries[0]?.state.step === 'confirm');
    calls.answer(1, true);
    await expect(listing).resolves.toEqual({ text: 'list_dagboards output', isError: false });
  });

  it('drops the prompt of a call the relay stops, runs nothing, and opens no page', async () => {
    const runner = fakeRunner();
    const calls = createCalls(runner);
    const stopping = new AbortController();
    const saving = calls.relayed('save_dagboard', { dagboard_json: '{}' }, { confirm: true, signal: stopping.signal });
    await until(() => calls.store.getState().entries[0]?.state.step === 'confirm');
    stopping.abort();
    await expect(saving).resolves.toMatchObject({ isError: true });
    expect(calls.store.getState().entries[0]!.state).toEqual({ step: 'cancelled' });
    // The prompt is gone: a late answer runs nothing
    calls.answer(1, true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runner.run).not.toHaveBeenCalled();

    // One stopped while it runs doesn't count, and opens no page
    let release!: () => void;
    runner.run.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return { output: '[]', isError: false };
    });
    const running = new AbortController();
    const listing = calls.relayed('list_dagboards', {}, { signal: running.signal });
    await until(() => calls.store.getState().entries[1]?.state.step === 'running' && runner.run.mock.calls.length === 1);
    running.abort();
    release();
    await listing;
    expect(calls.store.getState().entries[1]!.state).toEqual({ step: 'cancelled' });
    expect(runner.navigate).not.toHaveBeenCalled();

    // One stopped before it starts never shows a prompt
    const early = new AbortController();
    early.abort();
    await calls.relayed('save_dagboard', {}, { signal: early.signal });
    expect(calls.store.getState().entries[2]!.state).toEqual({ step: 'cancelled' });

    // The reason the relay gives shows: it took too long, or the tab disconnected
    for (const why of ['timeout', 'disconnected'] as const) {
      const stopping = new AbortController();
      const saving = calls.relayed('save_dagboard', {}, { confirm: true, signal: stopping.signal });
      await until(() => calls.store.getState().entries.at(-1)?.state.step === 'confirm');
      stopping.abort(why);
      await saving;
      expect(calls.store.getState().entries.at(-1)!.state).toEqual({ step: 'cancelled', why });
    }
  });

  it('keeps the latest calls that are over, with a call that waits for the user, however many an AI app makes', async () => {
    const runner = fakeRunner();
    const calls = createCalls(runner);
    const saving = calls.relayed('save_dagboard', { dagboard_json: '{}' }, { confirm: true });
    await until(() => calls.store.getState().entries[0]?.state.step === 'confirm');
    for (let i = 0; i < KEPT_CALLS + 5; i++) {
      await calls.relayed('list_dagboards', { i });
    }
    // A new call drops the oldest of those over: the prompt stays, with the latest over, and the new one
    await calls.relayed('get_dagboard', { resource_id: 'p' });
    const { entries } = calls.store.getState();
    expect(entries).toHaveLength(KEPT_CALLS + 2);
    expect(entries[0]).toMatchObject({ key: 1, state: { step: 'confirm' } });
    expect(entries[1]!.call?.arguments).toEqual({ i: 5 });
    expect(entries.at(-1)!.call?.operation.name).toBe('get_dagboard');

    // The kept prompt still answers
    calls.answer(1, true);
    await expect(saving).resolves.toMatchObject({ isError: false });
  });
});

/** Files kept in memory, as a frame with no IndexedDB keeps them. */
async function memoryKept(files?: ImportFile[]): Promise<KeptFiles> {
  const kept = keptFiles(undefined);
  if (files !== undefined) {
    await kept.put(files);
  }
  return kept;
}

const text = (file: ImportFile) => new TextDecoder().decode(file.data);
const names = async (kept: KeptFiles) => (await kept.get())?.map(({ name }) => name);

// What the monoserver's start_import answers, for files named
const startedOutput = (...files: string[]): RunOperationResult => ({
  output: JSON.stringify({ files: files.map((name, i) => ({ name, bytes: 1, path: i === 0 ? null : `sales/${name}` })), specialist: 'notebook', instructions: '# Importing code in an AI client\n' }),
  isError: false,
});

describe('the runner, for an import', () => {
  it('has the user pick the files for start_import, which the monoserver starts, keeps them, and tells the model the instructions', async () => {
    const runner = fakeRunner({ start_import: startedOutput('sales.ipynb', 'sales.csv') });
    const kept = await memoryKept();
    const calls = createCalls({ ...runner, kept });
    const { bridge, told } = fakeBridge({ files: null }, answered({ operation: 'start_import', call: 'i1' }));
    const starting = calls.runShown(bridge);
    await until(() => calls.store.getState().entries[0]?.state.step === 'pick');
    expect(calls.store.getState().entries[0]!.call?.operation.name).toBe('start_import');
    calls.pick(1, [new File(['{"cells": []}'], 'sales.ipynb'), new File(['region,units\n'], 'sales.csv')]);
    await starting;

    // The files go with the call, not as its arguments' text
    const [[name, args, { files }]] = runner.run.mock.calls as unknown as [string, unknown, { files: ImportFile[] }][];
    expect([name, args, files.map(text)]).toEqual(['start_import', { files: null }, ['{"cells": []}', 'region,units\n']]);
    expect(await names(kept)).toEqual(['sales.ipynb', 'sales.csv']);
    expect(text((await kept.get())![1]!)).toBe('region,units\n');
    expect(told.context[0]).toMatch(/^dagboard\.ai ran start_import in the user's browser\. Its output:\n\{"files"/);
    expect(told.messages).toEqual(['dagboard.ai ran “Start an import”.']);
    expect(runner.navigate).not.toHaveBeenCalled();
  });

  it("takes the model's code without asking, and fails for files that can't be an import's", async () => {
    const runner = fakeRunner({ start_import: startedOutput('model.py') });
    const kept = await memoryKept();
    const calls = createCalls({ ...runner, kept });
    await expect(calls.tools.call('start_import', { files: [{ name: 'model.py', text: 'x = 1\n' }] })).resolves.toMatchObject({ isError: false });
    expect((await kept.get())?.map(text)).toEqual(['x = 1\n']);

    await expect(calls.tools.call('start_import', { files: [{ name: 'project.zip', text: 'PK' }] })).resolves.toEqual({
      content: [{ type: 'text', text: expect.stringMatching(/^start_import failed: project\.zip isn't a notebook .* pass null, and the user picks it\.$/) }],
      isError: true,
    });
    await expect(calls.tools.call('start_import', { files: 'model.py' })).resolves.toEqual({
      content: [{ type: 'text', text: 'start_import failed: files must be null, for the user to pick them, or a list of {name, text}' }], isError: true,
    });
    // The files kept are still the first import's, and the monoserver had only those
    expect(await names(kept)).toEqual(['model.py']);
    expect(runner.run).toHaveBeenCalledTimes(1);
    expect(steps(calls.store.getState().entries)).toEqual(['done', 'done', 'done']);
  });

  it("asks the user before the model's data files go in the workspace, and keeps none the monoserver refused", async () => {
    const runner = fakeRunner({ start_import: { output: 'start_import failed: two data files would have the same path: a/b_c.csv, a/b_c.csv', isError: true } });
    const kept = await memoryKept();
    const calls = createCalls({ ...runner, kept });
    const files = [{ name: 'a.py', text: 'x = 1\n' }, { name: 'b.csv', text: 'n\n1\n' }];
    const declining = calls.tools.call('start_import', { files });
    await until(() => calls.store.getState().entries[0]?.state.step === 'confirm');
    calls.answer(1, false);
    await expect(declining).resolves.toMatchObject({ isError: true });
    expect(runner.run).not.toHaveBeenCalled();

    const starting = calls.tools.call('start_import', { files });
    await until(() => calls.store.getState().entries[1]?.state.step === 'confirm');
    calls.answer(2, true);
    await expect(starting).resolves.toMatchObject({ isError: true });
    expect(runner.run).toHaveBeenCalledWith('start_import', { files: null }, { files: [expect.objectContaining({ name: 'a.py' }), expect.objectContaining({ name: 'b.csv' })] });
    await expect(kept.get()).resolves.toBeUndefined();
  });

  it('tells the model when the user declines the pick', async () => {
    const runner = fakeRunner();
    const kept = await memoryKept();
    const calls = createCalls({ ...runner, kept });
    const { bridge, told } = fakeBridge({ files: null }, answered({ operation: 'start_import', call: 'i2' }));
    const starting = calls.runShown(bridge);
    await until(() => calls.store.getState().entries[0]?.state.step === 'pick');
    calls.pick(1, undefined);
    await starting;
    expect(calls.store.getState().entries[0]!.state).toEqual({ step: 'declined' });
    expect(runner.ids.has('call:i2')).toBe(true);
    expect(runner.run).not.toHaveBeenCalled();
    await expect(kept.get()).resolves.toBeUndefined();
    expect(told.context).toEqual(["The user declined start_import, so dagboard.ai didn't run it."]);
  });

  it("sends the kept files with the import's operations, and runs import_bundle without asking", async () => {
    const files = [{ name: 'sales.ipynb', data: new TextEncoder().encode('{}') }];
    const runner = fakeRunner({ import_bundle: { output: '{"status":"in_review"}', isError: false } });
    const calls = createCalls({ ...runner, kept: await memoryKept(files) });
    await calls.tools.call('analyze_code', { file: 'sales.ipynb' });
    expect(runner.run).toHaveBeenLastCalledWith('analyze_code', { file: 'sales.ipynb' }, { files });
    await calls.tools.call('list_functions', {});
    expect(runner.run).toHaveBeenLastCalledWith('list_functions', {});

    const { bridge } = fakeBridge({ resource_id: 'mq.dagboard.Dagboard/_root/_private/Sales' }, answered({ operation: 'import_bundle', call: 'b1' }));
    await calls.runShown(bridge);
    expect(runner.run).toHaveBeenLastCalledWith('import_bundle', { resource_id: 'mq.dagboard.Dagboard/_root/_private/Sales' }, { files });
    expect(runner.navigate).toHaveBeenCalledWith('/dagboards/Sales');
    expect(steps(calls.store.getState().entries)).toEqual(['done', 'done', 'done']);

    // With no import started, the monoserver says to start one
    const none = fakeRunner();
    await createCalls({ ...none, kept: await memoryKept() }).tools.call('read_code', { file: 'a.py', steps: null });
    expect(none.run).toHaveBeenCalledWith('read_code', { file: 'a.py', steps: null }, {});
  });

  it("runs call_function and compute_dag as with no import, and gives the model the monoserver's summary of their results", async () => {
    // The monoserver summarises each column past its first rows, import or none
    const summary = { output: JSON.stringify({ outputs: { items: [] }, withheld: [{ at: 'outputs.items[0].value.series.values.doubles', rows: 1000 }] }), isError: false };
    const files = [{ name: 'sales.xlsx', data: new TextEncoder().encode('PK') }];
    for (const kept of [await memoryKept(), await memoryKept(files)]) {
      const runner = fakeRunner({ call_function: summary, compute_dag: summary });
      const calls = createCalls({ ...runner, kept });
      await expect(calls.tools.call('call_function', { function_id: '_private/revenue', inputs_json: '{}' })).resolves.toEqual({
        content: [{ type: 'text', text: summary.output }], isError: false,
      });
      expect(runner.run).toHaveBeenLastCalledWith('call_function', { function_id: '_private/revenue', inputs_json: '{}' });
      await calls.tools.call('compute_dag', { dagboard_json: '{}' });
      expect(runner.run).toHaveBeenLastCalledWith('compute_dag', { dagboard_json: '{}' });
    }
  });
});

describe('create_functions in the app', () => {
  const bricks = (...names: string[]) => ({ bricks: names.map((name) => ({ name, code: 'def handle() -> int:\n    return 1\n', runtime: 'microquant/pyodide' })) });

  it('names every brick for the user to confirm, since they confirm them all at once', () => {
    expect(writeSummary(call('create_functions', bricks('a', 'b', 'c')))).toBe('Create the Logic Bricks a, b, and c in your workspace.');
    expect(writeSummary(call('create_functions', bricks('sma', 'ema')))).toBe('Create the Logic Bricks sma and ema in your workspace.');
    expect(writeSummary(call('create_functions', bricks('rsi')))).toBe('Create the Logic Brick rsi in your workspace.');
    expect(writeSummary(call('create_functions', { bricks: [{ code: '' }, 'rsi'] }))).toBe('Create Logic Bricks in your workspace.');
    expect(writeSummary(call('create_functions'))).toBe('Create Logic Bricks in your workspace.');
  });

  it('opens the first brick it made, and no page when a brick failed', () => {
    expect(pageOf(call('create_functions', bricks('sma', 'ema')))).toBe('/bricks/sma');
    expect(pageOf(call('create_functions', bricks('sma', 'ema')), { output: '{}', isError: false, made: { type: 'create_function', id: '_private/ema' } })).toBe('/bricks/ema');
    expect(pageOf(call('create_functions', bricks('sma', 'ema')), { output: '{}', isError: true, made: { type: 'create_function', id: '_private/ema' } })).toBeUndefined();
    expect(pageOf(call('create_functions'))).toBeUndefined();
  });

  it('runs nothing when the user declines the batch, and tells the model none of its bricks was created', async () => {
    const runner = fakeRunner();
    const calls = createCalls(runner);
    const creating = fakeBridge(bricks('sma', 'ema'), answered({ operation: 'create_functions', call: 'b1' }));
    const created = calls.runShown(creating.bridge);
    await until(() => calls.store.getState().entries[0]?.state.step === 'confirm');
    calls.answer(1, false);
    await created;
    expect(runner.run).not.toHaveBeenCalled();
    expect(calls.store.getState().entries[0]!.state).toEqual({ step: 'declined' });
    expect(creating.told.context).toEqual(["The user declined create_functions, so dagboard.ai didn't run it. None of its bricks was created."]);
    expect(creating.told.messages).toEqual(['I declined “Create bricks”.']);
  });
});

describe('build_dagboard in the app', () => {
  const brick = (name: string) => ({ name, code: 'def handle() -> int:\n    return 1\n', runtime: null });
  const build = (bricks: string[] | null, dagboard: Record<string, unknown> | null = { dag: { nodes: {} } }) => ({
    resource_id: 'sales', bricks: bricks === null ? null : bricks.map(brick), dagboard,
  });
  const saved = (name: string, review = false): RunOperationResult => ({
    output: JSON.stringify({ summary: '', bricks: [], saved: true, resource_id: name, ...(review && { review: 'in_review' }) }),
    isError: false,
    made: { type: 'save_dagboard', id: `mq.dagboard.Dagboard/_root/_private/${name}` },
  });

  it('names every brick and the dagboard for the user to confirm, since they confirm them all at once', () => {
    expect(writeSummary(call('build_dagboard', build(['a', 'b', 'c'])))).toBe('Create the Logic Bricks a, b, and c and save the dagboard sales in your workspace.');
    expect(writeSummary(call('build_dagboard', build(['rsi'])))).toBe('Create the Logic Brick rsi and save the dagboard sales in your workspace.');
    expect(writeSummary(call('build_dagboard', build(null)))).toBe('Compute and save the dagboard sales in your workspace.');
    expect(writeSummary(call('build_dagboard', build(['sma', 'ema'], null)))).toBe('Create the Logic Bricks sma and ema in your workspace.');
    expect(writeSummary(call('build_dagboard'))).toBe('Create Logic Bricks in your workspace.');
  });

  it('opens the dagboard it saved, or else the first brick it made, and no page when it failed', () => {
    expect(pageOf(call('build_dagboard', build(['sma'])), saved('sales 2'))).toBe('/dagboards/sales%202');
    expect(pageOf(call('build_dagboard', build(['sma'])))).toBe('/dagboards/sales');
    expect(pageOf(call('build_dagboard', build(['sma', 'ema'], null)))).toBe('/bricks/sma');
    expect(pageOf(call('build_dagboard', build(['sma', 'ema'], null)), { output: '{}', isError: false, made: { type: 'create_function', id: '_private/ema' } })).toBe('/bricks/ema');
    expect(pageOf(call('build_dagboard', build(['sma'])), { output: '{}', isError: true, made: { type: 'create_function', id: '_private/sma' } })).toBeUndefined();
  });

  it('says which dagboard it built once it saved one', () => {
    expect(doneSummary(call('build_dagboard', build(['sma'])), saved('sales 2', true))).toBe('Built the dagboard sales 2.');
    expect(doneSummary(call('build_dagboard', build(['sma'], null)), { output: JSON.stringify({ saved: false }), isError: false })).toBeUndefined();
  });

  it('runs nothing when the user declines the build, and tells the model nothing was created or saved', async () => {
    const runner = fakeRunner();
    const calls = createCalls(runner);
    const building = fakeBridge(build(['sma', 'ema']), answered({ operation: 'build_dagboard', call: 'd1' }));
    const built = calls.runShown(building.bridge);
    await until(() => calls.store.getState().entries[0]?.state.step === 'confirm');
    calls.answer(1, false);
    await built;
    expect(runner.run).not.toHaveBeenCalled();
    expect(building.told.context).toEqual(["The user declined build_dagboard, so dagboard.ai didn't run it. None of its bricks was created, and no dagboard was saved."]);
    expect(building.told.messages).toEqual(['I declined “Build a dagboard”.']);
  });

  it("sends the import's files and what its builds made, keeps what it answers, and a new import starts with nothing built", async () => {
    const files = [{ name: 'sales.ipynb', data: new TextEncoder().encode('{}') }];
    const first = { bricks: ['_private/sma'], dagboards: {} };
    const second = { bricks: ['_private/sma'], dagboards: { sales: 'sales 2' } };
    const runner = fakeRunner({ build_dagboard: { ...saved('sales 2'), built: first } });
    const kept = await memoryKept(files);
    const calls = createCalls({ ...runner, kept });
    const run = async (args: Record<string, unknown>) => {
      const running = calls.tools.call('build_dagboard', args);
      const at = calls.store.getState().entries.length - 1;
      await until(() => calls.store.getState().entries[at]?.state.step === 'confirm');
      calls.answer(at + 1, true);
      return running;
    };
    await run(build(['sma']));
    expect(runner.run).toHaveBeenLastCalledWith('build_dagboard', build(['sma']), { files });
    await expect(kept.built()).resolves.toEqual(first);

    runner.run.mockResolvedValueOnce({ ...saved('sales 2'), built: second });
    await run(build(null));
    expect(runner.run).toHaveBeenLastCalledWith('build_dagboard', build(null), { files, built: first });
    await expect(kept.built()).resolves.toEqual(second);

    await kept.put(files);
    await expect(kept.built()).resolves.toBeUndefined();

    // With no import, it sends neither
    const none = fakeRunner();
    const outside = createCalls({ ...none, kept: await memoryKept() });
    const running = outside.tools.call('build_dagboard', build(['sma']));
    await until(() => outside.store.getState().entries[0]?.state.step === 'confirm');
    outside.answer(1, true);
    await running;
    expect(none.run).toHaveBeenLastCalledWith('build_dagboard', build(['sma']), {});
  });
});
