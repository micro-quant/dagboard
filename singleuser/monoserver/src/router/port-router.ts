// The port router: it answers each method from its routes, the gateway's methods with the
// gateway's JSON in and out and the single-user methods with their own bodies, and sends every
// call whose metadata names a sandbox to that sandbox's router. A method it has no route for
// answers UNIMPLEMENTED.

import { create, type JsonValue } from '@bufbuild/protobuf';
import { Code, RpcError, type CallContext, type Handler } from '@microquant/contracts/rpc';
import { RuntimeEnvironmentDetailsListSchema, RuntimeEnvironmentIdsSchema } from '@microquant/contracts/shared/cluster_interface_subset';
import { BadNodesSchema, ComputeRequestSchema, CyclesSchema, DAGSchema, DagResultsSchema, StreamedNodeResultsSchema } from '@microquant/contracts/shared/dag';
import {
  ComputeCodeRequestSchema, ComputeRequestSchema as FunctionComputeRequestSchema, ExtractTmpFnMetadataRequestSchema, FunctionResponseSchema,
} from '@microquant/contracts/shared/faasd';
import { RuntimeEnvironmentIdSchema } from '@microquant/contracts/shared/runtime';
import type { AiCallLog, AssistantService, Chats, OperationService } from '../assistant/index.ts';
import type { BundleService, PortMethods } from '../bundles/index.ts';
import type { CodeImportService } from '../code-import/index.ts';
import type { CodeReviewService } from '../code-review/index.ts';
import type { DagService } from '../engine/index.ts';
import type { BrickExecutor } from '../hosts/index.ts';
import type { FunctionRegistryService } from '../registry/index.ts';
import type { RuntimeCatalogue } from '../runtimes.ts';
import type { Sandboxes } from '../sandboxes.ts';
import type { SourcesService } from '../sources/index.ts';
import type { ObjectStoreService, StorageService } from '../store/index.ts';
import type { WidgetService } from '../widgets/index.ts';
import { request, stream, unary, unimplemented, type SingleUserStream, type StreamRoute, type UnaryRoute } from './routes.ts';

/** What the router serves. */
export interface Services {
  dag: DagService;
  runtimes: RuntimeCatalogue;
  objects: ObjectStoreService;
  functions: FunctionRegistryService;
  bricks: BrickExecutor;
  bundles: BundleService;
  storage: StorageService;
  widgets: WidgetService;
  assistant: AssistantService;
  operations: OperationService;
  codeImport: CodeImportService;
  codeReview: CodeReviewService;
  sources: SourcesService;
  /** The log of AI calls, whose List method the router serves. Default: none. */
  aiCalls?: AiCallLog;
  /** The assistant's saved chats, whose methods the router serves. Default: none. */
  chats?: Chats;
  /** The sandboxes that bundles from outside open in. A draft's router and a sandbox's have none. */
  sandboxes?: Sandboxes;
  /** Settles once the runtime hosts run the workspace's release: the methods that run bricks wait for it. Default: at once. */
  ready?: Promise<void>;
}

// The methods that run bricks, or read their code in a runtime host
const RUNS_BRICKS = ['mq.dag.DagService/', 'mq.faasd.FunctionService/'];
export class Router implements Handler {
  private readonly unaries: Map<string, UnaryRoute>;
  private readonly streams: Map<string, StreamRoute>;
  // The single-user methods, whose bodies and answers aren't the gateway's JSON
  private readonly singleUser: Map<string, PortMethods[string]>;
  private readonly singleUserStreams: Map<string, SingleUserStream>;
  private readonly sandboxes?: Sandboxes;
  private readonly ready?: Promise<void>;

  constructor({
    dag, runtimes, objects, functions, bricks, bundles, storage, widgets, assistant, operations, codeImport, codeReview, sources, sandboxes, ready, aiCalls, chats,
  }: Services) {
    this.ready = ready;
    this.unaries = new Map(Object.entries({
      'mq.dag.DagService/FindCycles': unary(DAGSchema, CyclesSchema, (d) => dag.findCycles(d)),
      'mq.dag.DagService/Validate': unary(DAGSchema, BadNodesSchema, (d) => dag.validate(d)),
      'mq.dag.DagService/Compute': unary(ComputeRequestSchema, DagResultsSchema, (req, { signal }) => dag.compute(req, signal)),
      // RuntimeCatalog's methods, as backend-http calls them, with the messages of the subset of
      // cluster_interface.proto that both editions serve: RuntimeEnvironmentDetails has only
      // the fields of a RuntimeDescriptor.
      'mq.cluster_interface.ClusterInterfaceService/ListRuntimeEnvironments': unary(RuntimeEnvironmentIdSchema, RuntimeEnvironmentIdsSchema, (query) =>
        create(RuntimeEnvironmentIdsSchema, { ids: runtimes.list(query).map(({ id }) => id!) })),
      'mq.cluster_interface.ClusterInterfaceService/ListRuntimeEnvironmentDetails': unary(RuntimeEnvironmentIdSchema, RuntimeEnvironmentDetailsListSchema, (query) =>
        create(RuntimeEnvironmentDetailsListSchema, {
          items: runtimes.list(query).map(({ id, language, languageVersion, dependencies }) => ({ id, language, languageVersion, dependencies })),
        })),
      // Their requests are read and their answers written by the services themselves, since
      // object_store.proto and some of FunctionService's messages are enterprise
      ...objects.methods(),
      ...functions.methods(),
      // A brick alone, code that isn't saved, and a brick's syntax, in its runtime's host. A
      // cancelled call aborts the brick.
      'mq.faasd.FunctionService/Compute': unary(FunctionComputeRequestSchema, FunctionResponseSchema, (req, { signal }) => bricks.run(req, signal)),
      'mq.faasd.FunctionService/ComputeCode': unary(ComputeCodeRequestSchema, FunctionResponseSchema, (req, { signal }) => bricks.runCode(req, signal)),
      'mq.faasd.FunctionService/ValidateSyntax': async (body, { signal }) => {
        await bricks.validateSyntax(request(ExtractTmpFnMetadataRequestSchema, body), signal);
        return {};
      },
      // The calls that carry the user's key, AskQuestion and SuggestFunctionCode, read it from
      // their metadata
      ...assistant.methods(),
    } satisfies Record<string, UnaryRoute>));
    this.streams = new Map(Object.entries({
      'mq.dag.DagService/ComputeAsync': stream(ComputeRequestSchema, StreamedNodeResultsSchema, (req, { signal }) => dag.computeAsync(req, signal)),
    } satisfies Record<string, StreamRoute>));
    // The review reads the key from its metadata, and stops with its signal, as an operation does
    this.singleUser = new Map(Object.entries({
      ...bundles.methods(), ...storage.methods(), ...widgets.methods(), ...operations.methods(), ...codeReview.methods(), ...sources.methods(),
      ...sandboxes?.methods(), ...aiCalls?.methods(), ...chats?.methods(), ...codeImport.unaries(),
    }));
    // The conversion reads the key from its metadata, and stops with its signal, as the storage's changes do
    this.singleUserStreams = new Map(Object.entries({ ...codeImport.methods(), ...storage.streams() }));
    this.sandboxes = sandboxes;
  }

  /** The methods it serves, unary and streamed. */
  get methods(): string[] {
    return [...this.unaries.keys(), ...this.singleUser.keys(), ...this.streams.keys(), ...this.singleUserStreams.keys()].sort();
  }

  async unary(method: string, body: unknown, context: CallContext): Promise<unknown> {
    const sandbox = this.sandboxes?.of(context.metadata);
    if (sandbox !== undefined) {
      return sandbox.router.unary(method, body, context);
    }
    await this.readyFor(method);
    const route = this.unaries.get(method);
    if (route !== undefined) {
      return route(body as JsonValue, context);
    }
    const singleUser = this.singleUser.get(method);
    if (singleUser !== undefined) {
      return singleUser(body, context);
    }
    throw this.streams.has(method) || this.singleUserStreams.has(method)
      ? new RpcError(Code.UNIMPLEMENTED, `${method} is a server stream`)
      : unimplemented(method);
  }

  async *stream(method: string, body: unknown, context: CallContext): AsyncIterable<unknown> {
    const sandbox = this.sandboxes?.of(context.metadata);
    if (sandbox !== undefined) {
      yield* sandbox.router.stream(method, body, context);
      return;
    }
    await this.readyFor(method);
    const singleUser = this.singleUserStreams.get(method);
    if (singleUser !== undefined) {
      yield* singleUser(body, context);
      return;
    }
    const route = this.streams.get(method);
    if (route === undefined) {
      throw this.unaries.has(method) || this.singleUser.has(method)
        ? new RpcError(Code.UNIMPLEMENTED, `${method} isn't a server stream`)
        : unimplemented(method);
    }
    yield* route(body as JsonValue, context);
  }

  private async readyFor(method: string): Promise<void> {
    if (this.ready !== undefined && RUNS_BRICKS.some((prefix) => method.startsWith(prefix))) {
      await this.ready;
    }
  }
}
