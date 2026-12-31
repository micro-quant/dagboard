// The hosted MCP endpoint's account in the frame, against fake operations, a fake client and
// fake catalogues of the frame's bricks and runtimes: a call of the account's tools, which only the
// hosted endpoint's answers make; what the user confirms; the page an opened dagboard shows on; the
// user's own bricks a dagboard names. The runner: a save the user confirmed goes to the account
// once the frame saved it, with the bricks of theirs it uses, or says why the account refused it;
// an opened dagboard loads into the frame with its bricks, the account's code in place of the
// frame's; and a rename or a delete goes to the account once the user confirms it, and nowhere
// when they decline.
import { ACCOUNT_APP_TOOLS, ACCOUNT_TOOLS, accountOperation, type AccountDagboard } from '@microquant/contracts/mcp-account';
import { appOperation, type RunOperationResult } from '@microquant/contracts/mcp-app';
import { describe, expect, it, vi } from 'vitest';
import { bricksOf, ownBricks } from '../src/mcp-app/account.ts';
import type { CallToolResult, HostBridge } from '../src/mcp-app/bridge.ts';
import { NotACall, pageOf, toolCallOf, writeSummary } from '../src/mcp-app/calls.ts';
import { createCalls } from '../src/mcp-app/runner.ts';

const DAGBOARD = JSON.stringify({ dag: { nodes: { '1': { function: { functionId: 'double' } }, '2': { function: { functionId: 'microquant/brickutils/txt.uppercase' } }, '3': {} } } });
const DOUBLE = 'def handle(x: float) -> float:\n    """Doubles x."""\n    return 2 * x\n';
const PYODIDE = { org: '_root', bucket: 'lib', name: 'pyodide' };
const OPENED: AccountDagboard = { resource_id: 'Prices', dagboard_json: DAGBOARD, bricks: [{ name: 'double', code: DOUBLE }] };

const answered = (structuredContent: Record<string, unknown>): CallToolResult => ({ content: [{ type: 'text', text: 'Runs in the app.' }], structuredContent, isError: false });
const said = (text: string, isError = false): CallToolResult => ({ content: [{ type: 'text', text }], isError });

describe("the account's calls", () => {
  it('are calls of the hosted endpoint, whose answers say so, and an open comes with its dagboard', () => {
    const opened = toolCallOf({ resource_id: 'Prices' }, answered({ operation: ACCOUNT_TOOLS.open, call: 'o1', account: true, opened: OPENED }), {});
    expect(opened).toEqual({ operation: accountOperation(ACCOUNT_TOOLS.open), arguments: { resource_id: 'Prices' }, id: 'call:o1', account: { account: true, opened: OPENED } });
    expect(toolCallOf({}, answered({ operation: 'save_dagboard', call: 's1', account: true }), {})).toMatchObject({ operation: appOperation('save_dagboard'), account: { account: true } });
    // Only the hosted endpoint has them, and an open needs its dagboard
    expect(() => toolCallOf({}, answered({ operation: ACCOUNT_TOOLS.delete, call: 'd1' }), {})).toThrow(new NotACall(`dagboard.ai has no tool ${ACCOUNT_TOOLS.delete}.`));
    expect(() => toolCallOf({}, answered({ operation: ACCOUNT_TOOLS.open, call: 'o2', account: true }), {})).toThrow("gave no dagboard to open");
  });

  it('say what the user confirms, and an opened dagboard shows on its page', () => {
    const call = (name: string, args: Record<string, unknown>) => ({ operation: (appOperation(name) ?? accountOperation(name))!, arguments: args, account: { account: true as const } });
    expect(writeSummary(call('save_dagboard', { resource_id: 'Prices' }))).toBe(
      'Save the dagboard Prices to your dagboard.ai account, in place of any with its name, with the bricks of yours it uses.',
    );
    expect(writeSummary(call(ACCOUNT_TOOLS.rename, { resource_id: 'Prices', new_resource_id: 'Rates' }))).toBe('Rename the dagboard Prices to Rates in your dagboard.ai account.');
    expect(writeSummary(call(ACCOUNT_TOOLS.delete, { resource_id: 'Prices' }))).toBe(
      'Delete the dagboard Prices from your dagboard.ai account, everywhere you open it. Its bricks stay.',
    );
    expect(pageOf(call(ACCOUNT_TOOLS.open, { resource_id: 'Prices' }), { output: DAGBOARD, isError: false })).toBe('/dagboards/Prices');
    expect(pageOf(call(ACCOUNT_TOOLS.delete, { resource_id: 'Prices' }), { output: '{}', isError: false })).toBeUndefined();
  });

  it("name the user's own bricks a dagboard uses, with their code where the frame has it", async () => {
    expect(ownBricks(DAGBOARD)).toEqual(['double']);
    expect(ownBricks('{"dag": {"nodes": {"1": {"function": {"functionId": "b"}}, "2": {"function": {"functionId": "a"}}}}}')).toEqual(['a', 'b']);
    expect(ownBricks('not json')).toEqual([]);
    const functions = { get: vi.fn(async (id: string) => (id === '_private/double' ? { code: DOUBLE } : null)), saveTemp: vi.fn() };
    expect(await bricksOf(DAGBOARD, functions)).toEqual([{ name: 'double', code: DOUBLE }]);
    expect(await bricksOf('{"dag": {"nodes": {"1": {"function": {"functionId": "gone"}}}}}', functions)).toEqual([]);
  });
});

/** The frame, with a fake client that shows the app for a call, and fakes of the monoserver, the frame's bricks and the endpoint's app-only tools. */
function frame(args: Record<string, unknown>, structuredContent: Record<string, unknown>, server: (name: string, args: Record<string, unknown>) => CallToolResult = () => said('Done.')) {
  const told: string[] = [];
  const bridge = {
    host: { name: 'Claude' },
    toolArguments: Promise.resolve(args),
    toolResult: Promise.resolve(answered(structuredContent)),
    context: () => ({}),
    updateModelContext: vi.fn(async ({ text }: { text: string }) => void told.push(text)),
    sendMessage: vi.fn(async () => undefined),
  } as unknown as HostBridge;
  const run = vi.fn(async (name: string): Promise<RunOperationResult> =>
    name === 'save_dagboard' ? { output: '{"status":"saved","resource_id":"Prices"}', isError: false, made: { type: 'save_dagboard', id: 'mq.dagboard.Dagboard/_root/_private/Prices' } } : { output: `${name} output`, isError: false });
  const bricks = new Map<string, { code: string; metadata?: { runtimeEnvId: typeof PYODIDE } }>();
  const functions = {
    get: vi.fn(async (id: string) => bricks.get(id) ?? null),
    saveTemp: vi.fn(async (id: string, code: string, runtimeEnvId: typeof PYODIDE) => {
      bricks.set(id, { code, metadata: { runtimeEnvId } });
      return {};
    }),
  };
  const runtimes = { list: vi.fn(async () => [{ id: { org: '_root', bucket: 'lib', name: 'r' }, language: 'r' }, { id: PYODIDE, language: 'python' }]) };
  const calls_ = vi.fn(async (name: string, given: Record<string, unknown>) => server(name, given));
  const ids = new Set<string>();
  const navigate = vi.fn();
  const calls = createCalls({
    operations: { run },
    navigate,
    ran: { has: (id) => ids.has(id), add: (id) => void ids.add(id) },
    account: { server: calls_, functions, runtimes },
  });
  const step = () => calls.store.getState().entries[0]?.state.step;
  return { bridge, told, run, bricks, functions, server: calls_, navigate, calls, step };
}

const until = async (check: () => boolean) => {
  for (let n = 0; n < 50 && !check(); n++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  expect(check()).toBe(true);
};

describe('the runner, for the hosted endpoint', () => {
  it('saves to the account, with the bricks of the user\'s it uses, a save they confirmed once the frame saved it', async () => {
    const f = frame({ resource_id: 'Prices', dagboard_json: DAGBOARD }, { operation: 'save_dagboard', call: 's1', account: true }, () =>
      said('Saved "Prices" to your dagboard.ai account, with its brick double.'),
    );
    f.bricks.set('_private/double', { code: DOUBLE });
    const running = f.calls.runShown(f.bridge);
    await until(() => f.step() === 'confirm');
    expect(f.server).not.toHaveBeenCalled();
    f.calls.answer(1, true);
    await running;
    expect(f.run).toHaveBeenCalledWith('save_dagboard', { resource_id: 'Prices', dagboard_json: DAGBOARD });
    expect(f.server).toHaveBeenCalledWith(ACCOUNT_APP_TOOLS.save, { resource_id: 'Prices', dagboard_json: DAGBOARD, bricks: [{ name: 'double', code: DOUBLE }] });
    expect(f.told).toEqual([
      'dagboard.ai ran save_dagboard in the user\'s browser. Its output:\n{"status":"saved","resource_id":"Prices"}\nSaved "Prices" to your dagboard.ai account, with its brick double.',
    ]);
    expect(f.navigate).toHaveBeenCalledWith('/dagboards/Prices');
  });

  it("saves to the account the dagboard the frame saved by compute_dag's draft, as the frame's workspace has it", async () => {
    const f = frame({ resource_id: 'Prices', dagboard_json: null, draft: '0123456789ab' }, { operation: 'save_dagboard', call: 's4', account: true }, () => said('Saved.'));
    f.bricks.set('_private/double', { code: DOUBLE });
    const saving = f.run.getMockImplementation()!;
    f.run.mockImplementation(async (name: string) => (name === 'get_dagboard' ? { output: DAGBOARD, isError: false } : saving(name)));
    const running = f.calls.runShown(f.bridge);
    await until(() => f.step() === 'confirm');
    f.calls.answer(1, true);
    await running;
    expect(f.run).toHaveBeenCalledWith('save_dagboard', { resource_id: 'Prices', dagboard_json: null, draft: '0123456789ab' });
    expect(f.run).toHaveBeenCalledWith('get_dagboard', { resource_id: 'Prices' });
    expect(f.server).toHaveBeenCalledWith(ACCOUNT_APP_TOOLS.save, { resource_id: 'Prices', dagboard_json: DAGBOARD, bricks: [{ name: 'double', code: DOUBLE }] });
  });

  it('saves to the account the dagboard build_dagboard saved, under the name it saved it, as the frame\'s workspace has it, and nothing when it saved none', async () => {
    const f = frame({ resource_id: 'Prices', bricks: null, dagboard: JSON.parse(DAGBOARD) }, { operation: 'build_dagboard', call: 'b1', account: true }, () => said('Saved.'));
    f.bricks.set('_private/double', { code: DOUBLE });
    f.run.mockImplementation(async (name: string) =>
      name === 'get_dagboard' ? { output: DAGBOARD, isError: false }
        : { output: JSON.stringify({ summary: '', bricks: [], saved: true, resource_id: 'Prices 2' }), isError: false, made: { type: 'save_dagboard', id: 'mq.dagboard.Dagboard/_root/_private/Prices 2' } });
    const running = f.calls.runShown(f.bridge);
    await until(() => f.step() === 'confirm');
    f.calls.answer(1, true);
    await running;
    expect(f.run).toHaveBeenCalledWith('get_dagboard', { resource_id: 'Prices 2' });
    expect(f.server).toHaveBeenCalledWith(ACCOUNT_APP_TOOLS.save, { resource_id: 'Prices 2', dagboard_json: DAGBOARD, bricks: [{ name: 'double', code: DOUBLE }] });

    const unsaved = frame({ resource_id: 'Prices', bricks: null, dagboard: JSON.parse(DAGBOARD) }, { operation: 'build_dagboard', call: 'b2', account: true });
    unsaved.run.mockImplementation(async () => ({ output: JSON.stringify({ failures: [{ error: 'no' }], summary: '', bricks: [], saved: false }), isError: true }));
    const failing = unsaved.calls.runShown(unsaved.bridge);
    await until(() => unsaved.step() === 'confirm');
    unsaved.calls.answer(1, true);
    await failing;
    expect(unsaved.server).not.toHaveBeenCalled();
  });

  it("says when the account refused a save, which stays in the frame, and saves nothing to it when the user declines", async () => {
    const full = 'Your dagboard.ai storage is full. More storage comes with SU Subscription: https://dagboard.ai/pro';
    const f = frame({ resource_id: 'Prices', dagboard_json: DAGBOARD }, { operation: 'save_dagboard', call: 's2', account: true }, () => said(full, true));
    const running = f.calls.runShown(f.bridge);
    await until(() => f.step() === 'confirm');
    f.calls.answer(1, true);
    await running;
    expect(f.told[0]).toContain(`failed:\n{"status":"saved","resource_id":"Prices"}\nIt's saved in this conversation's app, but not to the user's dagboard.ai account: ${full}`);

    const declined = frame({ resource_id: 'Prices', dagboard_json: DAGBOARD }, { operation: 'save_dagboard', call: 's3', account: true });
    const asking = declined.calls.runShown(declined.bridge);
    await until(() => declined.step() === 'confirm');
    declined.calls.answer(1, false);
    await asking;
    expect(declined.run).not.toHaveBeenCalled();
    expect(declined.server).not.toHaveBeenCalled();
  });

  it("loads an opened dagboard and its bricks into the frame, the account's code in place of the frame's, and shows it", async () => {
    const f = frame({ resource_id: 'Prices' }, { operation: ACCOUNT_TOOLS.open, call: 'o1', account: true, opened: { ...OPENED, bricks: [...OPENED.bricks, { name: 'same', code: 'x' }] } });
    f.bricks.set('_private/double', { code: 'old code', metadata: { runtimeEnvId: { org: '_root', bucket: 'lib', name: 'mine' } as typeof PYODIDE } });
    f.bricks.set('_private/same', { code: 'x' });
    await f.calls.runShown(f.bridge);
    // No confirmation: it changes only the frame's copy
    expect(f.functions.saveTemp).toHaveBeenCalledTimes(1);
    expect(f.functions.saveTemp).toHaveBeenCalledWith('_private/double', DOUBLE, { org: '_root', bucket: 'lib', name: 'mine' });
    expect(f.run).toHaveBeenCalledWith('save_dagboard', { resource_id: 'Prices', dagboard_json: DAGBOARD });
    expect(f.server).not.toHaveBeenCalled();
    expect(f.navigate).toHaveBeenCalledWith('/dagboards/Prices');
    expect(f.told).toEqual([`dagboard.ai ran ${ACCOUNT_TOOLS.open} in the user's browser. Its output:\n${DAGBOARD}`]);

    // A brick the frame hasn't runs in its Python runtime
    const fresh = frame({ resource_id: 'Prices' }, { operation: ACCOUNT_TOOLS.open, call: 'o2', account: true, opened: OPENED });
    await fresh.calls.runShown(fresh.bridge);
    expect(fresh.functions.saveTemp).toHaveBeenCalledWith('_private/double', DOUBLE, PYODIDE);
  });

  it('renames or deletes in the account once the user confirms it, and says why the account refused', async () => {
    const f = frame({ resource_id: 'Prices', new_resource_id: 'Rates' }, { operation: ACCOUNT_TOOLS.rename, call: 'r1', account: true }, () =>
      said('{"status":"renamed","resource_id":"Rates"}'),
    );
    const renaming = f.calls.runShown(f.bridge);
    await until(() => f.step() === 'confirm');
    f.calls.answer(1, true);
    await renaming;
    expect(f.server).toHaveBeenCalledWith(ACCOUNT_APP_TOOLS.rename, { resource_id: 'Prices', new_resource_id: 'Rates' });
    expect(f.run).not.toHaveBeenCalled();
    expect(f.told).toEqual([`dagboard.ai ran ${ACCOUNT_TOOLS.rename} in the user's browser. Its output:\n{"status":"renamed","resource_id":"Rates"}`]);

    const refused = frame({ resource_id: 'Gone' }, { operation: ACCOUNT_TOOLS.delete, call: 'd1', account: true }, () => said('There\'s no dagboard "Gone"', true));
    const deleting = refused.calls.runShown(refused.bridge);
    await until(() => refused.step() === 'confirm');
    refused.calls.answer(1, true);
    await deleting;
    expect(refused.server).toHaveBeenCalledWith(ACCOUNT_APP_TOOLS.delete, { resource_id: 'Gone' });
    expect(refused.told[0]).toContain(`failed:\n${ACCOUNT_TOOLS.delete} failed: There's no dagboard "Gone"`);

    const declined = frame({ resource_id: 'Prices' }, { operation: ACCOUNT_TOOLS.delete, call: 'd2', account: true });
    const asking = declined.calls.runShown(declined.bridge);
    await until(() => declined.step() === 'confirm');
    declined.calls.answer(1, false);
    await asking;
    expect(declined.server).not.toHaveBeenCalled();
  });
});
