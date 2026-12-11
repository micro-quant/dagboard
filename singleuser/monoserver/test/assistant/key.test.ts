// The user's key reaches the vendor and nothing else: a conversation, a suggestion and a refused
// key, on Anthropic's engine over a fake of the Messages API, leave it in no request but the
// vendor's, in no call the operations make, in no request the runtime host gets, which carry what
// the executor and the metadata extractor are given, not in IndexedDB or an exported bundle, and
// not in a reply, an error or the console.

import { unzipSync } from 'fflate';
import { KEYED_METHODS } from '@microquant/contracts/assistant';
import { EXPORT_BUNDLE } from '@microquant/contracts/bundles';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ANTHROPIC_MESSAGES_URL, vendorEngines } from '../../src/assistant/index.ts';
import {
  ASK, CREATE_THREAD, DOUBLE_CODE, DOUBLING, DOUBLING_ID, FakeAnthropic, failure, HISTORY, indexedDBText, KEY, keyed, monoserver, ONE, PYODIDE,
  SUGGEST, text, textBlock, thinking, toolUse,
} from './setup.ts';

afterEach(() => vi.restoreAllMocks());

describe("the user's key", () => {
  it('reaches only the vendor', async () => {
    const consoled: unknown[][] = [];
    for (const level of ['debug', 'error', 'info', 'log', 'trace', 'warn'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        consoled.push(args);
      });
    }
    const dagboard = JSON.stringify(DOUBLING);
    const firstTurn = [thinking('Write the brick, then the dagboard.'), textBlock('First the brick.'), toolUse('toolu_1', 'create_function', {
      name: 'double', code: DOUBLE_CODE, runtime: '_root.lib/pyodide',
    })];
    const api = new FakeAnthropic([
      firstTurn,
      [toolUse('toolu_2', 'save_dagboard', { resource_id: DOUBLING_ID, dagboard_json: dagboard })],
      [
        toolUse('toolu_3', 'compute_dag', { dagboard_json: dagboard }), toolUse('toolu_4', 'get_dagboard', { resource_id: 'mq.dagboard.Dagboard/_root/_private/None' }),
        toolUse('toolu_6', 'call_function', { function_id: ONE, inputs_json: '{}' }),
        toolUse('toolu_7', 'validate_function_syntax', { function_id: '_root.lib/pyodide/check', code: DOUBLE_CODE }),
      ],
      [textBlock('Done: the brick double and the dagboard Doubling.')],
      [toolUse('toolu_5', 'suggest_code', { name: 'triple', code: 'def handle(x):\n    return 3 * x\n' })],
      () => Response.json({ type: 'error', error: { type: 'authentication_error', message: `invalid x-api-key ${KEY}` } }, { status: 401 }),
    ]);
    const { router, client, indexedDB, hostCalls } = monoserver(vendorEngines(api.fetch));
    const routed = vi.spyOn(router, 'unary');

    const replies: unknown[] = [];
    const { thread } = (await client.unary(CREATE_THREAD, { initialMessage: '' })) as { thread: { id: string } };
    replies.push(thread);
    replies.push(await client.unary(ASK, { threadId: thread.id, question: 'Make me a dagboard that doubles one' }, { metadata: keyed('claude-opus-5-5') }));
    replies.push(await client.unary(HISTORY, { threadId: thread.id }));
    replies.push(await client.unary(SUGGEST, { prompt: 'triple a float', runtimeEnvId: PYODIDE }, { metadata: keyed() }));
    const refused = await failure(client.unary(ASK, { threadId: thread.id, question: 'And again?' }, { metadata: keyed() }));
    const bundle = (await client.unary(EXPORT_BUNDLE, {})) as Uint8Array;

    // The vendor got the key in its header, with every request, and only there
    expect(api.requests).toHaveLength(6);
    for (const { url, init, body } of api.requests) {
      expect(url).toBe(ANTHROPIC_MESSAGES_URL);
      expect(init).toMatchObject({ method: 'POST', credentials: 'omit' });
      expect(init.headers).toMatchObject({ 'x-api-key': KEY, 'anthropic-dangerous-direct-browser-access': 'true', 'anthropic-version': '2023-06-01' });
      expect(text(body)).not.toContain(KEY);
    }
    // A key for Opus answers the chat on Sonnet, the everyday model, which costs less
    expect(api.requests[0].body).toMatchObject({ model: 'claude-sonnet-5-5', fallbacks: 'default' });
    expect(api.requests[0].init.headers).toMatchObject({ 'anthropic-beta': 'server-side-fallback-2026-07-01' });
    expect(api.requests[4].body).toMatchObject({ model: 'claude-test' });
    expect(api.requests[4].body).not.toHaveProperty('fallbacks');
    // The tool loop sends the model's turn back as it came, thinking included
    expect((api.requests[1].body.messages as unknown[])[1]).toEqual({ role: 'assistant', content: firstTurn });
    expect((api.requests[3].body.messages as { content: unknown[] }[]).at(-1)?.content).toEqual([
      expect.objectContaining({ type: 'tool_result', tool_use_id: 'toolu_3', is_error: false }),
      { type: 'tool_result', tool_use_id: 'toolu_4', is_error: true, content: expect.stringContaining('dagboard not found') },
      expect.objectContaining({ type: 'tool_result', tool_use_id: 'toolu_6', is_error: false }),
      expect.objectContaining({ type: 'tool_result', tool_use_id: 'toolu_7', is_error: false }),
    ]);

    // The operations' calls carry no metadata, and the services never see the key
    const unkeyed = routed.mock.calls.filter(([method]) => !KEYED_METHODS.includes(method));
    expect(unkeyed.map(([method]) => method)).toEqual(expect.arrayContaining([
      'mq.faasd.FunctionService/SaveTmpFunction', 'mq.object_store.SimpleObjectStore/PutObject', 'mq.dag.DagService/Compute',
      'mq.cluster_interface.ClusterInterfaceService/ListRuntimeEnvironmentDetails',
    ]));
    for (const [method, body, { metadata }] of unkeyed) {
      expect(text([method, body, metadata]), method).not.toContain(KEY);
    }
    expect(new Set(hostCalls.map(([method]) => method))).toEqual(new Set(['extractTmpFnMetadata', 'prefetch', 'compute', 'computeTmpFn', 'validateSyntax']));
    expect(text(hostCalls)).not.toContain(KEY);

    // Nothing kept or exported holds it
    const stored = await indexedDBText(indexedDB);
    expect(stored).toContain('Doubling');
    expect(stored).toContain('_private/double');
    expect(stored).not.toContain(KEY);
    const files = unzipSync(bundle);
    expect(Object.keys(files).length).toBeGreaterThan(1);
    expect(text(files)).toContain('Doubling');
    expect(text(files)).not.toContain(KEY);

    // Nor does anything said back, or written to the console
    expect(text(replies)).toContain('Done: the brick double');
    expect(text(replies)).not.toContain(KEY);
    expect(refused.message).toBe('The AI vendor refused the key. Check it, or set another. The vendor said: "invalid x-api-key [key]"');
    expect(text(refused)).not.toContain(KEY);
    expect(text(consoled)).not.toContain(KEY);
  });
});
