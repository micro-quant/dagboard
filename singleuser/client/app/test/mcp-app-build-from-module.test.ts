// build_from_module in an AI client's frame, which an endpoint offers only with the one_file_build
// variant on: the app takes the call the endpoint's answer names, though its own tools don't list
// it; the user confirms the bricks that the module's functions marked @brick name and the dagboard,
// as for build_dagboard; a decline says nothing was created or saved; the page is the dagboard it
// saves; and it runs with the import's kept files, keeping what it built, as build_dagboard does.
import type { ImportFile } from '@microquant/contracts/code-import';
import { appOperation, BUILD_FROM_MODULE, type RunOperationResult } from '@microquant/contracts/mcp-app';
import { describe, expect, it, vi } from 'vitest';
import {
  APP_TOOLS, declinedContext, doneSummary, pageOf, toolCallOf, writeSummary, type ToolCall,
} from '../src/mcp-app/calls.ts';
import { keptFiles } from '../src/mcp-app/import-files.ts';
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

const call = (args: Record<string, unknown>): ToolCall => ({ operation: appOperation(BUILD_FROM_MODULE)!, arguments: args });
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
    expect(toolCallOf(ARGS, { content: [{ type: 'text', text: 'Runs in the frame.' }], structuredContent: { operation: BUILD_FROM_MODULE, call: 'm1' }, isError: false }, {})).toEqual({
      ...call(ARGS), id: 'call:m1',
    });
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
    expect(run).toHaveBeenCalledWith(BUILD_FROM_MODULE, ARGS, expect.objectContaining({ files }));
    expect(await kept.built()).toEqual(SAVED.built);
  });
});
