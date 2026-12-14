// The build guide that start_import gives an AI client's model in place of the full sections: its
// worked example is a dagboard the app builds as it is, written as the guide says, with the slots
// and the layout modes the engine fills left out.

import { importCode } from '@microquant/contracts/ai';
import { RUN_OPERATION, type RunOperationResult } from '@microquant/contracts/mcp-app';
import { describe, expect, it } from 'vitest';
import { ScriptedEngine } from '../../src/assistant/index.ts';
import { monoserver, TAXED_ORDERS_CODE } from './setup.ts';

const guide = importCode.mcp.instructions.find(({ id }) => id === 'build-guide')!.markdown.join('\n');

describe("the build guide's worked example", () => {
  it('builds, computes every node and saves, with build_dagboard, from a brick that takes the tax rate', async () => {
    const example = /```json\n([\s\S]*?)\n```/.exec(guide)?.[1];
    expect(example).toBeDefined();
    const dagboard = JSON.parse(example!) as Record<string, unknown>;
    const { client } = monoserver(new ScriptedEngine([]).factory());
    const result = (await client.unary(RUN_OPERATION, {
      name: 'build_dagboard',
      arguments: { resource_id: 'sales', bricks: [{ name: 'revenue', code: TAXED_ORDERS_CODE, runtime: 'microquant/pyodide' }], dagboard, detail: true },
    })) as RunOperationResult;
    expect(result.isError, result.output).toBe(false);
    const built = JSON.parse(result.output) as { saved: boolean; nodes: { id: number; status: string }[] };
    expect(built.saved).toBe(true);
    expect(built.nodes.map(({ id, status }) => [id, status])).toEqual([[1, 'computed'], [2, 'computed'], [3, 'computed']]);
  });
});
