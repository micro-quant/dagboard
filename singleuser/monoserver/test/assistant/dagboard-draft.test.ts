// save_dagboard by compute_dag's draft: compute_dag's answer gives the filled dagboard it computed a
// draft, derived from its content, and keeps it, and save_dagboard given that draft in place of
// dagboard_json saves the very object it would save for the dagboard's JSON, with the same checks.
// A draft the server doesn't keep, or one given with dagboard_json, saves nothing, and only the
// latest MAX_DRAFTS computed dagboards are kept.

import { RUN_OPERATION } from '@microquant/contracts/mcp-app';
import { describe, expect, it, vi } from 'vitest';
import { ScriptedEngine } from '../../src/assistant/index.ts';
import { keepDraft, MAX_DRAFTS } from '../../src/assistant/operations/drafts.ts';
import { arc, fn, t, v } from '../engine/builders.ts';
import { DOUBLE_CODE, monoserver } from './setup.ts';

// Watches what compute_dag keeps, keeping it as it does
vi.mock('../../src/assistant/operations/drafts.ts', async (original) => {
  const drafts = await original<typeof import('../../src/assistant/operations/drafts.ts')>();
  return { ...drafts, keepDraft: vi.fn(drafts.keepDraft) };
});

type Client = ReturnType<typeof monoserver>['client'];
type Answer = { output: string; isError: boolean; made?: unknown };
const run = async (client: Client, name: string, args: Record<string, unknown>) => (await client.unary(RUN_OPERATION, { name, arguments: args })) as Answer;

const DAGBOARD = 'mq.dagboard.Dagboard';
const DRAFT = /^[0-9a-f]{12}$/;

// An input widget that feeds double, the user's own brick, and a Float Output that shows the double,
// written without what the engine fills
const SLIM = {
  dag: {
    nodes: { 1: { widget: {} }, 2: { function: { functionId: 'double' } }, 3: { widget: {} } },
    arcs: [arc(1, '', 2, 'x'), arc(2, '', 3, '')],
  },
  inputPanel: { inputWidgets: [{ widget: { id: 1, widgetSubtype: 'Float Input', label: 'X' } }] },
  tabs: [{ name: 'Main', outputPanels: [{ visualizationWidgets: [{ widget: { id: 3, widgetSubtype: 'Float Output' }, layoutByLayoutmode: { 4: { width: 3, height: 1 } } }] }] }],
  settings: { layoutModes: { report: { orientation: 'LANDSCAPE', size: 'A4' } }, refreshOnInputChange: true },
  defaultValues: { 1: { items: [{ value: v.float(21) }] } },
};

// A dagboard of double alone, with the constant `x`
const constant = (x: number) => ({ dag: { nodes: { 1: { function: { functionId: 'double', inputs: [{ name: 'x', spec: { fixture: v.float(x) } }] } } } }, tabs: [{ name: 'Main' }] });

// The same JSON with every object's fields in the reverse order
const reversed = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(reversed)
    : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).reverse().map(([key, it]) => [key, reversed(it)]))
      : value;

async function withDouble(): Promise<ReturnType<typeof monoserver>> {
  const server = monoserver(new ScriptedEngine([]).factory());
  await expect(run(server.client, 'create_function', { name: 'double', code: DOUBLE_CODE, runtime: 'microquant/pyodide' })).resolves.toMatchObject({ isError: false });
  return server;
}

async function computed(client: Client, dagboard: unknown): Promise<{ draft: string } & Record<string, unknown>> {
  const answer = await run(client, 'compute_dag', { dagboard_json: JSON.stringify(dagboard) });
  expect(answer.isError, answer.output).toBe(false);
  return JSON.parse(answer.output) as { draft: string } & Record<string, unknown>;
}

describe("compute_dag's draft", () => {
  it('comes first in its answer, derived from the filled dagboard, the same for the same dagboard, however it was written', async () => {
    const { client } = await withDouble();
    const answer = await computed(client, SLIM);
    expect(Object.keys(answer)[0]).toBe('draft');
    expect(answer.draft).toMatch(DRAFT);
    expect(answer).toMatchObject({ results: expect.arrayContaining([expect.objectContaining({ id: 2, results: { items: [{ value: v.float(42) }] } })]) });
    expect((await computed(client, SLIM)).draft).toBe(answer.draft);
    expect((await computed(client, reversed(SLIM))).draft).toBe(answer.draft);
    // Written out with the slots the engine fills, it fills to the same dagboard
    const written = { ...SLIM, dag: { ...SLIM.dag, nodes: { ...SLIM.dag.nodes, 2: fn('double', { x: t.float }, { '': t.float }) } } };
    expect((await computed(client, written)).draft).toBe(answer.draft);
    // Another dagboard has another
    expect((await computed(client, { ...SLIM, defaultValues: { 1: { items: [{ value: v.float(5) }] } } })).draft).not.toBe(answer.draft);
  });

  it("is in no answer of a compute_dag that refuses the dagboard, which keeps nothing", async () => {
    const { client } = await withDouble();
    vi.mocked(keepDraft).mockClear();
    const misnamed = { ...SLIM, dag: { ...SLIM.dag, nodes: { ...SLIM.dag.nodes, 2: fn('double', { y: t.float }, { '': t.float }) } } };
    for (const dagboardJson of [JSON.stringify(misnamed), '{', JSON.stringify({ tabs: [] })]) {
      const answer = await run(client, 'compute_dag', { dagboard_json: dagboardJson });
      expect(answer.isError).toBe(true);
      expect(answer.output).not.toContain('draft');
    }
    expect(keepDraft).not.toHaveBeenCalled();
  });
});

describe('save_dagboard by draft', () => {
  it('saves the object it saves for the dagboard JSON, with the same search metadata, and says the draft', async () => {
    const { client, store } = await withDouble();
    const { draft } = await computed(client, SLIM);
    await expect(run(client, 'save_dagboard', { resource_id: 'ByJson', dagboard_json: JSON.stringify(SLIM) })).resolves.toMatchObject({ isError: false });
    await expect(run(client, 'save_dagboard', { resource_id: 'ByDraft', dagboard_json: null, draft })).resolves.toEqual({
      output: JSON.stringify({ status: 'saved', resource_id: 'ByDraft', draft }), isError: false, made: { type: 'save_dagboard', id: `${DAGBOARD}/_root/_private/ByDraft` },
    });
    // Left out, dagboard_json reads as null too
    await expect(run(client, 'save_dagboard', { resource_id: 'LeftOut', draft })).resolves.toMatchObject({ isError: false });
    const byJson = await store.get(DAGBOARD, 'ByJson');
    for (const name of ['ByDraft', 'LeftOut']) {
      const saved = await store.get(DAGBOARD, name);
      expect(JSON.stringify(saved.object)).toBe(JSON.stringify(byJson.object));
      expect(saved.metadata.searchMetadata).toEqual(byJson.metadata.searchMetadata);
    }
    // and get_dagboard gives it back alike
    expect(await run(client, 'get_dagboard', { resource_id: 'ByDraft' })).toEqual(await run(client, 'get_dagboard', { resource_id: 'ByJson' }));
  });

  it('keeps the description and icon a dagboard it replaces has', async () => {
    const { client, store } = await withDouble();
    await run(client, 'save_dagboard', { resource_id: 'Mine', dagboard_json: JSON.stringify(SLIM) });
    const searchMetadata = { singleValue: { description: 'My doubling', icon: 'tabler:calculator' } };
    const { object } = await store.get(DAGBOARD, 'Mine');
    await client.unary('mq.object_store.SimpleObjectStore/PutObject', {
      bucket: { objectType: DAGBOARD, org: '_root', name: '_private' }, objectId: 'Mine', object: { '@type': DAGBOARD, ...object }, searchMetadata,
    });
    const { draft } = await computed(client, constant(3));
    await expect(run(client, 'save_dagboard', { resource_id: 'Mine', dagboard_json: null, draft })).resolves.toMatchObject({ isError: false });
    const saved = await store.get(DAGBOARD, 'Mine');
    expect(saved.metadata.searchMetadata).toMatchObject(searchMetadata);
    expect(saved.object).toMatchObject({ dag: { nodes: { 1: { function: { inputs: [{ name: 'x', spec: { fixture: v.float(3) } }] } } } } });
  });

  it("checks the dagboard's name and panels as for the dagboard JSON, and saves nothing it refuses", async () => {
    const { client, store } = await withDouble();
    const { draft } = await computed(client, SLIM);
    const refusal = async (args: Record<string, unknown>) => (await run(client, 'save_dagboard', args)).output;
    expect(await refusal({ resource_id: 'bad/name?', dagboard_json: null, draft })).toBe(await refusal({ resource_id: 'bad/name?', dagboard_json: JSON.stringify(SLIM) }));
    // compute_dag doesn't check the panels; save_dagboard does, whichever way the dagboard comes
    const untabbed = { dag: constant(4).dag };
    const { draft: untabbedDraft } = await computed(client, untabbed);
    const byDraft = await run(client, 'save_dagboard', { resource_id: 'Untabbed', dagboard_json: null, draft: untabbedDraft });
    expect(byDraft).toMatchObject({ isError: true, output: expect.stringContaining('the dagboard has no tab') });
    expect(byDraft).toEqual(await run(client, 'save_dagboard', { resource_id: 'Untabbed', dagboard_json: JSON.stringify(untabbed) }));
    expect(await store.list(DAGBOARD)).toEqual([]);
  });

  it('refuses a draft no dagboard computed has, or given with dagboard_json, and saves nothing', async () => {
    const { client, store } = await withDouble();
    await expect(run(client, 'save_dagboard', { resource_id: 'Never', dagboard_json: null, draft: '0123456789ab' })).resolves.toEqual({
      output: 'save_dagboard failed: no dagboard compute_dag computed has the draft 0123456789ab now: it may be from before the app started, or too old to be kept. ' +
        'Nothing was saved; send the dagboard as dagboard_json, with draft null',
      isError: true,
    });
    const { draft } = await computed(client, SLIM);
    await expect(run(client, 'save_dagboard', { resource_id: 'Both', dagboard_json: JSON.stringify(SLIM), draft })).resolves.toEqual({
      output: 'save_dagboard failed: give draft or dagboard_json, not both: draft saves the dagboard compute_dag computed with it, and dagboard_json the dagboard you send',
      isError: true,
    });
    await expect(run(client, 'save_dagboard', { resource_id: 'Typed', dagboard_json: null, draft: 7 })).resolves.toEqual({
      output: 'save_dagboard failed: draft must be a string, or null', isError: true,
    });
    expect(await store.list(DAGBOARD)).toEqual([]);
  });

  it('refuses a draft from before the server started', async () => {
    const { client } = await withDouble();
    const { draft } = await computed(client, SLIM);
    // A server started afresh, with its modules loaded anew, keeps none of the drafts before it
    vi.doUnmock('../../src/assistant/operations/drafts.ts');
    vi.resetModules();
    const fresh = await import('./setup.ts');
    const restarted = fresh.monoserver(new ScriptedEngine([]).factory());
    await run(restarted.client, 'create_function', { name: 'double', code: DOUBLE_CODE, runtime: 'microquant/pyodide' });
    await expect(run(restarted.client, 'save_dagboard', { resource_id: 'Late', dagboard_json: null, draft })).resolves.toMatchObject({
      output: expect.stringContaining(`no dagboard compute_dag computed has the draft ${draft} now`), isError: true,
    });
    await expect(restarted.store.list(DAGBOARD)).resolves.toEqual([]);
  });

  it(`keeps only the latest ${MAX_DRAFTS} dagboards computed, so an older draft is refused`, async () => {
    const { client, store } = await withDouble();
    const drafts: string[] = [];
    for (let x = 0; x <= MAX_DRAFTS; x++) drafts.push((await computed(client, constant(x))).draft);
    expect(new Set(drafts).size).toBe(MAX_DRAFTS + 1);
    await expect(run(client, 'save_dagboard', { resource_id: 'Oldest', dagboard_json: null, draft: drafts[0] })).resolves.toMatchObject({
      output: expect.stringContaining('send the dagboard as dagboard_json'), isError: true,
    });
    for (const [i, draft] of drafts.slice(1).entries()) {
      await expect(run(client, 'save_dagboard', { resource_id: `Kept${i}`, dagboard_json: null, draft })).resolves.toMatchObject({ isError: false });
    }
    expect(await store.list(DAGBOARD)).toHaveLength(MAX_DRAFTS);
  });
});
