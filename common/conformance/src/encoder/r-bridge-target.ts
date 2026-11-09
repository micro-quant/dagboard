// The r-bridge target: the R bridge (common/workers/r) in webR, in this Node process, for
// the encoder vectors. It answers SaveTmpFunction and Compute as the bridge-core target does, with
// the R bridge's ExtractTmpFnMetadata and ComputeTmpFn, and R's checker bricks (r-checker.ts).
// @microquant/r-bridge starts webR on the first call, from the package its fetch script puts in
// place; it downloads nothing itself. The bridge and the contracts' generated code load with it,
// since Node alone can't import that code: the target runs in Vitest (test/r-bridge-target.slow.test.ts),
// which can, and not from the command line.

import type { JsonValue } from '@bufbuild/protobuf';
import { TargetFailure } from '../target.ts';
import { type BridgeCoreHost, BridgeCoreTarget, type HostReply } from './bridge-core-target.ts';
import type { Checker } from './checker.ts';
import { R_CHECKER } from './r-checker.ts';

// faasd-worker's gRPC codes, as bridge_core_host.py answers them
const INVALID_ARGUMENT = 3;
const UNIMPLEMENTED = 12;
const INTERNAL = 13;

interface RBridgeTargetOptions {
  /** Where webR's package is. Default: @microquant/r-bridge's WEBR_DIR. */
  webrDir?: string;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The R bridge in webR, with protojson's readers and writers for the worker's messages. */
async function start(webrDir?: string) {
  const [{ startRBridge }, { fromJson, toJson }, faasd] = await Promise.all([
    import('@microquant/r-bridge/node'),
    import('@bufbuild/protobuf'),
    import('@microquant/contracts/shared/faasd'),
  ]);
  const { webR, bridge } = await startRBridge({ webrDir });
  const options = { alwaysEmitImplicit: true };
  // each reads its request, then runs it
  const methods: Record<string, (request: JsonValue) => () => Promise<JsonValue>> = {
    ComputeTmpFn: (json) => {
      const request = fromJson(faasd.ComputeTmpFnRequestSchema, json);
      return async () => toJson(faasd.FunctionResponseSchema, await bridge.computeTmpFn(request), options);
    },
    ExtractTmpFnMetadata: (json) => {
      const request = fromJson(faasd.ExtractTmpFnMetadataRequestSchema, json);
      return async () => toJson(faasd.FunctionMetadataSchema, await bridge.extractTmpFnMetadata(request), options);
    },
  };
  return { webR, methods };
}

class WebRHost implements BridgeCoreHost {
  private readonly started: ReturnType<typeof start>;
  // webR runs one call at a time: each waits for the one before
  private queue: Promise<unknown> = Promise.resolve();

  constructor(webrDir?: string) {
    this.started = start(webrDir);
    // each ask reports a failed start
    this.started.catch(() => {});
  }

  ask(method: string, request: unknown): Promise<HostReply> {
    const reply = this.queue.then(() => this.answer(method, request as JsonValue));
    this.queue = reply.catch(() => {});
    return reply;
  }

  private async answer(method: string, request: JsonValue): Promise<HostReply> {
    let methods;
    try {
      ({ methods } = await this.started);
    } catch (err) {
      throw new TargetFailure(`couldn't start the R bridge in webR: ${message(err)}`);
    }
    if (!Object.hasOwn(methods, method)) {
      return { error: { code: UNIMPLEMENTED, message: `no method ${method}` } };
    }
    let run;
    try {
      run = methods[method](request);
    } catch (err) {
      return { error: { code: INVALID_ARGUMENT, message: message(err) } };
    }
    try {
      return { response: await run() };
    } catch (err) {
      // the bridge's own failures, as bridge_core_host.py answers them
      return { error: { code: INTERNAL, message: err instanceof Error ? `${err.name}: ${err.message}` : String(err) } };
    }
  }

  async close(): Promise<void> {
    const started = await this.started.catch(() => undefined);
    started?.webR.close();
  }
}

export class RBridgeTarget extends BridgeCoreTarget {
  override readonly name = 'r-bridge';
  override readonly bridge = 'r';
  readonly checker: Checker = R_CHECKER;
  private readonly webrDir?: string;

  constructor(options: RBridgeTargetOptions = {}) {
    super();
    this.webrDir = options.webrDir;
  }

  protected override startHost(): BridgeCoreHost {
    return new WebRHost(this.webrDir);
  }
}

