// The monoserver's port router: it answers the gateway methods the app's
// backend-worker calls, `<pkg.Service>/<Method>` as the conformance targets name them, with the
// API gateway's JSON in and out (protojson.ts). Served over postMessage by serve() from
// @microquant/contracts/rpc, so streams go back as async iterators and a cancelled call's signal
// aborts.
//
// So far it serves DagService, on the engine, the runtime catalogue, SimpleObjectStore and
// FunctionService's list, get and temporary-brick methods and DescribeCode, on the object store
// and the function registry, and FunctionService's Compute, ComputeCode and ValidateSyntax, on
// the runtime hosts. The
// assistant serves AiChatService and SuggestFunctionCode with the user's own key, and runs its
// operations through this router. It also serves the single-user edition's own Bundles methods,
// whose bodies and answers hold bytes, its Storage methods, which say where the object
// store's driver keeps the workspace and keep it in a folder too, over a folder's driver,
// its Widgets methods, which install the outside widget packages the workspace keeps
// and keep the sources they may come from, its CodeImport method, which converts
// code into a dagboard in a draft of the workspace, streamed, its CodeReview methods, which
// scan code from outside the workspace and review it with the user's key, and its
// Operations method, which runs one AI operation for the app in an AI client's frame.
// Every other method answers UNIMPLEMENTED: those the app doesn't call. createDraft() builds the
// same router over a draft of the workspace, whose writes stay in memory. OpenSandbox builds
// one over a workspace of its own, in memory, that holds a bundle from outside alone, with runtime
// hosts of its own, and the router sends every call whose metadata names that sandbox to it.
// Its Sources methods list, add and remove the sources of bricks and dagboards beside the
// workspace, and copy and move bricks and dagboards between them; the object store's and
// the registry's methods read each source's by its namespace, and they offer the update of the
// workspace's release of the managed Python environment, whose pin the workspace's bricks wait for.

import { create, type DescMessage, type JsonValue, type MessageShape } from '@bufbuild/protobuf';
import type { Fetch } from '@microquant/contracts/npm-registry';
import type { TrustedRoot } from '@microquant/contracts/provenance';
import { Code, RpcError, type CallContext, type Handler } from '@microquant/contracts/rpc';
import { RuntimeEnvironmentDetailsListSchema, RuntimeEnvironmentIdsSchema } from '@microquant/contracts/shared/cluster_interface_subset';
import { BadNodesSchema, ComputeRequestSchema, CyclesSchema, DAGSchema, DagResultsSchema, StreamedNodeResultsSchema } from '@microquant/contracts/shared/dag';
import {
  ComputeCodeRequestSchema, ComputeRequestSchema as FunctionComputeRequestSchema, ExtractTmpFnMetadataRequestSchema, FunctionResponseSchema,
} from '@microquant/contracts/shared/faasd';
import { RuntimeEnvironmentIdSchema } from '@microquant/contracts/shared/runtime';
import type { DefaultSourcePin } from '@microquant/contracts/sources';
import { AssistantService, OperationService, ThreadStore, type EngineFactory } from './assistant/index.ts';
import {
  BundleService, LIBRARY_RELEASES, libraryVersion, SourceReader, WorkspaceBundles, type GitHostsOptions, type LibraryReleases, type PortMethods,
} from './bundles/index.ts';
import { CodeImportService, type CodeAnalyser } from './code-import/index.ts';
import { CodeReviewService, type CodeScanner } from './code-review/index.ts';
import { DagService, type FunctionExecutor } from './engine/index.ts';
import { WorkspaceEnvironment, type EnvironmentReleases } from './environments/workspace.ts';
import { BrickExecutor, type RuntimeHosts } from './hosts/index.ts';
import { fromGatewayJson, toGatewayJson } from './protojson.ts';
import { FunctionRegistry, FunctionRegistryService, type LibraryBrick } from './registry/index.ts';
import type { PythonEnvironment } from '@microquant/pyodide-host/environment';
import { RuntimeCatalogue } from './runtimes.ts';
import { Sandboxes, type Sandbox } from './sandboxes.ts';
import {
  cloudSources, DefaultSources, driveSourceOf, folderSourceOf, folderSources, forgetSyncedSource, keepSyncedChoice, openSyncedSource, readRecords, Sources, SourcesService, syncedChoice, type SourceDriver,
  type SyncedSourceOptions,
} from './sources/index.ts';
import {
  EmptyDriver, FolderDriver, ObjectStore, ObjectStoreService, OverlayDriver, StorageService, type DataFile, type FolderDriverOptions, type RepoServices,
} from './store/index.ts';
import { InstalledWidgets, PackageSources, WidgetService } from './widgets/index.ts';

type UnaryRoute = (body: JsonValue, context: CallContext) => Promise<JsonValue> | JsonValue;
type StreamRoute = (body: JsonValue, context: CallContext) => AsyncIterable<JsonValue>;
type SingleUserStream = (body: unknown, context: CallContext) => AsyncIterable<unknown>;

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
  /** The sandboxes that bundles from outside open in. A draft's router and a sandbox's have none. */
  sandboxes?: Sandboxes;
  /** Settles once the runtime hosts run the workspace's release: the methods that run bricks wait for it. Default: at once. */
  ready?: Promise<void>;
}

// The methods that run bricks, or read their code in a runtime host
const RUNS_BRICKS = ['mq.dag.DagService/', 'mq.faasd.FunctionService/'];

// The request as the gateway reads it: a body it can't read is INVALID_ARGUMENT.
function request<Desc extends DescMessage>(schema: Desc, body: JsonValue): MessageShape<Desc> {
  try {
    return fromGatewayJson(schema, body);
  } catch (err) {
    throw new RpcError(Code.INVALID_ARGUMENT, err instanceof Error ? err.message : String(err));
  }
}

function unary<Req extends DescMessage, Res extends DescMessage>(
  req: Req, res: Res, handle: (request: MessageShape<Req>, context: CallContext) => Promise<MessageShape<Res>> | MessageShape<Res>,
): UnaryRoute {
  return async (body, context) => toGatewayJson(res, await handle(request(req, body), context));
}

function stream<Req extends DescMessage, Res extends DescMessage>(
  req: Req, res: Res, handle: (request: MessageShape<Req>, context: CallContext) => AsyncIterable<MessageShape<Res>>,
): StreamRoute {
  return async function* (body, context) {
    for await (const message of handle(request(req, body), context)) {
      yield toGatewayJson(res, message);
    }
  };
}

export class Router implements Handler {
  private readonly unaries: Map<string, UnaryRoute>;
  private readonly streams: Map<string, StreamRoute>;
  // The single-user methods, whose bodies and answers aren't the gateway's JSON
  private readonly singleUser: Map<string, PortMethods[string]>;
  private readonly singleUserStreams: Map<string, SingleUserStream>;
  private readonly sandboxes?: Sandboxes;
  private readonly ready?: Promise<void>;

  constructor({
    dag, runtimes, objects, functions, bricks, bundles, storage, widgets, assistant, operations, codeImport, codeReview, sources, sandboxes, ready,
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
      ...sandboxes?.methods(),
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

const unimplemented = (method: string): RpcError =>
  new RpcError(Code.UNIMPLEMENTED, `The single-user monoserver doesn't serve ${method} yet`);

export interface RouterOptions {
  /**
   * The runtime hosts, each under the name of the runtime it runs, such as `_root.lib/pyodide`.
   * They run the bricks and read temporary bricks' metadata. Default: none, so every brick fails,
   * naming its runtime. The worker entry gives it the pool of Pyodide hosts (worker.ts).
   */
  hosts?: RuntimeHosts;
  /** Runs the DAG's bricks, for tests whose bricks the registry doesn't have. Default: the registry's bricks on the hosts. */
  executor?: FunctionExecutor;
  /** How many bricks a DAG runs at once. Default: as many as the hosts run, and at least 1. */
  parallelization?: number;
  /** Whether slot types are checked optimistically, as dagger does by default. Default: true. */
  optimistic?: boolean;
  /** The runtime catalogue's runtimes. Default: Pyodide's Python. */
  runtimes?: RuntimeCatalogue;
  /**
   * The default library's releases, from which a dagboard built with an older library than the
   * catalogue's runtimes name says which of its bricks changed. Default: those the app
   * ships (@microquant/pyodide-host/library-releases.json).
   */
  libraryReleases?: LibraryReleases;
  /** The object store. Default: the `microquant` database in the global indexedDB, opened at the first call. */
  store?: ObjectStore;
  /**
   * Without `store`, keeps the default store on a folder's driver with these options, so the
   * Storage methods can keep the workspace in a folder the user chooses too, in the
   * repo layout, with the bundles' lock and bricks' metadata, and in a folder in its cloud
   * drives. The worker entry gives it where the browser has the File System Access API's
   * permissions, or the app offers cloud drives (worker.ts). Default: none, IndexedDB's driver alone.
   */
  folder?: FolderDriverOptions;
  /** The libraries' bricks, from the files the app's build writes (loadLibrary). Default: none. The worker entry reads them from the Pyodide host's assets (worker.ts). */
  library?: LibraryBrick[];
  /** What the message of a library brick that isn't there ends with: how to get a newer library. Default: nothing. */
  missingBrickHint?: string;
  /** Makes the assistant's engine for each call that carries a key. Default: vendorEngines(), each vendor's API on the global fetch. */
  engines?: EngineFactory;
  /** The assistant's threads. Default: new ones, in memory. */
  threads?: ThreadStore;
  /** Reads code to import without running it, for the conversion: the worker entry gives it the pool of Pyodide hosts. Default: none, so a conversion can't read its files. */
  analyser?: CodeAnalyser;
  /** Scans code from outside the workspace without running it: the worker entry gives it the pool of Pyodide hosts. Default: none, so Scan is UNAVAILABLE. */
  scanner?: CodeScanner;
  /**
   * How the sources the user adds from a repo on GitHub or GitLab are read, the workspace
   * is pushed to the repo it's shared in, and the GitHub repos the user converts the code
   * of are read. Default: the global fetch, on the hosts' own APIs.
   */
  git?: GitHostsOptions;
  /** How widget packages are downloaded from the sources the user adds. Default: the global fetch. */
  packageFetch?: Fetch;
  /** The trusted root widget packages' provenance is verified against. Default: Sigstore's public-good instance's. */
  packageTrustedRoot?: TrustedRoot;
  /**
   * The drivers of the kinds of source of bricks and dagboards the user may add beside the
   * workspace, beside the folder kind's where `folder` is given, and the cloud's
   * where it gives the drives. Default: none, so the workspace is the only source.
   */
  sourceDrivers?: readonly SourceDriver[];
  /**
   * The app's default sources, as it pins them, which every workspace has, read from their
   * archives with `defaultSourcesFetch`. Default: none, so the app's libraries are its built-in sources.
   */
  defaultSources?: readonly DefaultSourcePin[];
  /** Reads the default sources' archives. Default: the global fetch. */
  defaultSourcesFetch?: (url: string) => Promise<Response>;
  /**
   * The runtime hosts of a new sandbox, which a bundle from outside opens in, or of a cloud
   * source someone else made, and how to close them, as the sandbox or source closes. The worker entry gives each sandbox a pool of Pyodide hosts
   * of its own. Default: `hosts`, which the sandboxes then share with the workspace, for tests.
   */
  sandboxHosts?: () => SandboxHosts;
  /**
   * The managed Python environment of the runtime's assets, whose allow-list a source's library
   * may declare packages from, or undefined where they have none. Default: none, so no
   * source is refused for its declaration.
   */
  environment?: () => Promise<PythonEnvironment | undefined>;
  /**
   * The releases of the managed Python environment the app has, and the runtime hosts that run
   * them, so the workspace runs the release its lock pins, and Sources offers the update to a newer
   * one. The worker entry gives it the releases the app ships (worker.ts). Default: none, so
   * the workspace runs the hosts' own, and its lock pins none.
   */
  environments?: EnvironmentReleases;
}

/** A sandbox's runtime hosts. */
export interface SandboxHosts {
  hosts: RuntimeHosts;
  close(): void;
}

/** The router over the monoserver's services. */
export function createRouter(options: RouterOptions = {}): Router {
  return assemble(options).router;
}

/** A draft of the workspace, whose writes stay in the draft. */
export interface Draft {
  /** The router over the draft: it serves what the workspace's router serves, on the workspace with the draft's writes. */
  readonly router: Router;
  /**
   * A dagboard of the draft as a bundle, with the temporary bricks it uses and its snapshot, as
   * Bundles' export gives it. A dagboard that isn't there is NOT_FOUND.
   */
  export(dagboardId: string): Promise<Uint8Array>;
  /** Puts data files in the draft, replacing any at their paths, such as a workbook's tables for its bricks to read. */
  writeData(files: DataFile[]): Promise<void>;
  /** Drops the draft and what it holds. The workspace's store stays open. */
  close(): void;
}

/**
 * A draft of the workspace that `store` keeps: a router over the store's draft, with the
 * workspace's hosts, library and runtimes, as `options` gives them to its router. Bricks saved in
 * it run, and dagboards compute, as the workspace's do, since its registry reads them from the
 * draft, and nothing reaches the workspace until its export is imported there.
 */
export function createDraft(store: ObjectStore, options: Omit<RouterOptions, 'store'> = {}): Draft {
  const draft = store.draft();
  const { router, bundles, sources } = assemble({ ...options, store: draft }, { sandboxes: false });
  return {
    router,
    export: (dagboardId) => bundles.export([dagboardId]),
    writeData: (files) => draft.write({ data: files }),
    close: () => {
      sources.close();
      draft.close();
    },
  };
}

/**
 * A sandbox that holds `bundle` alone: a router over a workspace of its own, in memory,
 * with the library, runtimes and engine of `options`, and the hosts `sandboxHosts` gives it. The
 * bundle is imported into it, as the user's own backups are, and it rejects as that import does.
 */
async function openSandbox(bundle: Uint8Array, options: RouterOptions): Promise<Sandbox> {
  const { hosts: shared = new Map(), executor, parallelization, optimistic, runtimes, library, missingBrickHint, sandboxHosts } = options;
  const { hosts, close } = sandboxHosts?.() ?? { hosts: shared, close: () => {} };
  const store = new ObjectStore({ driver: new OverlayDriver(new EmptyDriver()), persist: async () => false });
  // The sandbox names the default sources' libraries' bricks as the workspace does, without the default sources
  const { router, bundles, sources } = assemble(
    { hosts, executor, parallelization, optimistic, runtimes, library, missingBrickHint, store },
    { sandboxes: false, shortLibraries: defaultLibraries(options.defaultSources) },
  );
  const sandbox: Sandbox = {
    router,
    close: () => {
      sources.close();
      store.close();
      close();
    },
  };
  try {
    await bundles.import(bundle, 'replace');
  } catch (err) {
    sandbox.close();
    throw err;
  }
  return sandbox;
}

// The libraries the default sources hold, whose bricks the app names `<library>/<module.path>`
const defaultLibraries = (pins: readonly DefaultSourcePin[] = []): string[] => [...new Set(pins.flatMap(({ libraries }) => libraries))].sort();

// The router over the services, the workspace's bundles, which a draft exports, and its sources,
// which a draft and a sandbox close with it. A draft's router and a sandbox's open no sandbox.
// The app names the bricks of `shortLibraries`, by default the default sources' libraries,
// `<library>/<module.path>`, in the catalogue, the dagboards it reads and the AI's refs.
function assemble(
  options: RouterOptions, { sandboxes = true, shortLibraries = defaultLibraries(options.defaultSources) }: { sandboxes?: boolean; shortLibraries?: string[] } = {},
): { router: Router; bundles: WorkspaceBundles; sources: Sources } {
  const {
    hosts = new Map(), executor, parallelization, optimistic, runtimes = new RuntimeCatalogue(), store: given, folder: folderOptions, library,
    missingBrickHint, engines, threads, analyser, scanner, git, packageFetch, packageTrustedRoot, sourceDrivers, sandboxHosts, libraryReleases = LIBRARY_RELEASES,
    environment, environments, defaultSources, defaultSourcesFetch,
  } = options;
  // The folder's lock, bricks' metadata and pinned commits' git objects are the bundles', which it
  // asks for once it syncs, as a source's folder does. The workspace's folder's lock moves its
  // environment release too, and a source's doesn't.
  const repo: RepoServices = {
    appLibraries: () => bundles.appLibraries(), lock: (d, f, o) => bundles.lock(d, f, o), pinnedCommits: (d, o) => bundles.pinnedCommits(d, o),
    readMetadata: (code) => bundles.readMetadata(code),
    pinned: { keep: (pins, pack) => bundles.keepPinned(pins, pack), pack: (commits) => bundles.pack(commits) },
  };
  const folder: FolderDriver | undefined = given === undefined && folderOptions !== undefined
    ? new FolderDriver({ repo: { ...repo, keepEnvironment: (release) => void workspace?.keep(release) }, ...folderOptions })
    : undefined;
  const store: ObjectStore = given ?? new ObjectStore(folder && { driver: folder });
  // The workspace's release, which its own router keeps: a check recomputes the dagboards in a draft
  // with hosts of the release's own, where its git sources and the commits its dagboards pin open in
  // hosts on that release too, not in the workspace's sandboxes'
  const workspace = sandboxes && environments !== undefined
    ? new WorkspaceEnvironment({
      store, releases: environments, libraries: () => sources.requiringLibraries(),
      draft: ({ hosts, sandboxHosts: own }) => createDraft(store, {
        ...options, hosts, sandboxHosts: own, sourceDrivers: sourceDrivers?.map((driver) => driver.onHosts?.(own) ?? driver),
        runtimes, threads: undefined, environments: undefined,
      }),
    })
    : undefined;
  // The sources beside the workspace, whose bricks the registry reads, and whose dagboards the object store's methods do
  const { drives, indexedDB, registry: types, author, now, timers, onError } = folderOptions ?? {};
  const synced: SyncedSourceOptions = { repo, indexedDB, registry: types, author, now, timers, onError };
  const sources: Sources = new Sources({
    browser: store, libraries: () => bundles.appLibraries(), browserLibrary: () => bundles.library(), shortLibraries,
    ...(defaultSources !== undefined && defaultSources.length > 0 && {
      defaults: new DefaultSources({ pins: defaultSources, library, ...(defaultSourcesFetch !== undefined && { fetch: defaultSourcesFetch }) }),
    }),
    libraryVersion: (name) => registry.libraries().find((library) => library.name === name)?.version,
    appLibrary: () => libraryVersion(runtimes.list(create(RuntimeEnvironmentIdSchema, { org: '*', bucket: '*', name: '*' })), libraryReleases), libraryReleases,
    ...(environment !== undefined && { environment }),
    // The release the workspace runs on, which a source's is compared with, and the app's runtimes
    ...(workspace !== undefined && { workspaceRelease: () => workspace.locked() }),
    runtimes: () => runtimes.list(create(RuntimeEnvironmentIdSchema, { org: '*', bucket: '*', name: '*' })),
    drivers: [
      ...(sourceDrivers ?? []),
      ...(folderOptions !== undefined
        ? [folderSources({
          synced: {
            keep: (handle) => keepSyncedChoice({ handle }, synced), open: (record) => openSyncedSource(record, synced), choice: (record) => syncedChoice(record, synced),
            forget: (record) => forgetSyncedSource(record, synced),
          },
          libraries: () => bundles.appLibraries(), workspaceFolder: async () => folder?.chosen(),
        })]
        : []),
      ...(drives !== undefined
        ? [cloudSources({
          drives, ...synced, bundled: { hosts: sandboxHosts ?? (() => ({ hosts, close: () => {} })), library, runtimes }, workspaceDrive: async () => folder?.chosenDrive(),
        })]
        : []),
    ],
  });
  // The registry has the executor read temporary bricks, and the executor reads bricks from the registry
  const registry: FunctionRegistry = new FunctionRegistry({
    store, library, missingBrickHint, sources, shortLibraries, extractor: { extractMetadata: (runtime, req) => bricks.extractMetadata(runtime, req) },
  });
  // Bricks read the data files of this store, a draft's in a draft
  const bricks: BrickExecutor = new BrickExecutor({ hosts, registry, data: store });
  const bundles: WorkspaceBundles = new WorkspaceBundles({
    store, registry, runtimes, git, pinnedLibrary: (repo, commit) => sources.pinnedLibrary(repo, commit), ...(workspace !== undefined && { environment: workspace }),
  });
  const gateway = { unary: (method: string, body: unknown, context: CallContext) => router.unary(method, body, context) };
  const router: Router = new Router({
    dag: new DagService({ executor: executor ?? bricks, parallelization: parallelization ?? bricks.workerLimit, optimistic }),
    runtimes,
    objects: new ObjectStoreService(store, sources),
    functions: new FunctionRegistryService(registry),
    bricks,
    bundles: new BundleService(bundles, new SourceReader({ git, drives: folderOptions?.drives })),
    storage: new StorageService(store, folder, folderOptions?.drives, folderOptions?.repos, {
      folder: async (handle) => (await folderSourceOf(handle, await readRecords(store), (record) => syncedChoice(record, synced)))?.title,
      drive: async (drive) => driveSourceOf(drive, await readRecords(store))?.title,
      share: (bucket, dagboard) => sources.share(bucket, dagboard),
      onChange: (listener) => sources.onChange(listener),
    }),
    widgets: new WidgetService(new InstalledWidgets({ store }), new PackageSources({ store, fetch: packageFetch, trustedRoot: packageTrustedRoot })),
    // The assistant's operations call the router's own methods
    assistant: new AssistantService({ gateway, engines, threads, sources: () => sources.refNamespaces() }),
    // One operation, for the app in an AI client's frame, on the same methods, with the
    // analyser for the files of an import there, whose data files it keeps in the store
    operations: new OperationService(gateway, analyser, (files) => store.write({ data: files }), () => sources.refNamespaces()),
    // Each conversion works in a draft of this store, with these hosts, library and runtimes
    codeImport: new CodeImportService({ draft: () => createDraft(store, { ...options, runtimes, threads: undefined }), engines, analyser, gitHosts: git }),
    codeReview: new CodeReviewService({ scanner, engines }),
    sources: new SourcesService(sources, workspace),
    ...(sandboxes && { sandboxes: new Sandboxes((bundle) => openSandbox(bundle, { ...options, runtimes })) }),
    ...(workspace !== undefined && { ready: workspace.start() }),
  });
  return { router, bundles, sources };
}
