// The tools the server's instructions name: a line each for the tools an import and a change to a
// dagboard use, so that a client that has the model load each tool before it calls it loads them in
// one round, and a line saying compute_dag and save_dagboard validate first. Every tool named
// outside the usage section must be one the endpoint serves.
import { instructionSections, sectionIn, sectionMarkdown } from '@microquant/contracts/ai';
import { APP_RESOURCE_MIME_TYPE, APP_VARIANTS } from '@microquant/contracts/mcp-app';
import { describe, expect, it } from 'vitest';
import { createEndpoint, UI_EXTENSION } from '../src/endpoint.ts';

async function answer(method: string, params?: unknown): Promise<Record<string, unknown>> {
  const reply = await createEndpoint().handle({ jsonrpc: '2.0', id: 1, method, ...(params !== undefined && { params }) }, {});
  expect(reply?.error).toBeUndefined();
  return reply!.result as Record<string, unknown>;
}

async function instructionLines(params: unknown = { capabilities: {} }): Promise<string[]> {
  const { instructions } = (await answer('initialize', params)) as { instructions: string };
  const usage = sectionMarkdown(sectionIn(instructionSections[0]!, APP_VARIANTS));
  expect(instructions.startsWith(usage)).toBe(true);
  return instructions.slice(usage.length).split('\n').filter((line) => line !== '');
}

const lineWith = (lines: readonly string[], start: string) => {
  const found = lines.filter((line) => line.startsWith(start));
  expect(found).toHaveLength(1);
  return found[0]!;
};

const named = (line: string) => line.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [];

describe("the server's instructions", () => {
  it('name the tools an import uses, from start_import to import_bundle, in one line', async () => {
    const line = lineWith(await instructionLines(), 'An import uses ');
    expect(named(line)).toEqual([
      'start_import', 'analyze_code', 'read_code', 'analyze_project', 'read_code', 'analyze_sheet', 'read_sheet',
      'build_dagboard', 'create_functions', 'create_function', 'call_function', 'compute_dag', 'save_dagboard', 'import_bundle',
    ]);
    expect(line).toContain('analyze_code and read_code for a notebook or a Python module');
    expect(line).toContain("analyze_project and read_code for a project's zip");
    expect(line).toContain('analyze_sheet and read_sheet for an Excel workbook or a CSV file');
  });

  it('name the tools a change to a dagboard uses, in one line', async () => {
    const line = lineWith(await instructionLines(), 'A change to a dagboard uses ');
    expect(named(line)).toEqual(['get_dagboard', 'with_code', 'get_function', 'create_function', 'call_function', 'compute_dag', 'save_dagboard']);
  });

  it('say compute_dag and save_dagboard validate first, so validate_dagboard is only for a check without computing', async () => {
    const line = lineWith(await instructionLines(), 'compute_dag and save_dagboard validate the dagboard first');
    expect(line).toContain("so you needn't call validate_dagboard before them: it's only for a check without computing.");
  });

  it('name only tools the endpoint serves, and with_code, a parameter of get_dagboard', async () => {
    const { tools } = (await answer('tools/list')) as { tools: { name: string; inputSchema: { properties: Record<string, unknown> } }[] };
    const served = new Set(tools.map(({ name }) => name));
    expect(tools.find(({ name }) => name === 'get_dagboard')!.inputSchema.properties).toHaveProperty('with_code');
    for (const params of [{ capabilities: {} }, { capabilities: { extensions: { [UI_EXTENSION]: { mimeTypes: [APP_RESOURCE_MIME_TYPE] } } } }]) {
      const names = (await instructionLines(params)).flatMap(named).filter((name) => name !== 'with_code');
      expect(names.length).toBeGreaterThan(0);
      expect(names.filter((name) => !served.has(name))).toEqual([]);
    }
  });
});
