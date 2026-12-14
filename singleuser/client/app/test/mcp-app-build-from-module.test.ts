// build_from_module in an AI client's frame, which an endpoint offers only with the one_file_build
// variant on: the app takes the call the endpoint's answer names, though its own tools don't list
// it; the user confirms the bricks that the module's functions marked @brick name and the dagboard,
// as for build_dagboard; a decline says nothing was created or saved; the page is the dagboard it
// saves; and it runs with the import's kept files, keeping what it built, as build_dagboard does.
// The app runs it, and has the monoserver give get_dagboard's as_module, only for a call that the
// endpoint marked with the variant, in its answer or in the relay's call message: the app's own
// tools, and any call without the mark, get what they get with the variant off.
import type { ImportFile } from '@microquant/contracts/code-import';
import { appOperation, appOperationIn, BUILD_FROM_MODULE, ONE_FILE_BUILD, type RunOperationResult } from '@microquant/contracts/mcp-app';
import { describe, expect, it, vi } from 'vitest';
import {
  APP_TOOLS, declinedContext, doneSummary, NotACall, pageOf, toolCallOf, writeSummary, type ToolCall,
} from '../src/mcp-app/calls.ts';
import { startLocalAi } from '../src/local-ai/local-ai.ts';
import { LOCAL_AI_KEYS, localAiStore } from '../src/local-ai/settings.ts';
import { keptFiles } from '../src/mcp-app/import-files.ts';
import { createCalls } from '../src/mcp-app/runner.ts';
import { fakeOpen, memoryStorage, type FakeSocket } from './fake-relay.ts';
import { operate } from '../src/mcp-app/runner/operate.ts';

const MODULE = [
  'from dagboard import brick, number, tab',
  '',
  '',
  '@brick',
  'def sales() -> float:',
  '    """The sales."""',
  '    return 1.0',
  '',
  '',
  'def helper() -> float:',
  '    return 2.0',
  '',
  '',
  '@brick',
  'def totals(sales: float) -> float:',
  '    """Twice the sales."""',
  '    return 2 * sales',
  '',
  '',
  'tab("Sales", number("Total", totals(sales)))',
  '',
].join('\n');

const MARK = [ONE_FILE_BUILD];
const call = (args: Record<string, unknown>): ToolCall => ({ operation: appOperationIn(BUILD_FROM_MODULE, MARK)!, arguments: args, variants: MARK });
const ARGS = { resource_id: 'sales', module: MODULE, runtime: null };
const SAVED: RunOperationResult = {
  output: JSON.stringify({ summary: 'Created all 2 bricks.', bricks: [], saved: true, resource_id: 'sales' }),
  isError: false,
  made: { type: 'save_dagboard', id: 'mq.dagboard.Dagboard/_root/_private/sales' },
  built: { bricks: ['_private/sales', '_private/totals'], dagboards: { sales: 'sales' } },
};

describe('build_from_module in the frame', () => {
  it("is a call the app takes from the endpoint's answer marked with the variant, though its own tools don't list it", () => {
    expect(APP_TOOLS.map(({ name }) => name)).not.toContain(BUILD_FROM_MODULE);
    const answer = { content: [{ type: 'text' as const, text: 'Runs in the frame.' }], structuredContent: { operation: BUILD_FROM_MODULE, call: 'm1', variants: MARK }, isError: false };
    expect(toolCallOf(ARGS, answer, {})).toEqual({ ...call(ARGS), id: 'call:m1' });
  });

  it("isn't a call of an answer without the mark, as for any tool the app hasn't", () => {
    for (const structuredContent of [{ operation: BUILD_FROM_MODULE, call: 'm1' }, { operation: BUILD_FROM_MODULE, call: 'm1', variants: ['compute_validates'] }]) {
      const answer = { content: [{ type: 'text' as const, text: 'Runs in the frame.' }], structuredContent, isError: false };
      expect(() => toolCallOf(ARGS, answer, {})).toThrow(new NotACall('dagboard.ai has no tool build_from_module.'));
    }
    // A client that names the tool it rendered the app for, with no answer of the endpoint's, gets the same
    expect(() => toolCallOf(ARGS, { content: [], isError: false }, { toolInfo: { tool: { name: BUILD_FROM_MODULE } } } as never)).toThrow(new NotACall('dagboard.ai has no tool build_from_module.'));
    // And a marked one of a tool there's none of is still none
    expect(() => toolCallOf({}, { content: [], structuredContent: { operation: 'drop_tables', call: 'd1', variants: MARK }, isError: false }, {})).toThrow(new NotACall('dagboard.ai has no tool drop_tables.'));
  });

  it('has the user confirm the bricks its module marks @brick and the dagboard, as build_dagboard does', () => {
    expect(writeSummary(call(ARGS))).toBe('Create the Logic Bricks sales and totals and save the dagboard sales in your workspace.');
    expect(writeSummary(call({ ...ARGS, module: '' }))).toBe('Compute and save the dagboard sales in your workspace.');
  });

  it('tells the model a decline created nothing and saved nothing', () => {
    expect(declinedContext(call(ARGS))).toBe("The user declined build_from_module, so dagboard.ai didn't run it. None of its bricks was created, and no dagboard was saved.");
  });

  it("opens the dagboard it saves, and says it's built", () => {
    expect(pageOf(call(ARGS))).toBe('/dagboards/sales');
    expect(pageOf(call(ARGS), SAVED)).toBe('/dagboards/sales');
    expect(pageOf(call(ARGS), { ...SAVED, isError: true })).toBeUndefined();
    expect(doneSummary(call(ARGS), SAVED)).toBe('Built the dagboard sales.');
  });

  it("runs with the import's kept files and what its builds made, and keeps what it built", async () => {
    const files: ImportFile[] = [{ name: 'sales.py', data: new TextEncoder().encode(MODULE) }];
    const kept = keptFiles(undefined);
    await kept.put(files);
    const run = vi.fn(async () => SAVED);
    const result = await operate(call(ARGS), undefined, undefined, { operations: { run } as never, kept, side: undefined });
    expect(result).toEqual(SAVED);
    expect(run).toHaveBeenCalledWith(BUILD_FROM_MODULE, ARGS, expect.objectContaining({ files, variants: MARK }));
    expect(await kept.built()).toEqual(SAVED.built);
  });

  it("passes the monoserver get_dagboard's mark, and nothing more for a call without it, as_module or not", async () => {
    const run = vi.fn(async () => ({ output: '{}', isError: false }));
    const with_ = { operations: { run } as never, kept: keptFiles(undefined), side: undefined };
    const args = { resource_id: 'sales', with_code: null, as_module: true };
    await operate({ operation: appOperation('get_dagboard')!, arguments: args }, undefined, undefined, with_);
    expect(run).toHaveBeenLastCalledWith('get_dagboard', args);
    const signal = new AbortController().signal;
    await operate({ operation: appOperation('get_dagboard')!, arguments: args }, undefined, signal, with_);
    expect(run).toHaveBeenLastCalledWith('get_dagboard', args, { signal });
    await operate({ operation: appOperation('get_dagboard')!, arguments: args, variants: MARK }, undefined, undefined, with_);
    expect(run).toHaveBeenLastCalledWith('get_dagboard', args, { variants: MARK });
  });
});

describe("build_from_module through the app's own tools and the relay", () => {
  const runner = () => {
    const run = vi.fn(async () => SAVED);
    return { run, calls: createCalls({ operations: { run }, navigate: vi.fn(), ran: { has: () => false, add: () => {} }, kept: keptFiles(undefined) }) };
  };

  it("isn't one of the app's own tools, which answer it as any tool there's none of", async () => {
    const { run, calls } = runner();
    expect(calls.tools.list().map(({ name }) => name)).not.toContain(BUILD_FROM_MODULE);
    await expect(calls.tools.call(BUILD_FROM_MODULE, ARGS)).rejects.toThrow(new Error('dagboard.ai has no tool build_from_module'));
    await expect(calls.tools.call('drop_tables', {})).rejects.toThrow(new Error('dagboard.ai has no tool drop_tables'));
    expect(run).not.toHaveBeenCalled();
  });

  it('runs a relayed call only with the mark, as any tool there is none of without it', async () => {
    const { run, calls } = runner();
    const refused = { text: 'dagboard.ai has no tool build_from_module.', isError: true };
    await expect(calls.relayed(BUILD_FROM_MODULE, ARGS)).resolves.toEqual(refused);
    await expect(calls.relayed(BUILD_FROM_MODULE, ARGS, { confirm: true, variants: [] })).resolves.toEqual(refused);
    await expect(calls.relayed(BUILD_FROM_MODULE, ARGS, { confirm: true, variants: ['compute_validates'] })).resolves.toEqual(refused);
    expect(run).not.toHaveBeenCalled();
    expect(calls.store.getState().entries).toEqual([]);

    const building = calls.relayed(BUILD_FROM_MODULE, ARGS, { confirm: true, variants: MARK });
    for (let n = 0; n < 50 && calls.store.getState().entries[0]?.state.step !== 'confirm'; n++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(calls.store.getState().entries[0]?.state.step).toBe('confirm');
    calls.answer(1, true);
    await expect(building).resolves.toEqual({ text: SAVED.output, isError: false });
    expect(run).toHaveBeenCalledWith(BUILD_FROM_MODULE, ARGS, { variants: MARK });
  });
});

describe("build_from_module from the local server's relay, in the app's tab", () => {
  it("runs the call message's mark, refuses one without it, and reads the page again after the build", async () => {
    const run = vi.fn(async () => SAVED);
    const changed = vi.fn();
    const storage = memoryStorage();
    storage.setItem(LOCAL_AI_KEYS.on, 'on');
    storage.setItem(LOCAL_AI_KEYS.token, 'token');
    const sockets: FakeSocket[] = [];
    const local = startLocalAi({
      operations: { run }, navigate: vi.fn(), changed, settings: localAiStore(storage as unknown as Storage, undefined), open: fakeOpen(sockets), relayOrigin: null,
    });
    try {
      const socket = sockets.at(-1)!;
      socket.accept();
      socket.receive({ type: 'ready' });
      const settled = async (id: string) => {
        for (let n = 0; n < 50 && !socket.sent.some((message) => (message as { id?: string }).id === id); n++) {
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        return socket.sent.find((message) => (message as { id?: string }).id === id);
      };
      socket.receive({ type: 'call', id: 'c1', name: BUILD_FROM_MODULE, arguments: ARGS, confirm: true, readOnly: false });
      expect(await settled('c1')).toEqual({ type: 'result', id: 'c1', text: 'dagboard.ai has no tool build_from_module.', isError: true });
      expect(changed).not.toHaveBeenCalled();

      socket.receive({ type: 'call', id: 'c2', name: BUILD_FROM_MODULE, arguments: ARGS, confirm: true, readOnly: false, variants: MARK });
      for (let n = 0; n < 50 && local.calls.store.getState().entries[0]?.state.step !== 'confirm'; n++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      local.calls.answer(local.calls.store.getState().entries[0]!.key, true);
      expect(await settled('c2')).toEqual({ type: 'result', id: 'c2', text: SAVED.output, isError: false });
      expect(run).toHaveBeenCalledWith(BUILD_FROM_MODULE, ARGS, { signal: expect.any(AbortSignal), variants: MARK });
      expect(changed).toHaveBeenCalledTimes(1);
    } finally {
      local.connection.close();
    }
  });
});
