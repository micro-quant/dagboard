// get_dagboard with with_code: the dagboard as it is without it, plus its bricks' code, each brick
// once, as get_function gives it, in an answer kept under 40,000 characters. The answer sent back
// as save_dagboard's dagboard_json saves the same dagboard as the plain answer.

import { RUN_OPERATION } from '@microquant/contracts/mcp-app';
import { describe, expect, it } from 'vitest';
import { ScriptedEngine } from '../../src/assistant/index.ts';
import { DOUBLE_CODE, monoserver } from './setup.ts';

type Client = ReturnType<typeof monoserver>['client'];
const run = async (client: Client, name: string, args: Record<string, unknown>) =>
  (await client.unary(RUN_OPERATION, { name, arguments: args })) as { output: string; isError: boolean };

const DAGBOARD = 'mq.dagboard.Dagboard';
const MAX = 40_000;

// A brick of the user's whose code is `padding` characters longer than DOUBLE_CODE
const brickCode = (name: string, padding = 0) => `${DOUBLE_CODE}# ${name}${'x'.repeat(padding)}\n`;

// A dagboard of function nodes on `bricks`, in that order
const dagboardOf = (bricks: string[]) => ({
  dag: { nodes: Object.fromEntries(bricks.map((functionId, i) => [i + 1, { function: { functionId } }])) },
  tabs: [{ name: 'Main' }],
});

async function withBricks(bricks: Record<string, string>): Promise<ReturnType<typeof monoserver>> {
  const server = monoserver(new ScriptedEngine([]).factory());
  for (const [name, code] of Object.entries(bricks)) {
    await expect(run(server.client, 'create_function', { name, code, runtime: 'microquant/pyodide' })).resolves.toMatchObject({ isError: false });
  }
  return server;
}

async function saved(client: Client, name: string, dagboard: object): Promise<void> {
  await expect(run(client, 'save_dagboard', { resource_id: name, dagboard_json: JSON.stringify(dagboard) })).resolves.toMatchObject({ isError: false });
}

const parsed = (output: string) => JSON.parse(output) as Record<string, unknown> & { brickCode?: Record<string, unknown>; brickCodeLeftOut?: { bricks: string[]; note: string } };

describe('get_dagboard with with_code', () => {
  it("gives the dagboard as it is without it, and each brick's code by its ref, as get_function gives it", async () => {
    const { client } = await withBricks({ alpha: brickCode('alpha'), beta: brickCode('beta'), gamma: brickCode('gamma') });
    await saved(client, 'Three', dagboardOf(['alpha', 'beta', 'gamma']));

    const plain = await run(client, 'get_dagboard', { resource_id: 'Three' });
    const withCode = await run(client, 'get_dagboard', { resource_id: 'Three', with_code: true });
    expect(withCode.isError).toBe(false);
    const { brickCode: code, brickCodeLeftOut, ...dagboard } = parsed(withCode.output);
    expect(JSON.stringify(dagboard)).toBe(plain.output);
    expect(brickCodeLeftOut).toBeUndefined();
    expect(Object.keys(code!)).toEqual(['alpha', 'beta', 'gamma']);
    for (const name of ['alpha', 'beta', 'gamma']) {
      const { code: fromGetFunction } = parsed((await run(client, 'get_function', { function_id: name })).output);
      expect(code![name]).toEqual({ code: fromGetFunction });
      expect(fromGetFunction).toBe(brickCode(name));
    }
  });

  it('gives a brick that two nodes use once', async () => {
    const { client } = await withBricks({ alpha: brickCode('alpha'), beta: brickCode('beta') });
    await saved(client, 'Twice', dagboardOf(['alpha', 'beta', 'alpha']));
    const { brickCode: code } = parsed((await run(client, 'get_dagboard', { resource_id: 'Twice', with_code: true })).output);
    expect(code).toEqual({ alpha: { code: brickCode('alpha') }, beta: { code: brickCode('beta') } });
  });

  it("gives a brick that can't be read get_function's error, and the dagboard and the other bricks still", async () => {
    const { client } = await withBricks({ alpha: brickCode('alpha'), beta: brickCode('beta') });
    await saved(client, 'Gone', dagboardOf(['alpha', 'nope', 'beta']));
    const failed = await run(client, 'get_function', { function_id: 'nope' });
    expect(failed.isError).toBe(true);

    const withCode = await run(client, 'get_dagboard', { resource_id: 'Gone', with_code: true });
    expect(withCode.isError).toBe(false);
    const { brickCode: code, ...dagboard } = parsed(withCode.output);
    expect(JSON.stringify(dagboard)).toBe((await run(client, 'get_dagboard', { resource_id: 'Gone' })).output);
    expect(code).toEqual({ alpha: { code: brickCode('alpha') }, nope: { error: failed.output.replace(/^get_function failed: /, '') }, beta: { code: brickCode('beta') } });
  });

  it('adds bricks in node order while the answer stays under 40,000 characters, and names the rest with a note to call get_function', async () => {
    // Each brick's code is about 15,000 characters: two fit, the third doesn't
    const { client } = await withBricks({ alpha: brickCode('alpha', 15_000), beta: brickCode('beta', 15_000), gamma: brickCode('gamma', 15_000), delta: brickCode('delta') });
    await saved(client, 'Big', dagboardOf(['beta', 'alpha', 'gamma', 'delta']));
    const { output } = await run(client, 'get_dagboard', { resource_id: 'Big', with_code: true });
    expect(output.length).toBeLessThan(MAX);
    const answer = parsed(output);
    expect(Object.keys(answer.brickCode!)).toEqual(['beta', 'alpha']);
    expect(answer.brickCodeLeftOut).toEqual({ bricks: ['gamma', 'delta'], note: expect.stringMatching(/call get_function/) });
  });

  it('adds no code to a dagboard that alone passes 40,000 characters, and names every brick', async () => {
    const { client } = await withBricks({ alpha: brickCode('alpha'), beta: brickCode('beta') });
    await saved(client, 'Huge', { ...dagboardOf(['alpha', 'beta']), tabs: [{ name: 'Main', description: 'x'.repeat(MAX) }] });
    const answer = parsed((await run(client, 'get_dagboard', { resource_id: 'Huge', with_code: true })).output);
    expect(answer.brickCode).toEqual({});
    expect(answer.brickCodeLeftOut).toEqual({ bricks: ['alpha', 'beta'], note: expect.stringMatching(/call get_function/) });
  });

  it('saves the same dagboard from the answer sent back as dagboard_json as from the plain answer', async () => {
    const { client, store } = await withBricks({ alpha: brickCode('alpha'), beta: brickCode('beta') });
    await saved(client, 'Source', dagboardOf(['alpha', 'beta']));
    const plain = await run(client, 'get_dagboard', { resource_id: 'Source' });
    const withCode = await run(client, 'get_dagboard', { resource_id: 'Source', with_code: true });
    expect(parsed(withCode.output).brickCode).not.toEqual({});
    await expect(run(client, 'save_dagboard', { resource_id: 'FromPlain', dagboard_json: plain.output })).resolves.toMatchObject({ isError: false });
    await expect(run(client, 'save_dagboard', { resource_id: 'FromCode', dagboard_json: withCode.output })).resolves.toMatchObject({ isError: false });
    expect((await store.get(DAGBOARD, 'FromCode')).object).toEqual((await store.get(DAGBOARD, 'FromPlain')).object);
  });

  it('gives the dagboard alone for with_code false or null, as without it, and refuses another value', async () => {
    const { client } = await withBricks({ alpha: brickCode('alpha') });
    await saved(client, 'One', dagboardOf(['alpha']));
    const plain = await run(client, 'get_dagboard', { resource_id: 'One' });
    expect(parsed(plain.output)).not.toHaveProperty('brickCode');
    for (const with_code of [false, null]) {
      await expect(run(client, 'get_dagboard', { resource_id: 'One', with_code })).resolves.toEqual(plain);
    }
    await expect(run(client, 'get_dagboard', { resource_id: 'One', with_code: 'yes' })).resolves.toEqual({
      output: 'get_dagboard failed: with_code must be true, false or null', isError: true,
    });
  });
});
