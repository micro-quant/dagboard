// A host in a worker thread under Node, called over a MessageChannel as the monoserver's pool
// calls it: requests and answers in binary protobuf, and the helpers the Pyodide tests share.

import { MessageChannel as NodeChannel, Worker } from 'node:worker_threads';
import { create, fromBinary, fromJson, toBinary, toJson, type DescMessage, type MessageInitShape } from '@bufbuild/protobuf';
import { Client, CONNECT, type RpcError } from '@microquant/contracts/rpc';
import { START_RUNTIME_WORKER, WORKER_COMPUTE, WORKER_COMPUTE_TMP_FN, type StartRuntimeWorker } from '@microquant/contracts/runtime-worker';
import {
  ComputeTmpFnRequestSchema, ComputeWorkerRequestSchema, ExtractTmpFnMetadataRequestSchema, FunctionResponseSchema, type FunctionResponse,
} from '@microquant/contracts/shared/faasd';
import { ValueMapSchema, type ValueJson, type ValueMapJson } from '@microquant/contracts/shared/wire_types';
import { expect } from 'vitest';

export class TestHost {
  private readonly worker: Worker;
  readonly client: Client;

  private constructor(worker: Worker, client: Client) {
    this.worker = worker;
    this.client = client;
  }

  /** Starts the host that `entry` serves in a worker thread, given `workerData`, and calls Start with `start`. */
  static async start(entry: URL, start: StartRuntimeWorker, workerData?: unknown): Promise<TestHost> {
    const worker = new Worker(entry, { execArgv: ['--disable-warning=ExperimentalWarning'], workerData });
    const { port1, port2 } = new NodeChannel();
    worker.postMessage(CONNECT, [port2]);
    const host = new TestHost(worker, new Client(port1));
    try {
      await host.client.unary(START_RUNTIME_WORKER, start);
    } catch (err) {
      await host.close();
      throw err;
    }
    return host;
  }

  async call<O extends DescMessage>(method: string, body: Uint8Array, schema: O) {
    return fromBinary(schema, (await this.client.unary(method, body)) as Uint8Array);
  }

  /** Runs the library brick `<package>.<module.path>`. */
  library(functionId: string, values: Record<string, ValueJson> = {}): Promise<FunctionResponse> {
    return this.call(WORKER_COMPUTE, toBinary(ComputeWorkerRequestSchema, create(ComputeWorkerRequestSchema, {
      request: { functionId, inputs: inputs(values) }, withStdouterr: true,
    })), FunctionResponseSchema);
  }

  /** Runs a temporary brick's code. */
  temporary(code: string, values: Record<string, ValueJson> = {}, init: MessageInitShape<typeof ComputeTmpFnRequestSchema> = {}) {
    return this.call(WORKER_COMPUTE_TMP_FN, toBinary(ComputeTmpFnRequestSchema, create(ComputeTmpFnRequestSchema, {
      code, functionName: 'brick', inputs: inputs(values), withStdouterr: true, ...init,
    })), FunctionResponseSchema);
  }

  async close(): Promise<void> {
    this.client.close();
    await this.worker.terminate();
  }
}

const inputs = (values: Record<string, ValueJson>) =>
  fromJson(ValueMapSchema, { items: Object.entries(values).map(([name, value]) => ({ name, value })) } satisfies ValueMapJson);
export const float = (x: number): ValueJson => ({ scalar: { float: x } });
export const codeRequest = (code: string) => toBinary(ExtractTmpFnMetadataRequestSchema, create(ExtractTmpFnMetadataRequestSchema, { code }));

/** The brick's one output, or its error. */
export const outputOf = (response: FunctionResponse): unknown => {
  if (response.union.case !== 'outputs') {
    return response.union.value;
  }
  return (toJson(ValueMapSchema, response.union.value) as ValueMapJson).items?.[0]?.value;
};

export const errorOf = (promise: Promise<unknown>): Promise<RpcError> =>
  promise.then(() => expect.unreachable('the call should have failed'), (e: unknown) => e as RpcError);
