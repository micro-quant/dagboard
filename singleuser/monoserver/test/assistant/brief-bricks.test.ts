// The bricks in brief, as the model reads them: the chat's list_functions, which lists every brick
// with its docstring cut to its first sentence, as a conversion does and as an MCP app does, which
// gives only each brick's name where that list would be too long, and search_functions, which
// the chat and an MCP app offer, and which gives only the bricks whose name or docstring holds every
// word of its query, at most 20 of them, with how many more matched. The chat's instructions send
// the model to the search before the list.

import { RUN_OPERATION } from '@microquant/contracts/mcp-app';
import { describe, expect, it } from 'vitest';
import { calls, says, ScriptedEngine, type EnginePart, type EngineRequest } from '../../src/assistant/index.ts';
import { mcpListing } from '../../src/assistant/operations/brief.ts';
import { INSTRUCTIONS } from '../../src/assistant/service/chat.ts';
import { brickMeta, t } from '../engine/builders.ts';
import { libraryBrick } from '../hosts/fake-host.ts';
import { ASK, CREATE_THREAD, keyed, monoserver } from './setup.ts';

type Brief = { doc: string; inputs: string[]; outputs: string[]; runtime: string };
type Answer = { items: Record<string, Brief>; more?: number; note: string };

// A library brick that takes a string and gives one, with its docstring
function brick(library: string, path: string, doc: string) {
  const metadata = brickMeta({ text: t.str, times: t.series }, { '': t.str });
  metadata.doc = doc;
  return libraryBrick(library, path, metadata);
}

// A text brick, a brick whose docstring alone holds "upper", and 47 others that don't
const UPPERCASE = brick('brickutils', 'txt.uppercase', 'Make every letter of the text upper case.\n\nNumbers and punctuation stay as they are.');
const LIBRARY = [
  UPPERCASE,
  brick('brickutils', 'txt.title', 'Start each word with an Upper-case letter. Leaves the rest as it is.'),
  ...Array.from({ length: 48 }, (_, i) => brick('brickutils', `num.op${i}`, `Operation ${i} on the numbers.\n\nIt takes a series.`)),
];

// The tool results the model got back in a request: the parts of the conversation's last message
const results = (request: EngineRequest | undefined): Extract<EnginePart, { type: 'tool_result' }>[] =>
  (request?.messages.at(-1)?.parts ?? []).filter((part): part is Extract<EnginePart, { type: 'tool_result' }> => part.type === 'tool_result');

// Asks the chat one question, in which the model calls `tools`, and gives the results it got back
async function chat(library: ReturnType<typeof brick>[], ...tools: [string, Record<string, unknown>][]) {
  const engine = new ScriptedEngine([calls(...tools), says('Done.')]);
  const { client } = monoserver(engine.factory(), { library });
  const { thread } = (await client.unary(CREATE_THREAD, { initialMessage: '' })) as { thread: { id: string } };
  await client.unary(ASK, { threadId: thread.id, question: 'Which bricks change case?' }, { metadata: keyed() });
  return { engine, results: results(engine.requests[1]) };
}

// Runs an operation as the app in an AI client's frame does, over MCP
async function overMcp(library: ReturnType<typeof brick>[], name: string, args: Record<string, unknown>) {
  const { client } = monoserver(new ScriptedEngine([]).factory(), { library });
  return (await client.unary(RUN_OPERATION, { name, arguments: args })) as { output: string; isError: boolean };
}

describe("the chat's search_functions", () => {
  it('finds a brick by a word of its name or docstring, ignoring case, and gives each in brief, and none that misses it', async () => {
    const { results: [found] } = await chat(LIBRARY, ['search_functions', { query: 'upper' }]);
    expect(found!.isError).toBe(false);
    const answer = JSON.parse(found!.output) as Answer;
    // The brick whose name holds the word first, then the one whose docstring does
    expect(Object.keys(answer.items)).toEqual(['microquant/brickutils/txt.uppercase', 'microquant/brickutils/txt.title']);
    expect(answer.items['microquant/brickutils/txt.uppercase']).toEqual({
      doc: 'Make every letter of the text upper case.', inputs: ['text: scalar', 'times: series'], outputs: ['scalar'], runtime: 'microquant/pyodide',
    });
    expect(answer).not.toHaveProperty('more');
    expect(answer.note).toMatch(/get_function gives a brick's whole docstring/);
  });

  it('finds the bricks that hold every word of the query, and says so when none does', async () => {
    const { results: [both, none, empty] } = await chat(
      LIBRARY, ['search_functions', { query: 'Letter UPPER' }], ['search_functions', { query: 'upper median' }], ['search_functions', { query: '  ' }],
    );
    expect(Object.keys((JSON.parse(both!.output) as Answer).items)).toEqual(['microquant/brickutils/txt.uppercase', 'microquant/brickutils/txt.title']);
    expect(JSON.parse(none!.output)).toEqual({ items: {}, note: expect.stringContaining('No brick\'s name or docstring holds every word of "upper median"') });
    expect(empty).toMatchObject({ isError: true, output: expect.stringContaining('query has no word') });
  });

  it('gives 20 of the bricks when more match, and says how many more and how to narrow the search', async () => {
    const { results: [found] } = await chat(LIBRARY, ['search_functions', { query: 'num.op' }]);
    const answer = JSON.parse(found!.output) as Answer;
    expect(Object.keys(answer.items)).toHaveLength(20);
    expect(Object.keys(answer.items)[0]).toBe('microquant/brickutils/num.op0');
    expect(answer.more).toBe(28);
    expect(answer.note).toMatch(/^28 more bricks matched: add a word of the brick's name or of what it does to the query to narrow it\./);
  });

  it('answers briefly among many bricks with long docstrings', async () => {
    const long = (i: number) => `Step ${i} of the pipeline, on the prices.${' It keeps the index and the column names as they are.'.repeat(17)}`;
    const library = Array.from({ length: 300 }, (_, i) => brick('pipeline', i % 60 === 7 ? `prices.rolling_${i}` : `prices.step_${i}`, long(i)));
    expect(library.every(({ info }) => info.metadata!.doc.length >= 900)).toBe(true);
    const { output, isError } = await overMcp(library, 'search_functions', { query: 'rolling' });
    expect(isError).toBe(false);
    expect(Object.keys((JSON.parse(output) as Answer).items)).toHaveLength(5);
    expect(output.length).toBeLessThan(5000);
  });

  it('runs over MCP as in the chat, and refuses a query that is not a string', async () => {
    const { output, isError } = await overMcp(LIBRARY, 'search_functions', { query: 'uppercase' });
    expect(isError).toBe(false);
    expect(Object.keys((JSON.parse(output) as Answer).items)).toEqual(['microquant/brickutils/txt.uppercase']);
    await expect(overMcp(LIBRARY, 'search_functions', { query: 3 })).resolves.toEqual({ output: 'search_functions failed: query must be a string', isError: true });
  });
});

describe("the chat's list_functions", () => {
  it('lists every brick briefly, each docstring cut to its first sentence and at most 160 characters, and says get_function gives the rest', async () => {
    const rambling = brick('brickutils', 'txt.ramble', `${'A very long first sentence that goes on '.repeat(8)}and ends here. Then more.`);
    const { results: [listed] } = await chat([...LIBRARY, rambling], ['list_functions', {}]);
    const answer = JSON.parse(listed!.output) as Answer;
    expect(Object.keys(answer.items)).toHaveLength(LIBRARY.length + 1);
    expect(answer.items['microquant/brickutils/txt.uppercase']).toEqual({
      doc: 'Make every letter of the text upper case.', inputs: ['text: scalar', 'times: series'], outputs: ['scalar'], runtime: 'microquant/pyodide',
    });
    expect(answer.items['microquant/brickutils/txt.ramble']!.doc).toHaveLength(160);
    expect(answer.items['microquant/brickutils/txt.ramble']!.doc.endsWith('…')).toBe(true);
    expect(answer.note).toBe("Each brick's docstring is cut to its first sentence: get_function gives a brick's whole docstring, its inputs' types and fixtures, and its code.");
  });

});

describe('list_functions over MCP', () => {
  it("gives the chat's brief list of the same bricks, with the note that get_function gives the rest", async () => {
    const { results: [listed] } = await chat(LIBRARY, ['list_functions', {}]);
    const { output, isError } = await overMcp(LIBRARY, 'list_functions', {});
    expect(isError).toBe(false);
    expect(output).toBe(listed!.output);
    const answer = JSON.parse(output) as Answer;
    expect(Object.keys(answer.items)).toHaveLength(LIBRARY.length);
    expect(answer.items['microquant/brickutils/txt.uppercase']).toEqual({
      doc: 'Make every letter of the text upper case.', inputs: ['text: scalar', 'times: series'], outputs: ['scalar'], runtime: 'microquant/pyodide',
    });
    expect(answer.note).toMatch(/get_function gives a brick's whole docstring/);
  });

  it('gives each brick by its name alone, under its library, where the brief list would pass 40,000 characters', async () => {
    const library = Array.from({ length: 600 }, (_, i) =>
      brick(i < 400 ? 'brickutils' : 'examples', `prices.step_${i}`, `Step ${i} of the pipeline, on the prices, which keeps the index and the column names as they are.`));
    const { results: [listed] } = await chat(library, ['list_functions', {}]);
    expect(listed!.output.length).toBeGreaterThan(40_000);
    const { output, isError } = await overMcp(library, 'list_functions', {});
    expect(isError).toBe(false);
    expect(output.length).toBeLessThanOrEqual(40_000);
    const answer = JSON.parse(output) as { libraries: Record<string, string[]>; note: string };
    expect(Object.keys(answer.libraries)).toEqual(['microquant/brickutils', 'microquant/examples']);
    expect(answer.libraries['microquant/brickutils']).toHaveLength(400);
    expect(answer.libraries['microquant/examples']![0]).toBe('microquant/examples/prices.step_400');
    expect(Object.values(answer.libraries).flat()).toHaveLength(600);
    expect(output).not.toContain('Step 1 of the pipeline');
    expect(answer.note).toMatch(/^There are 600 bricks, too many to give each in brief/);
    expect(answer.note).toContain('search_functions');
    expect(answer.note).toContain('get_function');
  });

  it("gives each library's number of bricks, as whole JSON, where even their names would pass 40,000 characters", () => {
    const items = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [
      `${i % 2 === 0 ? 'brickutils' : 'examples'}/pipeline.prices.rolling_window_step_${i}`, { doc: 'A step.', inputs: [], outputs: [] },
    ]));
    items.double = { doc: 'Doubles x.', inputs: [], outputs: [] };
    const output = mcpListing(JSON.stringify({ items }));
    expect(output.length).toBeLessThanOrEqual(40_000);
    expect(JSON.parse(output)).toEqual({
      libraries: { brickutils: 1000, examples: 1000, workspace: 1 },
      note: expect.stringMatching(/^There are 2001 bricks, too many to list by name: .*search_functions.*get_function/),
    });
  });
});

describe("the chat's instructions", () => {
  it('send the model to search_functions before it lists every brick, and offer it as a tool', async () => {
    expect(INSTRUCTIONS).toContain(
      'To find a brick, or to check one you wrote, call search_functions with a word of its name or of what it does, before you list them all with list_functions',
    );
    const { engine } = await chat(LIBRARY, ['search_functions', { query: 'upper' }]);
    expect(engine.requests[0]!.instructions).toBe(INSTRUCTIONS);
    expect(engine.requests[0]!.tools.find(({ name }) => name === 'search_functions')).toMatchObject({ inputSchema: { required: ['query'] } });
  });
});
