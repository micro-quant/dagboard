// build_from_module in an AI client's frame, which an endpoint offers only with the one_file_build
// variant on: the app takes the call the endpoint's answer names, though its own tools don't list
// it; the user confirms the bricks that the module's functions marked @brick name and the dagboard,
// as for build_dagboard; a decline says nothing was created or saved; the page is the dagboard it
// saves; and it runs with the import's kept files, keeping what it built, as build_dagboard does.
// With the variant off, which an answer or a relayed call that names no variant says, the app runs
// no build_from_module, whether the endpoint's answer, the app's own tools or the relay names it,
// and get_dagboard runs without as_module, as before the variant.
import type { ImportFile } from '@microquant/contracts/code-import';
import { appOperation, appOperationIn, BUILD_FROM_MODULE, ONE_FILE_BUILD, type RunOperationResult } from '@microquant/contracts/mcp-app';
import { describe, expect, it, vi } from 'vitest';
import {
  APP_TOOLS, declinedContext, doneSummary, NotACall, pageOf, toolCallOf, writeSummary, type ToolCall,
} from '../src/mcp-app/calls.ts';
import { keptFiles } from '../src/mcp-app/import-files.ts';
import { createCalls } from '../src/mcp-app/runner.ts';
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

const ON = [ONE_FILE_BUILD];
const call = (args: Record<string, unknown>): ToolCall => ({ operation: appOperationIn(BUILD_FROM_MODULE, ON)!, arguments: args, variants: ON });
const answer = (structuredContent: Record<string, unknown>) => ({ content: [{ type: 'text' as const, text: 'Runs in the frame.' }], structuredContent, isError: false });
const ARGS = { resource_id: 'sales', module: MODULE, runtime: null };
const SAVED: RunOperationResult = {
  output: JSON.stringify({ summary: 'Created all 2 bricks.', bricks: [], saved: true, resource_id: 'sales' }),
  isError: false,
  made: { type: 'save_dagboard', id: 'mq.dagboard.Dagboard/_root/_private/sales' },
  built: { bricks: ['_private/sales', '_private/totals'], dagboards: { sales: 'sales' } },
};

describe('build_from_module in the frame', () => {
  it("is a call the app takes from the endpoint's answer, though its own tools don't list it", () => {
    expect(APP_TOOLS.map(({ name }) => name)).not.toContain(BUILD_FROM_MODULE);
    expect(toolCallOf(ARGS, answer({ operation: BUILD_FROM_MODULE, call: 'm1', variants: ON }), {})).toEqual({ ...call(ARGS), id: 'call:m1' });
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
    expect(run).toHaveBeenCalledWith(BUILD_FROM_MODULE, ARGS, expect.objectContaining({ files, variants: ON }));
    expect(await kept.built()).toEqual(SAVED.built);
  });

  it('runs get_dagboard with as_module, and says the variant is on, for an endpoint that turned it on', async () => {
    const args = { resource_id: 'sales', with_code: null, as_module: true };
    const shown = toolCallOf(args, answer({ operation: 'get_dagboard', call: 'g1', variants: ON }), {});
    expect(shown).toEqual({ operation: appOperation('get_dagboard'), arguments: args, id: 'call:g1', variants: ON });
    const run = vi.fn(async () => ({ output: '{}', isError: false }));
    await operate(shown, undefined, undefined, { operations: { run } as never, kept: keptFiles(undefined), side: undefined });
    expect(run).toHaveBeenCalledWith('get_dagboard', args, { variants: ON });
  });
});

describe('build_from_module with the variant off', () => {
  const runner = () => {
    const run = vi.fn(async (name: string) => ({ output: `${name} output`, isError: false }));
    const ids = new Set<string>();
    const calls = createCalls({ operations: { run }, navigate: vi.fn(), ran: { has: (id) => ids.has(id), add: (id) => void ids.add(id) }, kept: keptFiles(undefined) });
    return { run, calls };
  };

  it("is no call the app takes from an endpoint's answer that names no variant, or another", () => {
    for (const variants of [undefined, [], ['engine_fills']]) {
      expect(() => toolCallOf(ARGS, answer({ operation: BUILD_FROM_MODULE, call: 'm1', ...(variants !== undefined && { variants }) }), {})).toThrow(
        new NotACall('dagboard.ai has no tool build_from_module.'),
      );
    }
    // Nor from the client's context, when the answer names no operation
    expect(() => toolCallOf(ARGS, { content: [], isError: false }, { toolInfo: { tool: { name: BUILD_FROM_MODULE } } } as never)).toThrow(NotACall);
  });

  it("is refused by name through the app's own tools and through the relay, and runs nothing", async () => {
    const { run, calls } = runner();
    await expect(calls.tools.call(BUILD_FROM_MODULE, ARGS)).rejects.toThrow('dagboard.ai has no tool build_from_module');
    await expect(calls.relayed(BUILD_FROM_MODULE, ARGS)).resolves.toEqual({ text: 'dagboard.ai has no tool build_from_module.', isError: true });
    await expect(calls.relayed(BUILD_FROM_MODULE, ARGS, { variants: ['nope'] })).resolves.toEqual({ text: 'dagboard.ai has no tool build_from_module.', isError: true });
    expect(run).not.toHaveBeenCalled();
    expect(calls.store.getState().entries).toEqual([]);
  });

  it('runs get_dagboard without as_module, wherever the call comes from', async () => {
    const args = { resource_id: 'sales', with_code: null, as_module: true };
    const plain = { resource_id: 'sales', with_code: null };
    expect(toolCallOf(args, answer({ operation: 'get_dagboard', call: 'g1' }), {})).toEqual({ operation: appOperation('get_dagboard'), arguments: plain, id: 'call:g1' });
    const { run, calls } = runner();
    await calls.tools.call('get_dagboard', args);
    await calls.relayed('get_dagboard', args);
    expect(run.mock.calls).toEqual([['get_dagboard', plain], ['get_dagboard', plain]]);
  });

  it('runs on the relay when the call says the variant is on', async () => {
    const { run, calls } = runner();
    await calls.relayed('get_dagboard', { resource_id: 'sales', as_module: true }, { variants: ON });
    expect(run).toHaveBeenCalledWith('get_dagboard', { resource_id: 'sales', as_module: true }, { variants: ON });
  });
});
