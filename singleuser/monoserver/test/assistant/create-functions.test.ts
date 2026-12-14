// create_functions, which only an MCP app offers, as the app in an AI client's frame runs it once
// the user confirmed it: each brick saved by create_function's own run, as the user's own, with
// create_function's answer or refusal for each, in order; one brick's failure stops none of the
// others, and the answer opens with how many were created and which failed; bad arguments create
// nothing, and say which rule they break. The chat doesn't offer it.

import { RUN_OPERATION } from '@microquant/contracts/mcp-app';
import { describe, expect, it } from 'vitest';
import { ScriptedEngine } from '../../src/assistant/index.ts';
import { TOOLS } from '../../src/assistant/service/chat.ts';
import { DOUBLE_CODE, monoserver } from './setup.ts';

type Result = { output: string; isError: boolean; made?: { type: string; id: string } };
type Answer = { summary: string; results: Record<string, unknown>[] };

const RUNTIME = 'microquant/pyodide';
const TRIPLE_CODE = 'def handle(x):\n    return 3 * x\n';
const HALF_CODE = 'def handle(x):\n    return x / 2\n';

function workspace() {
  const { client } = monoserver(new ScriptedEngine([]).factory());
  const run = async (name: string, args: Record<string, unknown>) => (await client.unary(RUN_OPERATION, { name, arguments: args })) as Result;
  // A brick's code, as get_function gives it, or undefined where there's no such brick
  const code = async (name: string) => {
    const { output, isError } = await run('get_function', { function_id: name });
    return isError ? undefined : (JSON.parse(output) as { code: string }).code;
  };
  return { run, code };
}

const brick = (name: string, code = DOUBLE_CODE, runtime = RUNTIME) => ({ name, code, runtime });

describe('create_functions over MCP', () => {
  it("saves every brick as the user's own, and answers create_function's result for each, in order", async () => {
    const { run, code } = workspace();
    const result = await run('create_functions', { bricks: [brick('double'), brick('triple', TRIPLE_CODE), brick('math.half', HALF_CODE)] });
    expect(result.isError).toBe(false);
    // The app opens the first brick it made
    expect(result.made).toEqual({ type: 'create_function', id: '_private/double' });
    const answer = JSON.parse(result.output) as Answer;
    expect(answer.summary).toBe('Created all 3 bricks.');
    // Each goes on with the brick's run on its fixtures (create-function-fixtures.test.ts)
    expect(answer.results).toMatchObject([
      { name: 'double', status: 'created', function_id: 'double' },
      { name: 'triple', status: 'created', function_id: 'triple' },
      { name: 'math.half', status: 'created', function_id: 'math.half' },
    ]);
    // Each entry is create_function's own answer, by the name the other operations take
    const { run: runAlone } = workspace();
    expect(JSON.parse((await runAlone('create_function', brick('double'))).output)).toMatchObject({ status: 'created', function_id: 'double' });
    expect(await code('double')).toBe(DOUBLE_CODE);
    expect(await code('triple')).toBe(TRIPLE_CODE);
    expect(await code('math.half')).toBe(HALF_CODE);
    const listed = JSON.parse((await run('list_functions', {})).output) as { items: Record<string, unknown> };
    expect(Object.keys(listed.items)).toEqual(expect.arrayContaining(['double', 'triple', 'math.half']));
  });

  it("creates the others when one brick's name is taken, leaves the user's brick as it was, and gives create_function's refusal for it", async () => {
    const { run, code } = workspace();
    await run('create_function', brick('triple', TRIPLE_CODE));
    const refused = await run('create_function', brick('triple', HALF_CODE));
    expect(refused.isError).toBe(true);

    const result = await run('create_functions', { bricks: [brick('double'), brick('triple', HALF_CODE), brick('half', HALF_CODE)] });
    expect(result.isError).toBe(true);
    const answer = JSON.parse(result.output) as Answer;
    expect(answer.results).toMatchObject([
      { name: 'double', status: 'created', function_id: 'double' },
      { name: 'triple', status: 'failed', error: refused.output.replace(/^create_function failed: /, '') },
      { name: 'half', status: 'created', function_id: 'half' },
    ]);
    expect(await code('double')).toBe(DOUBLE_CODE);
    expect(await code('half')).toBe(HALF_CODE);
    expect(await code('triple')).toBe(TRIPLE_CODE);
  });

  it('opens with how many bricks were created and names each that failed, and says when none was', async () => {
    const { run, code } = workspace();
    await run('create_function', brick('double'));

    const some = await run('create_functions', { bricks: [brick('double'), brick('triple', TRIPLE_CODE), brick('odd', DOUBLE_CODE, 'microquant')] });
    expect(some.isError).toBe(true);
    expect(some.output).toMatch(/^\{"summary":"Created 1 of 3 bricks\. Failed, so not created: double, odd\. Each one's error is in results\."/);
    const { results } = JSON.parse(some.output) as Answer;
    expect(results.map(({ name, status }) => [name, status])).toEqual([['double', 'failed'], ['triple', 'created'], ['odd', 'failed']]);
    expect(results[2]!.error).toMatch(/runtime/);
    expect(await code('odd')).toBeUndefined();

    const none = await run('create_functions', { bricks: [brick('double'), brick('triple')] });
    expect(none.isError).toBe(true);
    expect(none.made).toBeUndefined();
    const answer = JSON.parse(none.output) as Answer;
    expect(answer.summary).toBe("No brick was created: all 2 failed: double, triple. Each one's error is in results.");
    expect(answer.results).toHaveLength(2);
    expect(JSON.parse((await run('create_functions', { bricks: [brick('triple')] })).output)).toMatchObject({
      summary: "No brick was created: triple failed. Its error is in results.",
    });
  });

  it('creates nothing for bad arguments, and says which rule they break', async () => {
    const { run, code } = workspace();
    const seven = Array.from({ length: 7 }, (_, i) => brick(`b${i}`));
    for (const [bricks, rule] of [
      [undefined, 'bricks must be a list of bricks, each {name, code, runtime}'],
      [[], 'bricks holds no brick: give 1 to 6'],
      [seven, 'bricks holds 7 bricks, more than the 6 one call creates: create the others in another call'],
      [[brick('b0'), 'b1'], 'bricks[1] must be a brick, {name, code, runtime}'],
      [[brick('b0'), { code: DOUBLE_CODE, runtime: RUNTIME }], 'bricks[1] has no name: each brick needs a name, code and a runtime, each a string'],
      [[brick('b0'), { name: 'b1', runtime: RUNTIME }], 'bricks[1] (b1) has no code: each brick needs a name, code and a runtime, each a string'],
      [[brick('b0'), { name: 'b1', code: DOUBLE_CODE, runtime: 3 }], 'bricks[1] (b1) has no runtime: each brick needs a name, code and a runtime, each a string'],
      [[brick('b0'), brick('b1'), brick('b0', TRIPLE_CODE)], 'two bricks are named b0: give each brick a name of its own'],
    ] as const) {
      await expect(run('create_functions', bricks === undefined ? {} : { bricks }), rule).resolves.toEqual({ output: `create_functions failed: ${rule}`, isError: true });
    }
    for (const { name } of seven) expect(await code(name), name).toBeUndefined();
  });

  it("stays out of the chat's tools", () => {
    expect(TOOLS.map(({ name }) => name)).not.toContain('create_functions');
  });
});
