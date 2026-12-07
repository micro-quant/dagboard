// AssistantKey's contract, for a backend of the single-user edition: the user's own AI key travels
// only in the metadata of AskQuestion, SuggestFunctionCode and, where the backend has CodeImport
// and CodeReview, Convert and Review, with its vendor and model, never in a body or in any other
// call, and clear() stops it.
// backend-http has no AssistantKey, so describeBackendContract leaves this suite out. The suite
// runs each test on a new connection, which must start with no key kept.

import {
  AI_KEY_METADATA, AI_MODEL_METADATA, AI_SPEND_LIMIT_METADATA, AI_VENDOR_METADATA, DEFAULT_AI_MODELS, DEFAULT_AI_VENDOR, DEFAULT_SPEND_LIMIT, KEYED_METHODS,
  MAX_SPEND_LIMIT,
} from '@microquant/contracts/assistant';
import { Code } from '@microquant/contracts/rpc';
import type { ChatMessageJson, ChatThreadJson } from '@microquant/contracts/shared/ai_chat_subset';
import type { RuntimeEnvironmentDetailsListJson, RuntimeEnvironmentIdsJson } from '@microquant/contracts/shared/cluster_interface_subset';
import { describe, expect, it } from 'vitest';
import type { Backend } from '../ports.ts';
import { harness, type Connect, type FakeGateway } from './gateway.ts';
import { DAG, failWith, rejectionCode } from './values.ts';

const KEY = 'sk-ant-api03-contract-test-key-0123456789';
const RUNTIME = { org: '_root', bucket: 'lib', name: 'pyodide' };
const THREAD: ChatThreadJson = { id: 't1', name: '', createdAt: '2026-10-18T09:00:00Z' };
const ANSWER: ChatMessageJson = { id: 'm2', role: 'assistant', content: 'Done.', createdAt: '2026-10-18T09:00:05Z', operations: [] };
const SHOWN = [{ role: 'user', content: 'Write a brick that doubles' }, ANSWER];
const SCAN = { schemaVersion: 1, files: [{ file: 'report.py', hosts: [], findings: [] }], hosts: [] };
const THREAD_NOT_FOUND = {
  code: Code.NOT_FOUND, message: 'The supplied threadId was invalid',
  details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'THREAD_NOT_FOUND', domain: 'mq.ai_chat', metadata: {} }],
};

// Answers every method the ports call, as an empty workspace would
function answerEverything(gateway: FakeGateway): void {
  gateway
    .answer('mq.dag.DagService/Validate', () => ({ items: {} }))
    .answer('mq.faasd.FunctionService/ListFunctions', () => ({ items: {} }))
    .answer('mq.object_store.SimpleObjectStore/ListObjects', () => ({ items: [] }))
    .answer('mq.object_store.SimpleObjectStore/GetObject', failWith({ code: Code.NOT_FOUND, message: 'No id', details: [] }))
    .answer('mq.cluster_interface.ClusterInterfaceService/ListRuntimeEnvironments', (): RuntimeEnvironmentIdsJson => ({ ids: [RUNTIME] }))
    .answer('mq.cluster_interface.ClusterInterfaceService/ListRuntimeEnvironmentDetails', (): RuntimeEnvironmentDetailsListJson => ({ items: [] }))
    .answer('mq.ai_chat.AiChatService/CreateThread', () => ({ thread: THREAD }))
    .answer('mq.ai_chat.AiChatService/AskQuestion', () => ({ response: ANSWER, thread: THREAD }))
    .answer('mq.ai_chat.AiChatService/GetChatHistory', () => ({ thread: THREAD, messages: [] }))
    .answer('mq.faasd.FunctionService/SuggestFunctionCode', () => ({ functionId: 'suggestedcode.DOUBLE', code: 'def handle(): ...', runtimeEnvId: null }))
    .answer('singleuser.Bundles/Export', () => new Uint8Array([0x50, 0x4b, 0x05, 0x06]))
    .answerStream('singleuser.CodeImport/Convert', async function* () {
      yield { type: 'result', answer: 'Nothing to convert.' };
    })
    .answer('singleuser.CodeReview/Scan', () => SCAN)
    .answer('singleuser.CodeReview/Review', () => ({ summary: 'Nothing to flag.', bricks: [], concerns: [], commits: null }));
}

// Calls a method of every port
async function useEveryPort(backend: Backend): Promise<void> {
  await backend.dagCompute.validate(DAG);
  await backend.functionCatalog.list('_root');
  await backend.dagboardRepository.listSummaries('_root');
  await backend.settingsRepository.getUserSettings('_root', '_private').catch(() => undefined);
  await backend.runtimeCatalog.list('*', '*', '*');
  await backend.assistant.createThread('Write a brick that doubles');
  await backend.assistant.ask('t1', 'Write a brick that doubles', '_root', []);
  await backend.assistant.history('t1');
  await backend.assistant.suggestCode('double a float', RUNTIME);
  await backend.bundles?.export();
  const code = { name: 'report.py', data: new TextEncoder().encode('print(1)\n') };
  await backend.codeImport?.convert({ code, data: [], prompt: '' }, () => {});
  const files = [{ path: 'report.py', text: 'print(1)\n' }];
  await backend.codeReview?.scan(files);
  await backend.codeReview?.review({ title: 'report', description: '', files, findings: SCAN });
}

export function assistantKeyContract(connect: Connect): void {
  describe('AssistantKey', () => {
    const setup = harness(connect);

    const connectKey = () => {
      const { backend, gateway } = setup();
      expect(backend.assistantKey).toBeDefined();
      answerEverything(gateway);
      return { backend, assistantKey: backend.assistantKey!, gateway };
    };

    it('starts with no key, the default vendor and model, and Remember on', async () => {
      const { assistantKey } = connectKey();
      await expect(assistantKey.status()).resolves.toEqual({
        vendor: DEFAULT_AI_VENDOR, model: DEFAULT_AI_MODELS[DEFAULT_AI_VENDOR], set: false, remember: true, spendLimit: DEFAULT_SPEND_LIMIT,
      });
    });

    it('set keeps the key, and resolves with a status that never holds it', async () => {
      const { assistantKey } = connectKey();
      const status = await assistantKey.set({ key: KEY });
      expect(status).toEqual({ vendor: 'anthropic', model: DEFAULT_AI_MODELS.anthropic, set: true, remember: true, spendLimit: DEFAULT_SPEND_LIMIT });
      await expect(assistantKey.status()).resolves.toEqual(status);
      expect(JSON.stringify(status)).not.toContain(KEY);
    });

    it('set changes only what it names', async () => {
      const { assistantKey } = connectKey();
      await expect(assistantKey.set({ model: 'claude-test' })).resolves.toEqual({ vendor: 'anthropic', model: 'claude-test', set: false, remember: true, spendLimit: DEFAULT_SPEND_LIMIT });
      await assistantKey.set({ key: KEY });
      await expect(assistantKey.set({ remember: false })).resolves.toEqual({ vendor: 'anthropic', model: 'claude-test', set: true, remember: false, spendLimit: DEFAULT_SPEND_LIMIT });
    });

    it('set keeps the spend limit of a conversion, which travels with the key, and refuses one out of range', async () => {
      const { backend, assistantKey, gateway } = connectKey();
      await expect(assistantKey.set({ key: KEY, spendLimit: 7.5 })).resolves.toMatchObject({ spendLimit: 7.5 });
      for (const limit of [0, MAX_SPEND_LIMIT + 1, Number.NaN]) {
        await expect(rejectionCode(assistantKey.set({ spendLimit: limit }))).resolves.toBe(Code.INVALID_ARGUMENT);
      }
      await expect(assistantKey.status()).resolves.toMatchObject({ spendLimit: 7.5 });
      await backend.assistant.ask('t1', 'Write a brick that doubles', '_root', []);
      expect(gateway.calls.find(({ method }) => KEYED_METHODS.includes(method))?.metadata).toMatchObject({ [AI_SPEND_LIMIT_METADATA]: '7.5' });
    });

    it('set rejects an empty key and an unknown vendor with INVALID_ARGUMENT, and keeps what was set', async () => {
      const { assistantKey } = connectKey();
      await assistantKey.set({ key: KEY });
      await expect(rejectionCode(assistantKey.set({ key: '' }))).resolves.toBe(Code.INVALID_ARGUMENT);
      await expect(rejectionCode(assistantKey.set({ vendor: 'nobody' as 'anthropic' }))).resolves.toBe(Code.INVALID_ARGUMENT);
      await expect(assistantKey.status()).resolves.toMatchObject({ vendor: 'anthropic', set: true });
    });

    it('the key, vendor and model travel only in the metadata of AskQuestion, SuggestFunctionCode, Convert and Review', async () => {
      const { backend, assistantKey, gateway } = connectKey();
      await assistantKey.set({ key: KEY, model: 'claude-test' });
      await useEveryPort(backend);

      const keyed = gateway.calls.filter(({ method }) => KEYED_METHODS.includes(method));
      expect(keyed.map(({ method }) => method)).toEqual([
        'mq.ai_chat.AiChatService/AskQuestion', 'mq.faasd.FunctionService/SuggestFunctionCode',
        ...(backend.codeImport ? ['singleuser.CodeImport/Convert'] : []),
        ...(backend.codeReview ? ['singleuser.CodeReview/Review'] : []),
      ]);
      for (const { metadata } of keyed) {
        expect(metadata).toMatchObject({ [AI_KEY_METADATA]: KEY, [AI_VENDOR_METADATA]: 'anthropic', [AI_MODEL_METADATA]: 'claude-test' });
      }
      expect(keyed[0]?.metadata['mq-org']).toBe('_root');
      for (const { method, body, metadata } of gateway.calls) {
        expect(JSON.stringify(body), method).not.toContain(KEY);
        if (!KEYED_METHODS.includes(method)) {
          expect(JSON.stringify(metadata), method).not.toContain(KEY);
          expect(Object.keys(metadata), method).not.toEqual(expect.arrayContaining([AI_KEY_METADATA]));
        }
      }
    });

    it('the history resent for a thread the backend lost carries the key too', async () => {
      const { backend, assistantKey, gateway } = connectKey();
      gateway.answer('mq.ai_chat.AiChatService/AskQuestion', ({ body }) => {
        if (!(body as { history?: unknown[] }).history?.length) {
          failWith(THREAD_NOT_FOUND)();
        }
        return { response: ANSWER, thread: THREAD };
      });
      await assistantKey.set({ key: KEY });
      await backend.assistant.ask('t1', 'And one that triples?', '_root', SHOWN);
      const calls = gateway.callsTo('mq.ai_chat.AiChatService/AskQuestion');
      expect(calls).toHaveLength(2);
      expect(calls.map(({ metadata }) => metadata[AI_KEY_METADATA])).toEqual([KEY, KEY]);
    });

    it('without a key, the calls carry none', async () => {
      const { backend, gateway } = connectKey();
      await backend.assistant.ask('t1', 'Write a brick that doubles', '_root', []);
      await backend.assistant.suggestCode('double a float', RUNTIME);
      for (const { metadata } of gateway.calls) {
        expect(Object.keys(metadata)).not.toContain(AI_KEY_METADATA);
      }
    });

    it('clear() stops the key, and keeps the other settings', async () => {
      const { backend, assistantKey, gateway } = connectKey();
      await assistantKey.set({ key: KEY, model: 'claude-test' });
      await backend.assistant.ask('t1', 'Write a brick that doubles', '_root', []);
      await assistantKey.clear();
      await expect(assistantKey.status()).resolves.toEqual({ vendor: 'anthropic', model: 'claude-test', set: false, remember: true, spendLimit: DEFAULT_SPEND_LIMIT });
      await backend.assistant.ask('t1', 'And one that triples?', '_root', []);
      await backend.assistant.suggestCode('triple a float', RUNTIME);
      const [first, ...after] = gateway.calls;
      expect(first?.metadata[AI_KEY_METADATA]).toBe(KEY);
      for (const { metadata } of after) {
        expect(JSON.stringify(metadata)).not.toContain(KEY);
      }
    });
  });
}
