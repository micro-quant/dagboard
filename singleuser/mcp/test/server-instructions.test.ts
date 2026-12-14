// The server's instructions, which a client sends with every request, so they're short: a line for
// the build path, from start_import, whose answer gives the build guide, so a build calls no
// read_instructions first, to build_dagboard, and a line for the change path, from get_dagboard, each
// naming the tools it uses, so that a client that has the model load each tool before it calls it
// loads them in one round. Every tool they name must be one the endpoint serves, and what they leave
// out stays where the model reads it: in read_instructions' sections and the tools' descriptions.
import { importCode, instructionSections, sectionIn, sectionMarkdown } from '@microquant/contracts/ai';
import { APP_RESOURCE_MIME_TYPE, APP_VARIANTS, importInstructions } from '@microquant/contracts/mcp-app';
import { describe, expect, it } from 'vitest';
import { createEndpoint, MAX_SERVER_INSTRUCTIONS, serverInstructions, UI_EXTENSION } from '../src/endpoint.ts';

async function answer(method: string, params?: unknown): Promise<Record<string, unknown>> {
  const reply = await createEndpoint().handle({ jsonrpc: '2.0', id: 1, method, ...(params !== undefined && { params }) }, {});
  expect(reply?.error).toBeUndefined();
  return reply!.result as Record<string, unknown>;
}

const SHOWS_APPS = { capabilities: { extensions: { [UI_EXTENSION]: { mimeTypes: [APP_RESOURCE_MIME_TYPE] } } } };

async function instructionLines(params: unknown = { capabilities: {} }): Promise<string[]> {
  const { instructions } = (await answer('initialize', params)) as { instructions: string };
  return instructions.split('\n').filter((line) => line !== '');
}

const lineWith = (lines: readonly string[], start: string) => {
  const found = lines.filter((line) => line.startsWith(start));
  expect(found).toHaveLength(1);
  return found[0]!;
};

const named = (line: string) => line.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [];

type Tool = { name: string; description: string; inputSchema: { properties: Record<string, unknown> } };
const tools = async (): Promise<Tool[]> => ((await answer('tools/list')) as { tools: Tool[] }).tools;

describe("the server's instructions", () => {
  it(`are at most ${MAX_SERVER_INSTRUCTIONS} characters, whether or not the client shows apps, and name start_import, build_dagboard and get_dagboard`, async () => {
    expect(MAX_SERVER_INSTRUCTIONS).toBe(1200);
    for (const params of [{ capabilities: {} }, SHOWS_APPS]) {
      const { instructions } = (await answer('initialize', params)) as { instructions: string };
      expect(instructions.length).toBeLessThanOrEqual(MAX_SERVER_INSTRUCTIONS);
      for (const tool of ['start_import', 'build_dagboard', 'get_dagboard']) expect(named(instructions)).toContain(tool);
    }
    // With room for an app's address longer than dagboard.ai's own
    expect(serverInstructions('http://127.0.0.1:5173/dagboard/').length).toBeLessThanOrEqual(MAX_SERVER_INSTRUCTIONS);
  });

  it('name the tools a build uses, from start_import to build_dagboard, in one line, and ask for no read_instructions before it', async () => {
    const line = lineWith(await instructionLines(), 'Build: ');
    expect(named(line)).toEqual(['start_import', 'read_instructions', 'build_dagboard', 'read_code', 'read_sheet']);
    expect(line).toContain("a notebook, a module, a project's zip, a workbook or a CSV file, call start_import first");
    expect(line).toContain("Its answer gives a build guide, the file's analysis and the import's steps, so you needn't call read_instructions.");
    const all = (await instructionLines()).join('\n');
    expect(all).not.toMatch(/before you (make|build)[^.]*call read_instructions/i);
    expect(all).not.toContain('call read_instructions once in the conversation');
  });

  it('name the tools a change to a dagboard uses, in one line, with the sections it reads', async () => {
    const line = lineWith(await instructionLines(), 'Change: ');
    expect(named(line)).toEqual(['get_dagboard', 'with_code', 'read_instructions', 'create_function', 'compute_dag', 'save_dagboard']);
  });

  it('say compute_dag and save_dagboard validate first, as validate_dagboard says, so it needs no call before them', async () => {
    const line = lineWith(await instructionLines(), 'Change: ');
    expect(line).toContain('then create_function, compute_dag and save_dagboard: the last two validate first.');
    const validate = (await tools()).find(({ name }) => name === 'validate_dagboard')!;
    expect(validate.description).toContain("compute_dag and save_dagboard validate it first and give the same bad nodes, so you don't need this before them");
  });

  it("have a client that loads each tool before calling it load a path's tools together", async () => {
    for (const params of [{ capabilities: {} }, SHOWS_APPS]) {
      expect(await instructionLines(params)).toContain("If this client has you load a tool before calling it, load a path's tools together.");
    }
  });

  it('send the model to search_functions before list_functions, whose answer is long', async () => {
    expect(lineWith(await instructionLines(), 'read_instructions gives the other sections too')).toContain(
      'Find a brick with search_functions before list_functions, whose answer is long.',
    );
  });

  it('name only tools the endpoint serves, and with_code, a parameter of get_dagboard', async () => {
    const served = await tools();
    expect(served.find(({ name }) => name === 'get_dagboard')!.inputSchema.properties).toHaveProperty('with_code');
    for (const params of [{ capabilities: {} }, SHOWS_APPS]) {
      const names = (await instructionLines(params)).flatMap(named).filter((name) => name !== 'with_code');
      expect(names.length).toBeGreaterThan(0);
      expect(names.filter((name) => !served.some((tool) => tool.name === name))).toEqual([]);
    }
  });

  it("leave the rest where the model reads it: Using the operations in read_instructions, and the files' tools in start_import's instructions", async () => {
    expect(lineWith(await instructionLines(), 'read_instructions gives the other sections too')).toContain('such as operations');
    const usage = await answer('tools/call', { name: 'read_instructions', arguments: { sections: ['operations'] } });
    expect((usage.content as { text: string }[])[0]!.text).toBe(sectionMarkdown(sectionIn(instructionSections[0]!, APP_VARIANTS)));
    // The tools that read an import's files, each for its kind, and those it builds with
    for (const specialist of importCode.specialists) {
      const instructions = importInstructions(specialist, APP_VARIANTS);
      for (const tool of ['analyze_code', 'read_code', 'analyze_project', 'analyze_sheet', 'read_sheet', 'build_dagboard', 'create_functions', 'import_bundle']) {
        expect(instructions, `${specialist.id}: ${tool}`).toContain(tool);
      }
    }
    // A brick whose code get_dagboard leaves out
    expect((await tools()).find(({ name }) => name === 'get_dagboard')!.description).toContain("you then needn't call get_function for them");
  });
});
