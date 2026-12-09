// The port router on its own, over services that answer what each test needs: which route
// answers a method, the calls it sends to a sandbox's router, and the brick-running methods it
// holds until the runtime hosts are ready. test/router.test.ts calls it over a MessageChannel, on
// the monoserver's own services.

import { create } from '@bufbuild/protobuf';
import { OPEN_SANDBOX, SANDBOX_METADATA } from '@microquant/contracts/bundles';
import { Code, RpcError, type CallContext, type Handler } from '@microquant/contracts/rpc';
import { BadNodesSchema } from '@microquant/contracts/shared/dag';
import { describe, expect, it } from 'vitest';
import { Router, type Services } from '../../src/router.ts';
import { Sandboxes } from '../../src/sandboxes.ts';

const context = (metadata: Record<string, string> = {}): CallContext => ({ metadata, signal: new AbortController().signal });

const none = { methods: () => ({}) };

// Services with no methods of their own but those `overrides` give
function services(overrides: Partial<Record<keyof Services, unknown>> = {}): Services {
  return {
    dag: { validate: () => create(BadNodesSchema) },
    runtimes: { list: () => [] },
    objects: none, functions: none, bundles: none, widgets: none, assistant: none, operations: none, codeImport: { ...none, unaries: () => ({}) }, codeReview: none, sources: none,
    storage: { methods: () => ({}), streams: () => ({}) },
    bricks: {},
    ...overrides,
  } as unknown as Services;
}

async function collect(stream: AsyncIterable<unknown>): Promise<unknown[]> {
  const messages: unknown[] = [];
  for await (const message of stream) {
    messages.push(message);
  }
  return messages;
}

const errorOf = (call: Promise<unknown>): Promise<RpcError> =>
  call.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e as RpcError);

describe('the port router', () => {
  it('answers a single-user method from its service, and a single-user stream from its own', async () => {
    const router = new Router(services({
      widgets: { methods: () => ({ 'singleuser.Widgets/List': async (body: unknown) => ({ asked: body }) }) },
      codeImport: { methods: () => ({ 'singleuser.CodeImport/Convert': async function* () { yield 1; yield 2; } }), unaries: () => ({}) },
    }));
    await expect(router.unary('singleuser.Widgets/List', { bytes: new Uint8Array([1]) }, context())).resolves.toEqual({ asked: { bytes: new Uint8Array([1]) } });
    await expect(collect(router.stream('singleuser.CodeImport/Convert', {}, context()))).resolves.toEqual([1, 2]);
    expect(router.methods).toContain('singleuser.Widgets/List');
    expect(router.methods).toContain('singleuser.CodeImport/Convert');
    expect(router.methods).toEqual([...router.methods].sort());
  });

  it('answers UNIMPLEMENTED for a single-user stream called as a unary call, and a single-user method called as a stream', async () => {
    const router = new Router(services({
      widgets: { methods: () => ({ 'singleuser.Widgets/List': async () => ({}) }) },
      codeImport: { methods: () => ({ 'singleuser.CodeImport/Convert': async function* () { yield 1; } }), unaries: () => ({}) },
    }));
    await expect(errorOf(router.unary('singleuser.CodeImport/Convert', {}, context())))
      .resolves.toMatchObject({ code: Code.UNIMPLEMENTED, message: 'singleuser.CodeImport/Convert is a server stream' });
    await expect(errorOf(collect(router.stream('singleuser.Widgets/List', {}, context()))))
      .resolves.toMatchObject({ code: Code.UNIMPLEMENTED, message: "singleuser.Widgets/List isn't a server stream" });
  });

  it("sends a call whose metadata names a sandbox to the sandbox's router, and refuses one whose sandbox is closed", async () => {
    const calls: string[] = [];
    const inside: Handler = {
      unary: async (method) => {
        calls.push(`unary ${method}`);
        return 'from the sandbox';
      },
      stream: async function* (method) {
        calls.push(`stream ${method}`);
        yield 'from the sandbox';
      },
    };
    const sandboxes = new Sandboxes(async () => ({ router: inside, close: () => {} }));
    const router = new Router(services({ sandboxes }));
    const { sandbox } = await router.unary(OPEN_SANDBOX, { bundle: new Uint8Array() }, context()) as { sandbox: string };
    const metadata = { [SANDBOX_METADATA]: sandbox };
    await expect(router.unary('mq.dag.DagService/Validate', {}, context(metadata))).resolves.toBe('from the sandbox');
    await expect(collect(router.stream('mq.dag.DagService/ComputeAsync', {}, context(metadata)))).resolves.toEqual(['from the sandbox']);
    expect(calls).toEqual(['unary mq.dag.DagService/Validate', 'stream mq.dag.DagService/ComputeAsync']);
    await expect(errorOf(router.unary('mq.dag.DagService/Validate', {}, context({ [SANDBOX_METADATA]: 'closed' }))))
      .resolves.toMatchObject({ code: Code.NOT_FOUND });
  });

  it('holds the methods that run bricks until the hosts are ready, and answers the others at once', async () => {
    let ready!: () => void;
    const router = new Router(services({ ready: new Promise<void>((resolve) => { ready = resolve; }) }));
    let validated = false;
    const validate = router.unary('mq.dag.DagService/Validate', {}, context()).then((answer) => {
      validated = true;
      return answer;
    });
    await expect(router.unary('mq.cluster_interface.ClusterInterfaceService/ListRuntimeEnvironments', {}, context())).resolves.toEqual({ ids: [] });
    expect(validated).toBe(false);
    ready();
    await expect(validate).resolves.toEqual({ items: {} });
  });
});
